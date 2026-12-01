import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const LIB = '/workspace/verify/pw-libs/usr/lib/aarch64-linux-gnu:/workspace/verify/pw-libs/lib/aarch64-linux-gnu'
process.env.LD_LIBRARY_PATH = LIB + (process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : '')

const failures = []
let checks = 0
function check(name, cond, extra = '') {
  checks++
  if (!cond) failures.push(`${name} ${extra}`)
  console.log(`${cond ? '  ✓' : '  ✗'} ${name}${extra ? ' — ' + extra : ''}`)
}

async function waitFor(page, fn, label, timeout = 12000) {
  const start = Date.now()
  let lastErr
  while (Date.now() - start < timeout) {
    try {
      const value = await fn()
      if (value) return value
    } catch (e) { lastErr = e }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`等待超时：${label}${lastErr ? '（' + lastErr.message + '）' : ''}`)
}
async function text(page, selector) {
  return (await page.locator(selector).first().textContent()) ?? ''
}
async function click(page, selector) {
  await page.locator(selector).first().click()
}
async function feedback(page) {
  return (await text(page, '[data-testid=gear-feedback]')).trim()
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })

/* ===================== 场景 A：基础剧情手工走通分支 A ===================== */
console.log('\n场景 A：班次页发归还 → 柜台先接办 → 确认转借冲突未生效 → 甲办结拿唯一凭据')
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  const consoleErrors = []
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
  page.on('pageerror', (e) => consoleErrors.push('PAGEERROR ' + e.message))
  try {
    await page.goto(`${BASE}/gear?serial=T8`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=gear-flow-panel]').count(), 'gear panel')
    check('初始 T8 为甲在外领用', (await text(page, '[data-testid=gear-stock-badge]')).includes('甲'))

    // 1) 发起转借申请（表单默认 甲→乙 / 北坡交接点）
    await click(page, '[data-testid=gear-action-transfer-request]')
    await waitFor(page, () => page.locator('[data-testid=gear-modal-backdrop]').count(), 'transfer modal')
    check('转借表单默认转借人是甲', (await page.inputValue('[data-testid=gf-form-transfer-from]')) === '甲')
    check('转借表单默认接收人是乙', (await page.inputValue('[data-testid=gf-form-transfer-to]')) === '乙')
    await click(page, '[data-testid=gf-modal-submit]')
    await waitFor(page, () => page.locator('[data-testid=transfer-record-TR-T8-1]').count(), 'TR record')
    check('转借申请 TR-T8-1 状态申请中', (await text(page, '[data-testid=transfer-record-TR-T8-1] .gf-tag')) === '申请中')

    // 2) 到班次交接列表页，从 SH-T8-1 发出归还请求
    await page.goto(`${BASE}/shift`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=shift-gear-panel]').count(), 'shift panel')
    await click(page, '[data-testid=shift-return-T8]')
    await waitFor(page, () => page.locator('[data-testid=shift-existing-return-T8]').count(), 'shift existing return')
    const existing = await text(page, '[data-testid=shift-existing-return-T8]')
    check('班次页显示已有 RT-T8-1 待接件', existing.includes('RT-T8-1') && existing.includes('待接件'), existing)
    const outRow = await text(page, '[data-testid=shift-outstanding-row-T8]')
    check('接替班次前 T8 列在仍在外器材表', outRow.includes('T8') && outRow.includes('归还申请待柜台接件'), outRow.slice(0, 60))

    // 3) 确认班次交接（接替班次开始），器材不丢失
    await click(page, '[data-testid=shift-confirm-handover-SH-T8-1]')
    await waitFor(page, async () => (await text(page, '[data-testid=shift-handover-status]')).includes('已确认'), 'handover confirmed')
    check('班次状态显示已确认/接替已开始', (await text(page, '[data-testid=shift-handover-status]')).includes('接替班次已开始'))
    check('确认交接后 T8 仍在仍在外列表', await page.locator('[data-testid=shift-outstanding-row-T8]').count() === 1)
    const shiftFb = await text(page, '[data-testid=shift-gear-feedback]')
    check('交接反馈说明归还请求保留', shiftFb.includes('归还请求') && shiftFb.includes('保留'), shiftFb.slice(0, 80))

    // 4) 回随行器材页：柜台接收实物（电量 3 格）
    await page.goto(`${BASE}/gear?serial=T8`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=return-record-RT-T8-1]').count(), 'return record')
    await click(page, '[data-testid=receive-return-RT-T8-1]')
    await waitFor(page, () => page.locator('[data-testid=gf-form-receive-battery]').count(), 'receive modal')
    await page.selectOption('[data-testid=gf-form-receive-battery]', '3')
    await click(page, '[data-testid=gf-modal-submit]')
    await waitFor(page, () => page.locator('[data-testid=return-record-RT-T8-1][data-status="已接办"]').count(), 'return accepted')
    check('柜台接收后归还状态已接办', await page.locator('[data-testid=return-record-RT-T8-1][data-status="已接办"]').count() === 1)

    // 5) 乙确认转借 → 与已接办归还冲突 → 转借未生效
    await click(page, '[data-testid=confirm-transfer-TR-T8-1]')
    await waitFor(page, () => page.locator('[data-testid=transfer-record-TR-T8-1][data-status="未生效"]').count(), 'transfer ineffective')
    const fb1 = await feedback(page)
    check('冲突反馈说明未生效且由甲办结', fb1.includes('冲突') && fb1.includes('未生效') && fb1.includes('甲'), fb1.slice(0, 120))
    const reason = await text(page, '[data-testid=transfer-ineffective-reason]')
    check('未生效去向原因关联 RT-T8-1', reason.includes('RT-T8-1') && reason.includes('柜台接办'), reason.slice(0, 100))

    // 6) 乙尝试办结被拒（分支 A 转借未生效，UI 只给甲办结按钮；用暴露的服务 API 验证归属拦截）
    const yiAttempt = await page.evaluate(() => window.gearFlow.completeReturn({ returnId: 'RT-T8-1', actor: '乙' }))
    check('乙在分支 A 不能办结（API 归属拦截）', yiAttempt.ok === false && yiAttempt.code === 'NOT_RETURN_OWNER', yiAttempt.message.slice(0, 80))
    check('UI 只渲染甲的办结按钮', await page.locator('[data-testid=complete-return-RT-T8-1][data-actor="甲"]').count() === 1 &&
      await page.locator('[data-testid=complete-return-RT-T8-1][data-actor="乙"]').count() === 0)

    // 7) 甲沿原请求办结 → 唯一凭据
    await click(page, '[data-testid=complete-return-RT-T8-1][data-actor="甲"]')
    await waitFor(page, () => page.locator('[data-testid=return-receipt]').count(), 'receipt')
    check('归还凭据号 RCP-T8-1', (await text(page, '[data-testid=return-receipt]')).includes('RCP-T8-1'))
    check('凭据开给甲', (await text(page, '[data-testid=return-completed-by]')).trim() === '甲')
    check('归属卡说明完成人甲', (await text(page, '[data-testid=gear-completed-by]')).includes('甲'))
    check('未办结转借给出继续核对入口', await page.locator('[data-testid=continue-check-TR-T8-1]').count() === 1)
    const continueText = await text(page, '[data-testid=gear-continue-check-text]')
    check('继续核对指引指向 TR-T8-1 与转借记录', continueText.includes('TR-T8-1') && continueText.includes('转借记录'), continueText.slice(0, 100))
    check('时间线含最后归还结果', await page.locator('[data-testid=trace-node-最后归还结果]').count() >= 1)
    check('时间线含转借未生效节点', await page.locator('[data-testid=trace-node-转借未生效]').count() >= 1)
    check('电量 3 格回库后状态可领', (await text(page, '[data-testid=gear-stock-badge]')).includes('可领'))

    // 8) 刷新后凭据仍在，且不再出现办结按钮（不会重复开票）
    await page.reload({ waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=return-receipt]').count(), 'receipt after reload')
    check('刷新后归还凭据仍在且为甲', (await text(page, '[data-testid=return-completed-by]')).trim() === '甲')
    check('办结按钮已消失（唯一凭据）', await page.locator('[data-testid=complete-return-RT-T8-1]').count() === 0)

    // 9) 回归：通用随行器材台账的原动作仍可用
    await click(page, '[data-testid=action-1-核对器材]')
    await waitFor(page, () => page.locator('[data-testid=row-1][data-status="已确认"]').count(), 'generic gear action')
    check('通用台账「核对器材」动作仍流转到已确认', await page.locator('[data-testid=row-1][data-status="已确认"]').count() === 1)

    check('场景 A 无浏览器控制台错误', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
  } catch (e) {
    failures.push('场景 A 异常: ' + e.message)
    await page.screenshot({ path: '/workspace/verify/ui-fail-A.png', fullPage: true }).catch(() => {})
    console.error('场景 A 异常:', e)
  } finally {
    await ctx.close()
  }
}

/* ===================== 场景 B：冲突现场 → 转借生效乙接手 → 一格电量门禁 → 复检再领用 ===================== */
console.log('\n场景 B：载入冲突现场 → 确认转借生效乙接手 → 一格归还成功但禁领 → 重新核对合格 → 给丙开凭据')
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  const consoleErrors = []
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
  page.on('pageerror', (e) => consoleErrors.push('PAGEERROR ' + e.message))
  try {
    await page.goto(`${BASE}/gear?serial=T8`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=gear-flow-panel]').count(), 'gear panel B')
    await click(page, '[data-testid=gear-load-conflict]')
    await waitFor(page, () => page.locator('[data-testid=transfer-record-TR-T8-1][data-status="申请中"]').count(), 'conflict transfer')
    await waitFor(page, () => page.locator('[data-testid=return-record-RT-T8-1][data-status="待接件"]').count(), 'conflict return')
    check('冲突现场：归还发自班次页', (await text(page, '[data-testid=return-record-RT-T8-1]')).includes('班次交接列表页'))

    // 确认转借（待接件冲突）→ 生效 + 乙接手原请求
    await click(page, '[data-testid=confirm-transfer-TR-T8-1]')
    await waitFor(page, () => page.locator('[data-testid=transfer-record-TR-T8-1][data-status="已生效"]').count(), 'transfer effective')
    const fb = await feedback(page)
    check('确认反馈说明转借生效且乙接手原请求', fb.includes('实际生效') && fb.includes('乙') && fb.includes('RT-T8-1'), fb.slice(0, 140))
    check('归还办理人变为乙（转借接收人）', (await text(page, '[data-testid=return-handler-RT-T8-1]')).includes('乙'))

    // 柜台接收并核对电量 = 1 格
    await click(page, '[data-testid=receive-return-RT-T8-1]')
    await waitFor(page, () => page.locator('[data-testid=gf-form-receive-battery]').count(), 'receive modal B')
    await page.selectOption('[data-testid=gf-form-receive-battery]', '1')
    await click(page, '[data-testid=gf-modal-submit]')
    await waitFor(page, async () => (await feedback(page)).includes('只剩 1 格'), 'low battery feedback')
    check('一格电量接收提示', (await feedback(page)).includes('归还可以继续办结'))
    await waitFor(page, () => page.locator('[data-testid=return-record-RT-T8-1][data-status="已接办"]').count(), 'accepted B')

    // 乙办结 → 凭据给乙，归还成功
    await click(page, '[data-testid=complete-return-RT-T8-1][data-actor="乙"]')
    await waitFor(page, () => page.locator('[data-testid=return-receipt]').count(), 'receipt B')
    check('B 凭据号 RCP-T8-1', (await text(page, '[data-testid=return-receipt]')).includes('RCP-T8-1'))
    check('B 凭据开给乙', (await text(page, '[data-testid=return-completed-by]')).trim() === '乙')
    check('B 办结反馈含一格与复检要求', (await feedback(page)).includes('只剩一格') && (await feedback(page)).includes('重新核对合格'))
    check('库存状态为待重新核对', (await text(page, '[data-testid=gear-stock-badge]')).includes('待重新核对'))

    // 下一班丙直接领用被拦
    await click(page, '[data-testid=gear-action-loan]')
    await waitFor(page, () => page.locator('[data-testid=gf-form-loan-person]').count(), 'loan modal B')
    await page.fill('[data-testid=gf-form-loan-person]', '丙')
    await click(page, '[data-testid=gf-modal-submit]')
    await waitFor(page, async () => (await feedback(page)).includes('不能领用'), 'loan blocked')
    const blockFb = await feedback(page)
    check('丙领用被电量门禁拦截', blockFb.includes('只剩一格') && blockFb.includes('重新核对合格'), blockFb.slice(0, 120))
    check('未产生 LOAN-T8-2 凭据', await page.locator('[data-testid=loan-record-LOAN-T8-2]').count() === 0)

    // 重新核对合格（4 格）
    await click(page, '[data-testid=gear-action-recheck]')
    await waitFor(page, () => page.locator('[data-testid=gf-form-recheck-result]').count(), 'recheck modal')
    await page.selectOption('[data-testid=gf-form-recheck-battery]', '4')
    await page.selectOption('[data-testid=gf-form-recheck-result]', '合格')
    await click(page, '[data-testid=gf-modal-submit]')
    await waitFor(page, async () => (await feedback(page)).includes('重新核对合格'), 'recheck passed')
    check('复检后库存可领', (await text(page, '[data-testid=gear-stock-badge]')).includes('可领'))
    check('复检记录已生成', await page.locator('[data-testid=recheck-record-RC-T8-1]').count() === 1)

    // 给另一班丙开领用凭据成功
    await click(page, '[data-testid=gear-action-loan]')
    await waitFor(page, () => page.locator('[data-testid=gf-form-loan-person]').count(), 'loan modal B2')
    await page.fill('[data-testid=gf-form-loan-person]', '丙')
    await click(page, '[data-testid=gf-modal-submit]')
    await waitFor(page, () => page.locator('[data-testid=loan-record-LOAN-T8-2]').count(), 'loan2 record')
    const loanFb = await feedback(page)
    check('丙领用成功并开凭据 LY-T8-002', loanFb.includes('领用成功') && loanFb.includes('LY-T8-002'), loanFb.slice(0, 120))
    check('新领用记录责任人丙', (await text(page, '[data-testid=loan-record-LOAN-T8-2]')).includes('丙'))

    // 编号追溯 API / 页面时间线
    const chain = await page.evaluate(() => window.gearFlow.trace('T8'))
    check('window.gearFlow 可查关联链', chain.returns.length === 1 && chain.transfers.length === 1 && chain.loans.length === 2)
    check('追溯最后归还完成人为乙', chain.ownership.completedBy === '乙')

    check('场景 B 无浏览器控制台错误', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
  } catch (e) {
    failures.push('场景 B 异常: ' + e.message)
    await page.screenshot({ path: '/workspace/verify/ui-fail-B.png', fullPage: true }).catch(() => {})
    console.error('场景 B 异常:', e)
  } finally {
    await ctx.close()
  }
}

/* ===================== 场景 C：班次页 → 随行器材页跳转与查询参数 ===================== */
console.log('\n场景 C：班次页 outstanding 入口跳转到 /gear?serial=T8 并自动核对')
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  try {
    await page.goto(`${BASE}/shift`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=shift-gear-panel]').count(), 'shift panel C')
    const href = await page.getAttribute('[data-testid=shift-goto-gear-T8]', 'href')
    check('跳转链接带 serial=T8', href === '/gear?serial=T8', href)
    await click(page, '[data-testid=shift-goto-gear-T8]')
    await waitFor(page, () => page.url().includes('/gear?serial=T8'), 'nav url')
    await waitFor(page, () => page.locator('[data-testid=gear-detail-T8]').count(), 'gear detail auto')
    check('落到随行器材页并自动展示 T8 核对详情', await page.locator('[data-testid=gear-serial]').first().textContent() === 'T8')
  } catch (e) {
    failures.push('场景 C 异常: ' + e.message)
    await page.screenshot({ path: '/workspace/verify/ui-fail-C.png', fullPage: true }).catch(() => {})
    console.error('场景 C 异常:', e)
  } finally {
    await ctx.close()
  }
}

await browser.close()
console.log(`\n==== UI 检查 ${checks} 项，失败 ${failures.length} 项 ====`)
if (failures.length) {
  for (const f of failures) console.error('FAIL:', f)
  process.exit(1)
}
console.log('ALL_UI_SCENARIOS_PASSED')
