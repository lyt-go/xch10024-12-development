import assert from 'node:assert/strict'
import {
  initialGearFlowData,
  conflictScenarioData,
  requestTransfer,
  confirmTransfer,
  requestReturn,
  receiveReturn,
  completeReturn,
  takeoverReturn,
  recheckGear,
  issueLoan,
  registerAsset,
  confirmHandover,
  traceSerial,
  ownershipOf,
  deriveStock,
  outstandingSerials,
  parseBatteryText,
} from './gear-flow.mjs'

let passed = 0
const failures = []
function test(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    failures.push({ name, err })
    console.error(`  ✗ ${name}\n    ${err.message}`)
  }
}
function eq(actual, expected, msg) {
  assert.equal(actual, expected, msg)
}
function includes(haystack, needle, msg) {
  assert.ok(String(haystack).includes(needle), `${msg ?? 'expected substring'}: "${needle}" in "${haystack}"`)
}

const T = '2026-12-01T09:00:00.000+08:00'

/* ---------------- 电量文本解析 ---------------- */
console.log('电量解析')
test('parseBatteryText 支持格数 / 中文 / 百分比', () => {
  eq(parseBatteryText('1格'), 1)
  eq(parseBatteryText('只剩一格'), 1)
  eq(parseBatteryText('两格'), 2)
  eq(parseBatteryText('电量 4 格'), 4)
  eq(parseBatteryText('100%'), 5)
  eq(parseBatteryText('20%'), 1)
  eq(parseBatteryText('3'), 3)
  eq(parseBatteryText('随行器材样例'), null)
})

