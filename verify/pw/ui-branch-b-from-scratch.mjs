import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173'
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'zh-CN' })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

async function waitFor(fn, label, timeout = 12000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    try { const v = await fn(); if (v) return v } catch {}
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error('等待超时: ' + label)
}
const t = (sel) => page.locator(sel).first().textContent()
const click = (sel) => page.locator(sel).first().click()
const fb = () => t('[data-testid=gear-feedback]')

try {
  // 1. 甲原本领用 T8（基础播种）
  await page.goto(`${BASE}/gear?serial=T8`, { waitUntil: 'domcontentloaded' })
  await waitFor(() => page.locator('[data-testid=gear-flow-panel]').count(), 'panel')
  assert.ok((await t('[data-testid=gear-stock-badge]')).includes('甲'))

  // 2. 甲发出转借申请，准备在交接点交给乙
  await click('[data-testid=gear-action-transfer-request]')
  await waitFor(() => page.locator('[data-testid=gf-modal-submit]').count(), 'transfer modal')
  await click('[data-testid=gf-modal-submit]')
  await waitFor(() => page.locator('[data-testid=transfer-record-TR-T8-1][data-status="申请中"]').count(), 'TR pending')

  // 3. 甲从班次交接列表页先发出归还请求
  await page.goto(`${BASE}/shift`, { waitUntil: 'domcontentloaded' })
  await waitFor(() => page.locator('[data-testid=shift-gear-panel]').count(), 'shift panel')
  await click('[data-testid=shift-return-T8]')
  await waitFor(() => page.locator('[data-testid=shift-existing-return-T8]').count(), 'shift return')
  assert.ok((await t('[data-testid=shift-existing-return-T8]')).includes('RT-T8-1') && (await t('[data-testid=shift-existing-return-T8]')).includes('待接件'))

  // 4. 回随行器材页，乙确认转借（归还尚未接件）→ 冲突按分支 B 化解
  await page.goto(`${BASE}/gear?serial=T8`, { waitUntil: 'domcontentloaded' })
  await waitFor(() => page.locator('[data-testid=return-record-RT-T8-1][data-status="待接件"]').count(), 'RT pending gear')
  await click('[data-testid=confirm-transfer-TR-T8-1]')
  await waitFor(() => page.locator('[data-testid=transfer-record-TR-T8-1][data-status="已生效"]').count(), 'TR effective')
  const msg1 = await fb()
  assert.ok(msg1.includes('实际生效') && msg1.includes('乙') && msg1.includes('RT-T8-1'), msg1)
  assert.ok((await t('[data-testid=return-handler-RT-T8-1]')).includes('乙'))
  // 申请阶段库存绝不可领
  assert.ok((await t('[data-testid=gear-stock-badge]')).includes('不可领') || (await t('[data-testid=gear-stock-badge]')).includes('待接件'))

  // 5. 柜台实际收下 T8，核对电量只剩一格
  await click('[data-testid=receive-return-RT-T8-1]')
  await waitFor(() => page.locator('[data-testid=gf-form-receive-battery]').count(), 'receive modal')
  await page.selectOption('[data-testid=gf-form-receive-battery]', '1')
  await click('[data-testid=gf-modal-submit]')
  await waitFor(async () => (await fb()).includes('只剩 1 格'), 'low battery msg')

  // 6. 乙沿原请求办结，拿到唯一归还凭据
  await click('[data-testid=complete-return-RT-T8-1][data-actor="乙"]')
  await waitFor(() => page.locator('[data-testid=return-receipt]').count(), 'receipt')
  assert.equal((await t('[data-testid=return-completed-by]')).trim(), '乙')
  assert.ok((await t('[data-testid=return-receipt]')).includes('RCP-T8-1'))
  assert.ok((await t('[data-testid=gear-stock-badge]')).includes('待重新核对'))
  assert.equal(await page.locator('[data-testid=complete-return-RT-T8-1]').count(), 0, '办结后无办结按钮')

  // 7. 下一班丙直接领用被拦
  await click('[data-testid=gear-action-loan]')
  await waitFor(() => page.locator('[data-testid=gf-form-loan-person]').count(), 'loan modal')
  await page.fill('[data-testid=gf-form-loan-person]', '丙')
  await click('[data-testid=gf-modal-submit]')
  await waitFor(async () => (await fb()).includes('不能领用'), 'blocked')
  const block = await fb()
  assert.ok(block.includes('只剩一格') && block.includes('重新核对合格'), block)
  assert.equal(await page.locator('[data-testid=loan-record-LOAN-T8-2]').count(), 0)

  // 8. 重新核对合格后给另一班开领用凭据
  await click('[data-testid=gear-action-recheck]')
  await waitFor(() => page.locator('[data-testid=gf-form-recheck-result]').count(), 'recheck modal')
  await page.selectOption('[data-testid=gf-form-recheck-battery]', '4')
  await page.selectOption('[data-testid=gf-form-recheck-result]', '合格')
  await click('[data-testid=gf-modal-submit]')
  await waitFor(async () => (await fb()).includes('重新核对合格'), 'recheck ok')
  assert.ok((await t('[data-testid=gear-stock-badge]')).includes('可领'))

  await click('[data-testid=gear-action-loan]')
  await waitFor(() => page.locator('[data-testid=gf-form-loan-person]').count(), 'loan modal 2')
  await page.fill('[data-testid=gf-form-loan-person]', '丙')
  await click('[data-testid=gf-modal-submit]')
  await waitFor(() => page.locator('[data-testid=loan-record-LOAN-T8-2]').count(), 'loan2')
  assert.ok((await fb()).includes('LY-T8-002'))

  // 9. 编号追溯：原领用(甲)、转借(已生效)、最后归还(乙/RCP)、复检、再领用(丙) 全链可查
  const chain = await page.evaluate(() => window.gearFlow.trace('T8'))
  assert.equal(chain.loans.length, 2)
  assert.equal(chain.transfers[0].status, '已生效')
  assert.equal(chain.returns[0].completedBy, '乙')
  assert.equal(chain.rechecks[0].result, '合格')
  const kinds = chain.timeline.map((n) => n.kind)
  for (const k of ['原领用', '转借申请', '转借生效', '归还申请', '柜台接收', '最后归还结果', '重新核对']) {
    assert.ok(kinds.includes(k), 'timeline 缺少 ' + k)
  }
  assert.equal(errors.length, 0, 'page errors: ' + errors.join(' | '))
  console.log('FROM_SCRATCH_BRANCH_B_PASSED')
} catch (e) {
  console.error('FAILED:', e.message)
  await page.screenshot({ path: '/workspace/verify/ui-fail-bscratch.png', fullPage: true }).catch(() => {})
  process.exitCode = 1
} finally {
  await ctx.close()
  await browser.close()
}
