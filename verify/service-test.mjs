import assert from 'node:assert/strict'

// 内存版 localStorage + window 垫片，必须在动态导入服务 bundle 之前装好。
const mem = new Map()
const localStorageShim = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  clear: () => mem.clear(),
}
globalThis.window = { localStorage: localStorageShim }
globalThis.localStorage = localStorageShim

const { gearFlowApi } = await import('./gear-service.mjs')

let passed = 0
function test(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.stack || err.message}`)
    process.exitCode = 1
  }
}

const KEY = 'field-notebook:gear-flow-v1'

test('首次 state() 播种基础剧情并写入 localStorage，同时并入通用 gear 台账', () => {
  const state = gearFlowApi.state()
  assert.ok(mem.has(KEY), 'flow key persisted')
  const raw = JSON.parse(mem.get(KEY))
  assert.equal(raw.version, 1)
  assert.ok(raw.assets.some((a) => a.serial === 'T8'))
  assert.ok(raw.loans.some((l) => l.id === 'LOAN-T8-1' && l.person === '甲'))
  // 通用台账 GEAR-0001..3 被并入目录
  assert.ok(state.assets.some((a) => a.serial === 'GEAR-0001'))
})

test('分支 A 经服务 API 走通且每步落盘', () => {
  gearFlowApi.reset()
  let r = gearFlowApi.requestTransfer({ serial: 'T8', toPerson: '乙', handoverPoint: '北坡交接点' })
  assert.equal(r.ok, true, r.message)
  r = gearFlowApi.requestReturn({ serial: 'T8', requester: '甲', source: 'shift', shiftRef: 'SH-T8-1' })
  assert.equal(r.ok, true, r.message)
  r = gearFlowApi.receiveReturn({ returnId: 'RT-T8-1', batteryBars: 3 })
  assert.equal(r.ok, true, r.message)
  r = gearFlowApi.confirmTransfer({ transferId: 'TR-T8-1', actor: '乙' })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'TRANSFER_CONFLICT_RETURN_ACCEPTED')
  r = gearFlowApi.completeReturn({ returnId: 'RT-T8-1', actor: '甲' })
  assert.equal(r.ok, true, r.message)

  const persisted = JSON.parse(mem.get(KEY))
  const ret = persisted.returns.find((x) => x.id === 'RT-T8-1')
  assert.equal(ret.status, '已办结')
  assert.equal(ret.completedBy, '甲')
  assert.equal(ret.receiptNo, 'RCP-T8-1')
  assert.equal(persisted.transfers[0].status, '未生效')

  const trace = gearFlowApi.trace('T8')
  assert.equal(trace.ownership.completedBy, '甲')
  assert.ok(trace.timeline.some((n) => n.kind === '转借未生效'))
})

test('冲突现场装载与重置', () => {
  const scenario = gearFlowApi.loadConflictScenario()
  assert.equal(scenario.transfers[0].status, '申请中')
  assert.equal(scenario.returns[0].status, '待接件')
  assert.equal(scenario.returns[0].source, 'shift')
  const base = gearFlowApi.reset()
  assert.equal(base.transfers.length, 0)
  assert.equal(base.returns.length, 0)
  assert.equal(base.loans.length, 1)
})

console.log(`\n服务层测试：${passed} 通过`)
if (process.exitCode) process.exit(1)