/* ---------------- 分支 A：柜台先接办，甲办结，转借未生效 ---------------- */
console.log('分支 A：原归还已由柜台接办 → 甲办结，乙转借保留未生效去向')
test('完整 A 链路与全部不变量', () => {
  let d = initialGearFlowData()
  // 甲发起转借申请
  let r = requestTransfer(d, { serial: 'T8', toPerson: '乙', handoverPoint: '北坡交接点', at: T })
  eq(r.ok, true, r.message)
  eq(r.id, 'TR-T8-1')
  d = r.data
  eq(d.transfers[0].status, '申请中')

  // 甲从班次交接列表页先发出归还请求
  r = requestReturn(d, { serial: 'T8', requester: '甲', source: 'shift', shiftRef: 'SH-T8-1', handoverPoint: '北坡交接点', at: T })
  eq(r.ok, true, r.message)
  eq(r.id, 'RT-T8-1')
  d = r.data

  // 申请阶段：库存不可领
  const stockPending = deriveStock(d, 'T8')
  eq(stockPending.issuable, false)
  eq(stockPending.state, 'return-pending')
  r = issueLoan(d, { serial: 'T8', person: '丙', at: T })
  eq(r.ok, false)
  eq(r.code, 'NOT_ISSUABLE')
  includes(r.message, '柜台尚未接收实物')

  // 不能再开第二笔归还
  r = requestReturn(d, { serial: 'T8', requester: '乙', at: T })
  eq(r.ok, false)
  eq(r.code, 'RETURN_EXISTS')
  eq(d.returns.length, 1)

  // 柜台实际接收实物，电量 3 格
  r = receiveReturn(d, { returnId: 'RT-T8-1', counterAgent: '柜台-王', batteryBars: 3, at: T })
  eq(r.ok, true, r.message)
  d = r.data
  eq(d.returns[0].status, '已接办')
  eq(d.returns[0].acceptedBy, '柜台-王')
  eq(deriveStock(d, 'T8').state, 'counter-received')

  // 乙在另一页确认转借 → 与已接办归还冲突：转借未生效
  r = confirmTransfer(d, { transferId: 'TR-T8-1', actor: '乙', at: T })
  eq(r.ok, false)
  eq(r.code, 'TRANSFER_CONFLICT_RETURN_ACCEPTED')
  d = r.data
  eq(d.transfers[0].status, '未生效')
  includes(d.transfers[0].ineffectiveReason, 'RT-T8-1')
  includes(r.message, '未生效')
  includes(r.message, '甲')
  // 实物责任人没有被改成乙
  eq(d.assets[0].holder, '甲')

  // 乙不能办结这笔归还
  r = completeReturn(d, { returnId: 'RT-T8-1', actor: '乙', at: T })
  eq(r.ok, false)
  eq(r.code, 'NOT_RETURN_OWNER')
  eq(d.returns[0].status, '已接办')

  // 甲沿原请求办结
  r = completeReturn(d, { returnId: 'RT-T8-1', actor: '甲', at: T })
  eq(r.ok, true, r.message)
  d = r.data
  const ret = d.returns[0]
  eq(ret.status, '已办结')
  eq(ret.completedBy, '甲')
  eq(ret.receiptNo, 'RCP-T8-1')
  eq(d.loans[0].status, '已归还')
  eq(d.assets[0].holder, null)
  eq(deriveStock(d, 'T8').issuable, true)

  // 不能两个人都拿到凭据：重复办结被拒，凭据唯一
  r = completeReturn(d, { returnId: 'RT-T8-1', actor: '乙', at: T })
  eq(r.ok, false)
  eq(r.code, 'RETURN_ALREADY_COMPLETED')
  eq(d.returns.filter((x) => x.receiptNo).length, 1)
  eq(d.returns[0].receiptNo, 'RCP-T8-1')
  // 甲再点一次也不会产生第二张
  r = completeReturn(d, { returnId: 'RT-T8-1', actor: '甲', at: T })
  eq(r.ok, false)
  eq(r.code, 'RETURN_ALREADY_COMPLETED')

  // 追溯：编号能查到关联链与继续核对指引
  const trace = traceSerial(d, 'T8')
  const kinds = trace.timeline.map((n) => n.kind)
  assert.ok(kinds.includes('原领用'), 'timeline has 原领用')
  assert.ok(kinds.includes('转借申请'))
  assert.ok(kinds.includes('转借未生效'))
  assert.ok(kinds.includes('归还申请'))
  assert.ok(kinds.includes('柜台接收'))
  assert.ok(kinds.includes('最后归还结果'))
  eq(trace.ownership.completedBy, '甲')
  eq(trace.ownership.receiptNo, 'RCP-T8-1')
  eq(trace.ownership.unfinishedTransfer?.id, 'TR-T8-1')
  includes(trace.ownership.continueCheck?.text ?? '', 'TR-T8-1')
  eq(trace.ownership.continueCheck?.route, '/gear?serial=T8')

  // 班次交接确认不丢器材、不改归还结果
  r = confirmHandover(d, { handoverId: 'SH-T8-1', confirmer: '乙', at: T })
  eq(r.ok, true, r.message)
  d = r.data
  eq(d.handovers[0].status, '已确认')
  eq(d.returns[0].status, '已办结')
  // 已闭环（合格回库）不再列入 outstanding
  eq(outstandingSerials(d, d.handovers[0]).includes('T8'), false)
})

