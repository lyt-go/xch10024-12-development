import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const BASE = 'http://127.0.0.1:4173'
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const errors = []

async function waitFor(page, fn, label, timeout = 12000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    try { const v = await fn(); if (v) return v } catch {}
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error('等待超时: ' + label)
}
const t = (page, sel) => page.locator(sel).first().textContent()
const click = (page, sel) => page.locator(sel).first().click()

/* ---- 分支 A：柜台先接办后，在班次页确认转借 → 未生效，甲办结 ---- */
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push('A:' + e.message))
  try {
    await page.goto(`${BASE}/gear?serial=T8`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=gear-flow-panel]').count(), 'panel')
    await click(page, '[data-testid=gear-action-transfer-request]')
    await waitFor(page, () => page.locator('[data-testid=gf-modal-submit]').count(), 'tm')
    await click(page, '[data-testid=gf-modal-submit]')
    await waitFor(page, () => page.locator('[data-testid=transfer-record-TR-T8-1]').count(), 'tr')

    await page.goto(`${BASE}/shift`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=shift-gear-panel]').count(), 'shift')
    await click(page, '[data-testid=shift-return-T8]')
    await waitFor(page, () => page.locator('[data-testid=shift-existing-return-T8]').count(), 'ret')
    // 此时班次页已有转借核对块与确认按钮
    await waitFor(page, () => page.locator('[data-testid=shift-confirm-transfer-TR-T8-1]').count(), 'shift confirm btn')

    // 柜台先接办（在器材页接收，电量 3）
    await page.goto(`${BASE}/gear?serial=T8`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=receive-return-RT-T8-1]').count(), 'recv btn')
    await click(page, '[data-testid=receive-return-RT-T8-1]')
    await waitFor(page, () => page.locator('[data-testid=gf-form-receive-battery]').count(), 'recv modal')
    await click(page, '[data-testid=gf-modal-submit]')
    await waitFor(page, () => page.locator('[data-testid=return-record-RT-T8-1][data-status="已接办"]').count(), 'accepted')

    // 回到班次页点确认转借 → 冲突 A
    await page.goto(`${BASE}/shift`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=shift-confirm-transfer-TR-T8-1]').count(), 'shift btn again')
    await click(page, '[data-testid=shift-confirm-transfer-TR-T8-1]')
    await waitFor(page, () => page.locator('[data-testid=shift-transfer-TR-T8-1][data-status="未生效"]').count(), 'shift ineffective')
    const fb = await t(page, '[data-testid=shift-gear-feedback]')
    assert.ok(fb.includes('冲突') && fb.includes('未生效') && fb.includes('甲'), fb)
    console.log('A_SHIFT_CONFIRM_CONFLICT_OK')

    // 甲在器材页办结
    await page.goto(`${BASE}/gear?serial=T8`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=complete-return-RT-T8-1][data-actor="甲"]').count(), 'jia complete')
    await click(page, '[data-testid=complete-return-RT-T8-1][data-actor="甲"]')
    await waitFor(page, () => page.locator('[data-testid=return-receipt]').count(), 'receipt')
    assert.equal((await t(page, '[data-testid=return-completed-by]')).trim(), '甲')
    console.log('A_JIA_RECEIPT_OK')
  } catch (e) {
    console.error('A FAILED:', e.message)
    await page.screenshot({ path: '/workspace/verify/ui-fail-shiftA.png', fullPage: true }).catch(() => {})
    process.exitCode = 1
  } finally {
    await ctx.close()
  }
}

/* ---- 分支 B：待接件时在班次页确认转借 → 生效并接手，乙一格办结 ---- */
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push('B:' + e.message))
  try {
    await page.goto(`${BASE}/gear?serial=T8`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=gear-flow-panel]').count(), 'panelB')
    await click(page, '[data-testid=gear-load-conflict]')
    await waitFor(page, () => page.locator('[data-testid=transfer-record-TR-T8-1][data-status="申请中"]').count(), 'conflict')

    await page.goto(`${BASE}/shift`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=shift-confirm-transfer-TR-T8-1]').count(), 'shift confirm B')
    await click(page, '[data-testid=shift-confirm-transfer-TR-T8-1]')
    await waitFor(page, () => page.locator('[data-testid=shift-transfer-TR-T8-1][data-status="已生效"]').count(), 'shift effective')
    const fb = await t(page, '[data-testid=shift-gear-feedback]')
    assert.ok(fb.includes('实际生效') && fb.includes('乙') && fb.includes('RT-T8-1'), fb)
    console.log('B_SHIFT_CONFIRM_EFFECTIVE_OK')

    await page.goto(`${BASE}/gear?serial=T8`, { waitUntil: 'domcontentloaded' })
    await waitFor(page, () => page.locator('[data-testid=receive-return-RT-T8-1]').count(), 'recv B')
    await click(page, '[data-testid=receive-return-RT-T8-1]')
    await page.selectOption('[data-testid=gf-form-receive-battery]', '1')
    await click(page, '[data-testid=gf-modal-submit]')
    await waitFor(page, () => page.locator('[data-testid=return-record-RT-T8-1][data-status="已接办"]').count(), 'accepted B')
    await click(page, '[data-testid=complete-return-RT-T8-1][data-actor="乙"]')
    await waitFor(page, () => page.locator('[data-testid=return-receipt]').count(), 'receipt B')
    assert.equal((await t(page, '[data-testid=return-completed-by]')).trim(), '乙')
    console.log('B_YI_RECEIPT_LOW_BATTERY_OK')
  } catch (e) {
    console.error('B FAILED:', e.message)
    await page.screenshot({ path: '/workspace/verify/ui-fail-shiftB.png', fullPage: true }).catch(() => {})
    process.exitCode = 1
  } finally {
    await ctx.close()
  }
}

await browser.close()
if (errors.length) { console.error('PAGE ERRORS:', errors); process.exitCode = 1 }
console.log(process.exitCode ? 'SHIFT_CONFIRM_TEST_FAILED' : 'SHIFT_CONFIRM_TEST_PASSED')