/* ---------------- 分支 B：尚未接办 + 转借生效 → 乙接手并办结（一格电量） ---------------- */
console.log('分支 B：待接件时确认转借生效 → 乙接手原归还；一格电量门禁')
test('B 链路：冲突化解、乙唯一凭据、一格电量阻断再领用、复检合格放行', () => {
  let d = conflictScenarioData() // 已是：甲领用 + TR-T8-1 申请中 + RT-T8-1 待接件（班次来源）
  eq(d.transfers[0].status, '申请中')
  eq(d.returns[0].status, '待接件')
  eq(d.returns[0].source, 'shift')

  // 确认转借 → 与待接件归还冲突，规则让转借生效并由乙接手同一笔请求
  let r = confirmTransfer(d, { transferId: 'TR-T8-1', actor: '乙', at: T })
  eq(r.ok, true, r.message)
  eq(r.code, 'TRANSFER_EFFECTIVE_TAKEOVER')
  d = r.data
  eq(d.transfers[0].status, '已生效')
  eq(d.returns[0].handler, '乙')
  eq(d.returns[0].handlerRole, '转借接收人')
  eq(d.returns[0].transferId, 'TR-T8-1')
  eq(d.returns.length, 1, '没有新开归还')
  eq(d.assets[0].holder, '乙')

  // 显式接手接口幂等
  r = takeoverReturn(d, { returnId: 'RT-T8-1', actor: '乙', at: T })
  eq(r.ok, true)
  eq(r.code, 'ALREADY_TAKEN_OVER')

  // 柜台接收，电量只剩一格
  r = receiveReturn(d, { returnId: 'RT-T8-1', counterAgent: '柜台-李', batteryBars: 1, at: T })
  eq(r.ok, true, r.message)
  eq(r.code, 'LOW_BATTERY')
  includes(r.message, '只剩 1 格')
  d = r.data
  eq(d.returns[0].recheckRequired, true)
  eq(deriveStock(d, 'T8').state, 'counter-received')

  // 无关人员不能办结（甲凭原领用、乙凭已生效转借都在可交回链条上）
  r = completeReturn(d, { returnId: 'RT-T8-1', actor: '丙', at: T })
  eq(r.ok, false)
  eq(r.code, 'NOT_RETURN_OWNER')

  // 乙沿原请求办结 → 归还成功但带低电量标记
  r = completeReturn(d, { returnId: 'RT-T8-1', actor: '乙', at: T })
  eq(r.ok, true, r.message)
  includes(r.message, '只剩一格')
  includes(r.message, '重新核对合格')
  d = r.data
  eq(d.returns[0].completedBy, '乙')
  eq(d.returns[0].receiptNo, 'RCP-T8-1')
  eq(d.assets[0].stockState, 'recheck-needed')
  eq(d.assets[0].qualified, false)
  eq(deriveStock(d, 'T8').issuable, false)

  // 乙拿到凭据后，甲再办同一笔只能得到「已办结」，不可能两人各拿一张
  r = completeReturn(d, { returnId: 'RT-T8-1', actor: '甲', at: T })
  eq(r.ok, false)
  eq(r.code, 'RETURN_ALREADY_COMPLETED')

  // 下一班（丙）不能直接再次领用
  r = issueLoan(d, { serial: 'T8', person: '丙', team: '二班', at: T })
  eq(r.ok, false)
  eq(r.code, 'NOT_ISSUABLE')
  includes(r.message, '只剩一格')
  includes(r.message, '重新核对合格')

  // 重新核对但结论不合格 → 仍阻断
  r = recheckGear(d, { serial: 'T8', checker: '柜台-李', batteryBars: 2, result: '不合格', note: '校准漂移', at: T })
  eq(r.ok, true)
  d = r.data
  eq(deriveStock(d, 'T8').issuable, false)
  r = issueLoan(d, { serial: 'T8', person: '丙', at: T })
  eq(r.ok, false)

  // 重新核对合格（充电 / 校准后 4 格）→ 可给另一班开领用凭据
  r = recheckGear(d, { serial: 'T8', checker: '柜台-李', batteryBars: 4, calibrationOk: true, result: '合格', at: T })
  eq(r.ok, true, r.message)
  d = r.data
  eq(d.assets[0].qualified, true)
  eq(deriveStock(d, 'T8').issuable, true)

  r = issueLoan(d, { serial: 'T8', person: '丙', team: '二班', at: T })
  eq(r.ok, true, r.message)
  d = r.data
  eq(r.id, 'LOAN-T8-2')
  eq(d.loans[1].receiptNo, 'LY-T8-002')
  eq(d.assets[0].holder, '丙')

  // 凭据唯一性：全流程只有一张归还凭据且开给乙；甲没有归还凭据
  const receipts = d.returns.filter((x) => x.receiptNo)
  eq(receipts.length, 1)
  eq(receipts[0].completedBy, '乙')
  assert.ok(!d.events.some((e) => e.type === '归还办结' && e.actor === '甲' && e.detail.includes('凭据')))

  // 追溯链完整且说明完成人
  const trace = traceSerial(d, 'T8')
  eq(trace.ownership.completedBy, '乙')
  includes(trace.ownership.headline, '乙')
  includes(trace.ownership.headline, 'RCP-T8-1')
  // 转借已生效，不再有「未办完」的转借待核对
  eq(trace.ownership.unfinishedTransfer, undefined)
})

/* ---------------- 班次开始不丢在外器材 ---------------- */
console.log('班次接替独立性')
test('确认班次交接后，待接件归还与在外 T8 仍保留且可继续办理', () => {
  let d = initialGearFlowData()
  let r = requestReturn(d, { serial: 'T8', requester: '甲', source: 'shift', shiftRef: 'SH-T8-1', at: T })
  eq(r.ok, true)
  d = r.data
  r = confirmHandover(d, { handoverId: 'SH-T8-1', confirmer: '乙', at: T })
  eq(r.ok, true)
  d = r.data
  eq(d.handovers[0].status, '已确认')
  // outstanding 仍包含 T8
  eq(outstandingSerials(d, d.handovers[0]).includes('T8'), true)
  eq(deriveStock(d, 'T8').state, 'return-pending')
  eq(d.returns[0].status, '待接件')
  // 仍可接收并办结
  r = receiveReturn(d, { returnId: 'RT-T8-1', batteryBars: 5, at: T })
  eq(r.ok, true)
  d = r.data
  r = completeReturn(d, { returnId: 'RT-T8-1', actor: '甲', at: T })
  eq(r.ok, true, r.message)
})

/* ---------------- 显式乙接手（确认转借无冲突先生效的顺序） ---------------- */
console.log('显式接手接口')
test('已生效转借后乙可显式接手原归还，且已接办归还不允许改由乙接手', () => {
  let d = initialGearFlowData()
  let r = requestTransfer(d, { serial: 'T8', toPerson: '乙', handoverPoint: '交接点X', at: T })
  eq(r.ok, true); d = r.data
  r = confirmTransfer(d, { transferId: 'TR-T8-1', at: T }) // 无归还 → 正常生效
  eq(r.ok, true); d = r.data
  eq(d.transfers[0].status, '已生效')
  // 甲仍登记了一笔自己的归还
  r = requestReturn(d, { serial: 'T8', requester: '甲', source: 'gear', at: T })
  eq(r.ok, true); d = r.data
  r = takeoverReturn(d, { returnId: 'RT-T8-1', actor: '乙', at: T })
  eq(r.ok, true, r.message); d = r.data
  eq(d.returns[0].handler, '乙')
  // 柜台接收后，已接办状态下再尝试接手应被拒（归属锚定）
  r = receiveReturn(d, { returnId: 'RT-T8-1', batteryBars: 3, at: T })
  eq(r.ok, true); d = r.data
  // 此时 handler 已是乙，直接由乙办结成功
  r = completeReturn(d, { returnId: 'RT-T8-1', actor: '乙', at: T })
  eq(r.ok, true, r.message)
  d = r.data
  eq(d.returns[0].completedBy, '乙')

  // 另一条：归还先接办，转借才确认 → 未生效（分支 A 已覆盖），这里验证 takeover 对已接办拒绝
  d = conflictScenarioData()
  r = receiveReturn(d, { returnId: 'RT-T8-1', batteryBars: 3, at: T })
  d = r.data
  r = takeoverReturn(d, { returnId: 'RT-T8-1', actor: '乙', at: T })
  eq(r.ok, false)
  eq(r.code, 'RETURN_ACCEPTED_LOCKED')
})

/* ---------------- 登记与重复转借防护 ---------------- */
console.log('基础防护')
test('登记器材、重复转借申请被拒、未知编号查询', () => {
  let d = initialGearFlowData()
  let r = registerAsset(d, { serial: 'G-9', calibratedAt: '2026-12-01 08:00', batteryText: '4格' })
  eq(r.ok, true); d = r.data
  eq(d.assets.find((a) => a.serial === 'G-9').batteryBars, 4)
  r = requestTransfer(d, { serial: 'G-9', fromPerson: '甲', toPerson: '乙', handoverPoint: '点', at: T })
  eq(r.ok, true); d = r.data
  r = requestTransfer(d, { serial: 'G-9', fromPerson: '甲', toPerson: '丙', handoverPoint: '点', at: T })
  eq(r.ok, false); eq(r.code, 'TRANSFER_EXISTS')
  const trace = traceSerial(d, 'NO-SUCH')
  eq(trace.timeline.length, 0)
  eq(ownershipOf(d, 'NO-SUCH').headline, 'NO-SUCH 暂无归还记录')
})

console.log(`\n结果：${passed} 通过，${failures.length} 失败`)
if (failures.length) {
  for (const f of failures) console.error('FAILED:', f.name, f.err)
  process.exit(1)
}
