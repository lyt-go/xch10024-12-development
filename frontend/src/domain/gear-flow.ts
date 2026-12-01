/**
 * 随行器材 T8（及任意器材编号）的「领用 → 转借 → 归还 → 回库核对 → 再领用」领域引擎。
 *
 * 本文件不依赖 Vue / localStorage / window，所有流转都是对 GearFlowData 的纯函数式变更，
 * 方便页面、本地服务以及外部测试直接调用与核对。
 *
 * 关键业务不变量（来自需求）：
 * 1. 归还申请登记后、柜台实际接收实物前，器材库存不得变成「可领」。
 * 2. 同一台器材同一时间只允许一笔进行中的归还请求；改由他人办理时沿原请求继续，不再新开归还。
 * 3. 原归还已由柜台接办时，确认转借不得生效：转借保留「未生效」去向，归还原申请人办结。
 * 4. 归还尚未接办且转借已实际生效时，转借接收人可接手同一笔归还并办结。
 * 5. 一笔归还只产生一张归还凭据，任何情况下都不能两个人各拿一张。
 * 6. 班次交接确认（接替班次开始）不影响器材在外/归还状态，仍在外器材不得丢失。
 * 7. 回库电量只剩一格时归还可以成功，但必须重新核对合格后才能给下一班开领用凭据。
 */

export const FLOW_VERSION = 1

export type StockState =
  | 'in-stock' // 在库且核对合格，可开领用凭据
  | 'out-on-loan' // 已领用（或转借生效后由接收人持有），仍在外
  | 'return-pending' // 归还申请已登记，柜台尚未接收实物
  | 'counter-received' // 柜台已实际接收实物，归还待办结
  | 'recheck-needed' // 已回库但电量仅一格 / 核对不合格，待重新核对

export type TransferStatus = '申请中' | '已生效' | '未生效' | '已取消'
export type ReturnStatus = '待接件' | '已接办' | '已办结' | '已取消'
export type RecheckResult = '合格' | '不合格'

export interface GearAsset {
  serial: string
  calibratedAt: string
  batteryBars: number | null
  calibrationOk: boolean
  /** 当前在库核对是否合格；电量一格回库后会被置为 false，重新核对合格后恢复。 */
  qualified: boolean
  /** 当前实际责任人（持有实物或负责归还的人）；在库为 null。 */
  holder: string | null
  team?: string
  stockState: StockState
  stateText: string
  createdAt: string
  updatedAt: string
}

export interface LoanRecord {
  id: string
  receiptNo: string
  serial: string
  person: string
  team?: string
  shiftRef?: string
  handoverPoint?: string
  createdAt: string
  issuedAt: string
  status: '已领用' | '已归还'
  batteryBars?: number | null
  returnId?: string
  closedAt?: string
}

export interface TransferRecord {
  id: string
  serial: string
  fromPerson: string
  toPerson: string
  handoverPoint: string
  team?: string
  createdAt: string
  requestedAt: string
  confirmedAt?: string
  status: TransferStatus
  actor?: string
  /** 确认转借时与之冲突（或联动）的归还请求编号。 */
  returnId?: string
  conflictCode?: 'RETURN_ACCEPTED' | 'RETURN_PENDING'
  ineffectiveReason?: string
  note?: string
}

export interface FlowEvent {
  at: string
  type: string
  actor?: string
  detail: string
}

export interface ReturnRecord {
  id: string
  receiptNo?: string
  serial: string
  loanId?: string
  /** 归还申请人，通常是原领用人（甲）。 */
  requester: string
  /** 当前办理责任人；转借生效并接手后可变为乙。 */
  handler: string
  handlerRole: '原领用人' | '转借接收人'
  /** 归还请求从哪个页面发出：随行器材页 / 班次交接列表页。 */
  source: 'gear' | 'shift'
  shiftRef?: string
  handoverPoint?: string
  createdAt: string
  status: ReturnStatus
  acceptedAt?: string
  receivedAt?: string
  acceptedBy?: string
  batteryBars?: number | null
  batteryNote?: string
  calibrationOk?: boolean
  /** 回库核对发现电量不足 / 校准不合格，需要重新核对。 */
  recheckRequired: boolean
  takeoverAt?: string
  transferId?: string
  completedAt?: string
  completedBy?: string
  events: FlowEvent[]
}

export interface RecheckRecord {
  id: string
  serial: string
  returnId?: string
  checker: string
  checkedAt: string
  batteryBars: number
  calibrationOk: boolean
  result: RecheckResult
  note?: string
}

export interface ShiftHandover {
  id: string
  shiftNo?: string
  fromPerson: string
  toPerson: string
  handoverPoint: string
  team?: string
  serials: string[]
  status: '待交接' | '已确认'
  createdAt: string
  confirmedAt?: string
  confirmer?: string
  note?: string
}

export interface GearFlowData {
  version: number
  assets: GearAsset[]
  loans: LoanRecord[]
  transfers: TransferRecord[]
  returns: ReturnRecord[]
  rechecks: RecheckRecord[]
  handovers: ShiftHandover[]
  events: FlowEvent[]
}

export interface OpResult {
  ok: boolean
  message: string
  code?: string
  conflict?: boolean
  id?: string
}

export type OpOutcome = OpResult & { data: GearFlowData }

export const LOW_BATTERY_BARS = 1

/** 把「电量记录」自由文本解析成格数（1-5）；无法判断时返回 null。 */
export function parseBatteryText(text: string | number | null | undefined): number | null {
  if (text === null || text === undefined || text === '') return null
  if (typeof text === 'number' && Number.isFinite(text)) {
    return text >= 1 && text <= 5 ? Math.round(text) : null
  }
  const raw = String(text).trim()
  const percent = raw.match(/(\d+(?:\.\d+)?)\s*%/)
  if (percent) {
    return Math.min(5, Math.max(1, Math.ceil(Number(percent[1]) / 20)))
  }
  const digitGrid = raw.match(/([1-5])\s*格/)
  if (digitGrid) return Number(digitGrid[1])
  const cnGrid = raw.match(/([一二两三四五])\s*格/)
  if (cnGrid) {
    const map: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5 }
    return map[cnGrid[1]] ?? null
  }
  const afterLabel = raw.match(/电量[^0-9一二两三四五]{0,6}([1-5])(?!\d)/)
  if (afterLabel) return Number(afterLabel[1])
  if (/^[1-5]$/.test(raw)) return Number(raw)
  return null
}

export function batteryLabel(bars: number | null | undefined): string {
  if (bars === null || bars === undefined) return '电量未记录'
  if (bars <= LOW_BATTERY_BARS) return `仅剩 ${bars} 格（低电量）`
  return `${bars} 格`
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function nowIso(at?: string): string {
  return at ?? new Date().toISOString()
}

function cloneData(data: GearFlowData): GearFlowData {
  return JSON.parse(JSON.stringify(data)) as GearFlowData
}

function pushEvent(data: GearFlowData, event: FlowEvent): void {
  data.events.push(event)
}

function serialCount<T extends { serial: string }>(list: T[], serial: string): number {
  return list.filter((item) => item.serial === serial).length
}

function findAsset(data: GearFlowData, serial: string): GearAsset | undefined {
  const key = serial.trim()
  return data.assets.find((item) => item.serial === key)
}

function requireAsset(data: GearFlowData, serial: string, at: string): GearAsset {
  const key = serial.trim()
  let asset = findAsset(data, key)
  if (!asset) {
    asset = {
      serial: key,
      calibratedAt: '',
      batteryBars: null,
      calibrationOk: true,
      qualified: true,
      holder: null,
      stockState: 'in-stock',
      stateText: '在库可领',
      createdAt: at,
      updatedAt: at,
    }
    data.assets.push(asset)
  }
  return asset
}

export function findOpenReturn(data: GearFlowData, serial: string): ReturnRecord | undefined {
  return data.returns
    .filter((r) => r.serial === serial.trim() && (r.status === '待接件' || r.status === '已接办'))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0]
}

export function findEffectiveTransfer(data: GearFlowData, serial: string): TransferRecord | undefined {
  return data.transfers
    .filter((t) => t.serial === serial.trim() && t.status === '已生效')
    .sort((a, b) => ((a.confirmedAt ?? a.createdAt) < (b.confirmedAt ?? b.createdAt) ? 1 : -1))[0]
}

export function findActiveLoan(data: GearFlowData, serial: string): LoanRecord | undefined {
  return data.loans
    .filter((l) => l.serial === serial.trim() && l.status === '已领用')
    .sort((a, b) => (a.issuedAt < b.issuedAt ? 1 : -1))[0]
}

/** 依据全部记录重算器材库存状态与文案——库存「可领」只由这条派生规则决定。 */
export function deriveStock(
  data: GearFlowData,
  serial: string,
): { state: StockState; text: string; issuable: boolean; reason: string } {
  const key = serial.trim()
  const asset = findAsset(data, key)
  const openReturn = findOpenReturn(data, key)
  const activeLoan = findActiveLoan(data, key)

  if (openReturn?.status === '待接件') {
    return {
      state: 'return-pending',
      text: `归还申请待柜台接件（${openReturn.id}）· 库存不可领`,
      issuable: false,
      reason: `归还请求 ${openReturn.id} 已登记，但柜台尚未接收实物，T8 仍按在外管理，库存不会变成可领。`,
    }
  }
  if (openReturn?.status === '已接办') {
    return {
      state: 'counter-received',
      text: `柜台已接收实物（${openReturn.id}）· 待办结开凭据`,
      issuable: false,
      reason: `归还请求 ${openReturn.id} 已由柜台接办，尚未办结并开具归还凭据。`,
    }
  }
  if (activeLoan) {
    return {
      state: 'out-on-loan',
      text: `在外领用（责任人：${activeLoan.person}）`,
      issuable: false,
      reason: `T8 已由 ${activeLoan.person} 领用，领用凭据 ${activeLoan.receiptNo}，尚未完成归还。`,
    }
  }
  if (asset && asset.qualified === false) {
    return {
      state: 'recheck-needed',
      text: asset.batteryBars !== null && asset.batteryBars <= LOW_BATTERY_BARS
        ? `回库电量只剩一格 · 待重新核对合格`
        : '回库核对未合格 · 待重新核对',
      issuable: false,
      reason: 'T8 回库核对未通过（电量只剩一格或校准异常），重新核对合格前不能给下一班开具领用凭据。',
    }
  }
  return { state: 'in-stock', text: '在库可领（编号 / 校准已核对）', issuable: true, reason: '' }
}

function refreshAssetState(data: GearFlowData, serial: string): GearAsset | undefined {
  const asset = findAsset(data, serial)
  if (!asset) return undefined
  const derived = deriveStock(data, serial)
  asset.stockState = derived.state
  asset.stateText = derived.text
  asset.updatedAt = new Date().toISOString()
  return asset
}

/** 首次打开时的基础数据：T8 已由甲领用，班组交接记录已登记；转借与归还由剧情动作产生。 */
export function initialGearFlowData(): GearFlowData {
  const data: GearFlowData = {
    version: FLOW_VERSION,
    assets: [
      {
        serial: 'T8',
        calibratedAt: '2026-11-25 10:20',
        batteryBars: 3,
        calibrationOk: true,
        qualified: true,
        holder: '甲',
        team: '勘探一班',
        stockState: 'out-on-loan',
        stateText: '在外领用（责任人：甲）',
        createdAt: '2026-11-30T08:00:00.000Z',
        updatedAt: '2026-11-30T08:10:00.000Z',
      },
    ],
    loans: [
      {
        id: 'LOAN-T8-1',
        receiptNo: 'LY-T8-001',
        serial: 'T8',
        person: '甲',
        team: '勘探一班',
        shiftRef: 'SH-T8-1',
        handoverPoint: '北坡交接点',
        createdAt: '2026-11-30T08:10:00.000+08:00',
        issuedAt: '2026-11-30T08:10:00.000+08:00',
        status: '已领用',
        batteryBars: 3,
      },
    ],
    transfers: [],
    returns: [],
    rechecks: [],
    handovers: [
      {
        id: 'SH-T8-1',
        shiftNo: 'SHIF-T8-01',
        fromPerson: '甲',
        toPerson: '乙',
        handoverPoint: '北坡交接点',
        team: '勘探一班',
        serials: ['T8'],
        status: '待交接',
        createdAt: '2026-12-01T07:50:00.000+08:00',
        note: '甲的班次交接列表：出发人员甲、接替人员乙，交接点北坡交接点，关联器材 T8。',
      },
    ],
    events: [
      {
        at: '2026-11-30T08:10:00.000+08:00',
        type: '领用',
        actor: '甲',
        detail: '甲原领用 T8，开具领用凭据 LY-T8-001。',
      },
    ],
  }
  return data
}

/**
 * 直接构造需求描述的冲突现场：甲已领用 T8 → 已发出转借申请（甲→乙，交接点）
 * → 甲从班次交接列表页发出归还请求，申请已登记、柜台尚未接收实物。
 */
export function conflictScenarioData(): GearFlowData {
  const data = initialGearFlowData()
  data.transfers.push({
    id: 'TR-T8-1',
    serial: 'T8',
    fromPerson: '甲',
    toPerson: '乙',
    handoverPoint: '北坡交接点',
    team: '勘探一班',
    createdAt: '2026-12-01T08:05:00.000+08:00',
    requestedAt: '2026-12-01T08:05:00.000+08:00',
    status: '申请中',
  })
  const returnRecord: ReturnRecord = {
    id: 'RT-T8-1',
    serial: 'T8',
    loanId: 'LOAN-T8-1',
    requester: '甲',
    handler: '甲',
    handlerRole: '原领用人',
    source: 'shift',
    shiftRef: 'SH-T8-1',
    handoverPoint: '北坡交接点',
    createdAt: '2026-12-01T08:20:00.000+08:00',
    status: '待接件',
    batteryBars: 3,
    recheckRequired: false,
    events: [
      {
        at: '2026-12-01T08:20:00.000+08:00',
        type: '归还申请',
        actor: '甲',
        detail: '甲从班次交接列表页对 T8 发出归还请求；申请已登记，柜台尚未接收实物。',
      },
    ],
  }
  data.returns.push(returnRecord)
  data.events.push(
    {
      at: '2026-12-01T08:05:00.000+08:00',
      type: '转借申请',
      actor: '甲',
      detail: '甲发出 T8 转借申请，准备在北坡交接点交给乙。',
    },
    {
      at: '2026-12-01T08:20:00.000+08:00',
      type: '归还申请',
      actor: '甲',
      detail: '甲从班次交接列表页发出 T8 归还请求 RT-T8-1，状态待接件。',
    },
  )
  return data
}

function fail(data: GearFlowData, message: string, code?: string, id?: string): OpOutcome {
  return { ok: false, message, code, id, data }
}

function ok(data: GearFlowData, message: string, extra: Partial<OpResult> = {}): OpOutcome {
  return { ok: true, message, data, ...extra }
}

/* ------------------------------ 器材台账 ------------------------------ */

export interface RegisterAssetInput {
  serial: string
  calibratedAt?: string
  batteryBars?: number | null
  batteryText?: string
  calibrationOk?: boolean
  holder?: string | null
  team?: string
  at?: string
}

export function registerAsset(source: GearFlowData, input: RegisterAssetInput): OpOutcome {
  const data = cloneData(source)
  const serial = input.serial?.trim()
  if (!serial) return fail(data, '请填写器材编号后再登记。', 'MISSING_SERIAL')
  const at = nowIso(input.at)
  const bars = input.batteryBars ?? parseBatteryText(input.batteryText)
  const existing = findAsset(data, serial)
  if (existing) {
    if (input.calibratedAt !== undefined) existing.calibratedAt = input.calibratedAt.trim()
    if (bars !== null && bars !== undefined) existing.batteryBars = bars
    if (input.calibrationOk !== undefined) existing.calibrationOk = input.calibrationOk
    if (input.team) existing.team = input.team
    refreshAssetState(data, serial)
    return ok(data, `器材 ${serial} 已在随行器材台账中，编号与校准情况已核对。`, { id: serial })
  }
  const asset: GearAsset = {
    serial,
    calibratedAt: input.calibratedAt?.trim() ?? '',
    batteryBars: bars,
    calibrationOk: input.calibrationOk ?? true,
    qualified: input.calibrationOk === false ? false : true,
    holder: input.holder ?? null,
    team: input.team,
    stockState: 'in-stock',
    stateText: '在库可领',
    createdAt: at,
    updatedAt: at,
  }
  if (bars !== null && bars <= LOW_BATTERY_BARS) {
    asset.qualified = false
    asset.stockState = 'recheck-needed'
    asset.stateText = '电量只剩一格 · 待重新核对合格'
  }
  data.assets.push(asset)
  pushEvent(data, { at, type: '器材登记', actor: input.holder ?? '台账', detail: `登记随行器材 ${serial}，校准时刻「${asset.calibratedAt || '未记录'}」，${batteryLabel(bars)}。` })
  return ok(data, `器材 ${serial} 已登记，可按编号核对校准与电量。`, { id: serial })
}

/* ------------------------------ 领用 ------------------------------ */

export interface IssueLoanInput {
  serial: string
  person: string
  team?: string
  shiftRef?: string
  handoverPoint?: string
  at?: string
}

export function issueLoan(source: GearFlowData, input: IssueLoanInput): OpOutcome {
  const data = cloneData(source)
  const serial = input.serial?.trim()
  const person = input.person?.trim()
  if (!serial) return fail(data, '请填写器材编号。', 'MISSING_SERIAL')
  if (!person) return fail(data, '请填写领用人员（如甲 / 乙 / 下一班负责人）。', 'MISSING_PERSON')
  const at = nowIso(input.at)
  requireAsset(data, serial, at)

  const derived = deriveStock(data, serial)
  if (!derived.issuable) {
    return fail(data, `不能领用 ${serial}：${derived.reason}`, 'NOT_ISSUABLE')
  }

  const n = serialCount(data.loans, serial) + 1
  const loan: LoanRecord = {
    id: `LOAN-${serial}-${n}`,
    receiptNo: `LY-${serial}-${String(n).padStart(3, '0')}`,
    serial,
    person,
    team: input.team?.trim() || findAsset(data, serial)?.team,
    shiftRef: input.shiftRef,
    handoverPoint: input.handoverPoint,
    createdAt: at,
    issuedAt: at,
    status: '已领用',
    batteryBars: findAsset(data, serial)?.batteryBars ?? null,
  }
  data.loans.push(loan)
  const asset = findAsset(data, serial)!
  asset.holder = person
  if (input.team) asset.team = input.team.trim()
  refreshAssetState(data, serial)
  pushEvent(data, {
    at,
    type: '领用',
    actor: person,
    detail: `${person} 领用 ${serial}，开具领用凭据 ${loan.receiptNo}${input.handoverPoint ? `，交接点：${input.handoverPoint}` : ''}。`,
  })
  return ok(data, `领用成功：已为 ${person} 开具 ${serial} 领用凭据 ${loan.receiptNo}。`, { id: loan.id })
}

/* ------------------------------ 转借申请 ------------------------------ */

export interface RequestTransferInput {
  serial: string
  fromPerson?: string
  toPerson: string
  handoverPoint: string
  team?: string
  at?: string
}

export function requestTransfer(source: GearFlowData, input: RequestTransferInput): OpOutcome {
  const data = cloneData(source)
  const serial = input.serial?.trim()
  const toPerson = input.toPerson?.trim()
  const point = input.handoverPoint?.trim()
  if (!serial) return fail(data, '请填写器材编号。', 'MISSING_SERIAL')
  if (!toPerson) return fail(data, '请填写转借接收人（如乙）。', 'MISSING_TO_PERSON')
  if (!point) return fail(data, '请填写交接地点（交接点）。', 'MISSING_POINT')
  const at = nowIso(input.at)
  const asset = requireAsset(data, serial, at)
  const activeLoan = findActiveLoan(data, serial)
  const fromPerson = input.fromPerson?.trim() || asset.holder || activeLoan?.person || ''
  if (!fromPerson) {
    return fail(data, `T8（${serial}）当前没有在领责任人，无法发起转借；请先办理领用。`, 'NO_CUSTODY')
  }
  const openTransfer = data.transfers
    .filter((t) => t.serial === serial && (t.status === '申请中' || t.status === '已生效'))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0]
  if (openTransfer) {
    return fail(
      data,
      `${serial} 已有一笔「${openTransfer.status}」的转借 ${openTransfer.id}（${openTransfer.fromPerson} → ${openTransfer.toPerson}），请在转借记录中继续核对，不能重复发起。`,
      'TRANSFER_EXISTS',
      openTransfer.id,
    )
  }
  const n = serialCount(data.transfers, serial) + 1
  const transfer: TransferRecord = {
    id: `TR-${serial}-${n}`,
    serial,
    fromPerson,
    toPerson,
    handoverPoint: point,
    team: input.team?.trim() || asset.team,
    createdAt: at,
    requestedAt: at,
    status: '申请中',
  }
  data.transfers.push(transfer)
  pushEvent(data, {
    at,
    type: '转借申请',
    actor: fromPerson,
    detail: `${fromPerson} 发出 ${serial} 转借申请 ${transfer.id}，准备在${point}交给 ${toPerson}，等待确认转借。`,
  })
  return ok(
    data,
    `转借申请已登记：${fromPerson} → ${toPerson}，交接点「${point}」。请 ${toPerson} 到交接点后在转借记录中执行「确认转借」。`,
    { id: transfer.id },
  )
}

/* ------------------------------ 确认转借（冲突核心） ------------------------------ */

export interface ConfirmTransferInput {
  transferId: string
  actor?: string
  at?: string
}

export function confirmTransfer(source: GearFlowData, input: ConfirmTransferInput): OpOutcome {
  const data = cloneData(source)
  const transfer = data.transfers.find((t) => t.id === input.transferId)
  if (!transfer) return fail(data, `没有找到转借记录 ${input.transferId}。`, 'TRANSFER_NOT_FOUND')
  if (transfer.status !== '申请中') {
    return fail(data, `转借 ${transfer.id} 当前状态为「${transfer.status}」，不能重复确认。`, 'TRANSFER_NOT_PENDING', transfer.id)
  }
  const at = nowIso(input.at)
  const actor = input.actor?.trim() || transfer.toPerson
  const openReturn = findOpenReturn(data, transfer.serial)

  // 情形一：没有进行中的归还 —— 转借正常生效，实物责任转移给接收人。
  if (!openReturn) {
    transfer.status = '已生效'
    transfer.confirmedAt = at
    transfer.actor = actor
    const asset = findAsset(data, transfer.serial)
    if (asset) asset.holder = transfer.toPerson
    refreshAssetState(data, transfer.serial)
    pushEvent(data, {
      at,
      type: '转借生效',
      actor,
      detail: `确认转借 ${transfer.id}：${transfer.fromPerson} 已在${transfer.handoverPoint}把 ${transfer.serial} 交给 ${transfer.toPerson}，转借实际生效。`,
    })
    return ok(data, `确认转借成功：${transfer.serial} 已实际交由 ${transfer.toPerson} 持有（转借 ${transfer.id} 已生效）。`, {
      id: transfer.id,
      code: 'TRANSFER_EFFECTIVE',
    })
  }

  // 情形二 A：原归还已由柜台接办 —— 归还归属已锚定原申请人，转借不能生效，只保留未生效去向。
  if (openReturn.status === '已接办') {
    transfer.status = '未生效'
    transfer.confirmedAt = at
    transfer.actor = actor
    transfer.returnId = openReturn.id
    transfer.conflictCode = 'RETURN_ACCEPTED'
    transfer.ineffectiveReason =
      `原归还请求 ${openReturn.id} 已由柜台接办（${openReturn.acceptedBy ?? '柜台'}${openReturn.receivedAt ? ` 于 ${formatDateTime(openReturn.receivedAt)} 实际接收实物` : '已接件'}），${transfer.serial} 的归还沿原请求由 ${openReturn.requester} 办结；本次转借不再生效，仅保留「${transfer.fromPerson} → ${transfer.toPerson}」的去向记录供核对。`
    pushEvent(data, {
      at,
      type: '转借冲突·未生效',
      actor,
      detail: `确认转借 ${transfer.id} 与已接办的归还 ${openReturn.id} 冲突：转借标记为未生效，归还仍由原申请人 ${openReturn.requester} 沿原请求办结。`,
    })
    return {
      ok: false,
      conflict: true,
      code: 'TRANSFER_CONFLICT_RETURN_ACCEPTED',
      id: transfer.id,
      data,
      message:
        `确认转借与尚在流程中的归还发生冲突：原归还 ${openReturn.id} 已由柜台接办，转借 ${transfer.id} 保留为「未生效」去向。` +
        `请由原领用人 ${openReturn.requester} 沿原归还请求完成办结；${transfer.toPerson} 不能取得该笔归还的凭据。`,
    }
  }

  // 情形二 B：归还仅登记、柜台尚未接件，且乙已拿着同一台器材到交接点 —— 转借可实际生效，
  // 并把同一笔原归还的办理责任交给乙（请求编号不变，不另开归还）。
  transfer.status = '已生效'
  transfer.confirmedAt = at
  transfer.actor = actor
  transfer.returnId = openReturn.id
  transfer.conflictCode = 'RETURN_PENDING'
  const asset = findAsset(data, transfer.serial)
  if (asset) asset.holder = transfer.toPerson
  openReturn.transferId = transfer.id
  openReturn.handler = transfer.toPerson
  openReturn.handlerRole = '转借接收人'
  openReturn.takeoverAt = at
  openReturn.events.push({
    at,
    type: '乙接手归还',
    actor: transfer.toPerson,
    detail: `转借 ${transfer.id} 已实际生效（${transfer.fromPerson} → ${transfer.toPerson}）；归还 ${openReturn.id} 尚未接件，${transfer.toPerson} 接手该笔原归还，请求编号与申请内容不变。`,
  })
  pushEvent(data, {
    at,
    type: '转借生效·归还接手',
    actor,
    detail: `确认转借 ${transfer.id} 与待接件归还 ${openReturn.id} 冲突，按规则让转借生效：${transfer.toPerson} 接手原归还 ${openReturn.id}。`,
  })
  refreshAssetState(data, transfer.serial)
  return ok(
    data,
    `确认转借成功但存在归还冲突，已按规则处理：转借 ${transfer.id} 实际生效，${transfer.toPerson} 已接手原归还请求 ${openReturn.id}（无需另开归还）。柜台接收实物并核对电量后，由 ${transfer.toPerson} 沿原请求办结，归还凭据只开给 ${transfer.toPerson}。`,
    { id: transfer.id, code: 'TRANSFER_EFFECTIVE_TAKEOVER', conflict: true },
  )
}

/* ------------------------------ 乙接手原归还 ------------------------------ */

export interface TakeoverReturnInput {
  returnId: string
  actor: string
  at?: string
}

export function takeoverReturn(source: GearFlowData, input: TakeoverReturnInput): OpOutcome {
  const data = cloneData(source)
  const record = data.returns.find((r) => r.id === input.returnId)
  if (!record) return fail(data, `没有找到归还请求 ${input.returnId}。`, 'RETURN_NOT_FOUND')
  const actor = input.actor?.trim()
  if (!actor) return fail(data, '请填写接手人（乙）。', 'MISSING_ACTOR')
  if (record.status === '已办结') {
    return fail(data, `归还 ${record.id} 已办结，凭据 ${record.receiptNo ?? ''} 已开给 ${record.completedBy}，不能再接手。`, 'RETURN_COMPLETED')
  }
  if (record.status === '已接办') {
    return fail(
      data,
      `归还 ${record.id} 已由柜台接办，按规则由原申请人 ${record.requester} 沿原请求办结；转借接收人不改变这笔归还的办理归属。`,
      'RETURN_ACCEPTED_LOCKED',
    )
  }
  const transfer = findEffectiveTransfer(data, record.serial)
  if (!transfer || transfer.toPerson !== actor) {
    return fail(
      data,
      `${actor} 与 ${record.serial} 之间没有「已生效」的转借记录，不能接手归还 ${record.id}；请先在交接点完成「确认转借」。`,
      'NO_EFFECTIVE_TRANSFER',
    )
  }
  if (record.handler === actor) {
    return ok(data, `${actor} 已经接手原归还请求 ${record.id}，可直接在柜台接收后办结。`, { id: record.id, code: 'ALREADY_TAKEN_OVER' })
  }
  const at = nowIso(input.at)
  record.handler = actor
  record.handlerRole = '转借接收人'
  record.transferId = transfer.id
  record.takeoverAt = at
  record.events.push({
    at,
    type: '乙接手归还',
    actor,
    detail: `${actor} 依据已生效转借 ${transfer.id} 接手原归还请求 ${record.id}；原请求（申请人 ${record.requester}）编号不变。`,
  })
  pushEvent(data, { at, type: '归还接手', actor, detail: `${actor} 接手 ${record.serial} 的原归还请求 ${record.id}。` })
  return ok(data, `${actor} 已接手原归还请求 ${record.id}：无需另开归还，柜台接收实物后由 ${actor} 办结即可。`, { id: record.id })
}

/* ------------------------------ 发出归还请求 ------------------------------ */

export interface RequestReturnInput {
  serial: string
  requester?: string
  source?: 'gear' | 'shift'
  shiftRef?: string
  handoverPoint?: string
  at?: string
}

export function requestReturn(source: GearFlowData, input: RequestReturnInput): OpOutcome {
  const data = cloneData(source)
  const serial = input.serial?.trim()
  if (!serial) return fail(data, '请填写要归还的器材编号。', 'MISSING_SERIAL')
  const at = nowIso(input.at)
  const asset = requireAsset(data, serial, at)
  const existing = findOpenReturn(data, serial)
  if (existing) {
    return fail(
      data,
      `${serial} 已有进行中的归还请求 ${existing.id}（${existing.status}，办理人 ${existing.handler}）。两人都在柜台时可凭原领用或已完成的转借沿原请求交回，无需为改由他人办理再开一笔归还。`,
      'RETURN_EXISTS',
      existing.id,
    )
  }
  const activeLoan = findActiveLoan(data, serial)
  const requester = input.requester?.trim() || asset.holder || activeLoan?.person || ''
  if (!requester) {
    return fail(data, `${serial} 当前没有领用 / 持有记录，不能提出归还请求。`, 'NO_CUSTODY')
  }
  const n = serialCount(data.returns, serial) + 1
  const record: ReturnRecord = {
    id: `RT-${serial}-${n}`,
    serial,
    loanId: activeLoan?.id,
    requester,
    handler: requester,
    handlerRole: '原领用人',
    source: input.source === 'shift' ? 'shift' : 'gear',
    shiftRef: input.shiftRef,
    handoverPoint: input.handoverPoint || activeLoan?.handoverPoint,
    createdAt: at,
    status: '待接件',
    batteryBars: asset.batteryBars,
    recheckRequired: false,
    events: [
      {
        at,
        type: '归还申请',
        actor: requester,
        detail:
          input.source === 'shift'
            ? `${requester} 从班次交接列表页对 ${serial} 发出归还请求；申请已登记，柜台尚未接收实物。`
            : `${requester} 在随行器材页对 ${serial} 发出归还请求；申请已登记，柜台尚未接收实物。`,
      },
    ],
  }
  data.returns.push(record)
  refreshAssetState(data, serial)
  pushEvent(data, {
    at,
    type: '归还申请',
    actor: requester,
    detail: `${requester} 登记 ${serial} 归还请求 ${record.id}（来源：${record.source === 'shift' ? '班次交接列表页' : '随行器材页'}），状态待接件；接收实物前库存不可领。`,
  })
  return ok(
    data,
    `归还申请已登记：${record.id}（${serial}，申请人 ${requester}），状态「待接件」。柜台实际接收实物前，${serial} 不会变成可领库存。`,
    { id: record.id },
  )
}

/* ------------------------------ 柜台接收实物 + 回库电量核对 ------------------------------ */

export interface ReceiveReturnInput {
  returnId: string
  counterAgent?: string
  batteryBars?: number | null
  batteryText?: string
  calibrationOk?: boolean
  at?: string
}

export function receiveReturn(source: GearFlowData, input: ReceiveReturnInput): OpOutcome {
  const data = cloneData(source)
  const record = data.returns.find((r) => r.id === input.returnId)
  if (!record) return fail(data, `没有找到归还请求 ${input.returnId}。`, 'RETURN_NOT_FOUND')
  if (record.status === '已办结') {
    return fail(data, `归还 ${record.id} 已办结（凭据 ${record.receiptNo ?? ''}），无需重复接收。`, 'RETURN_COMPLETED')
  }
  if (record.status === '已接办') {
    return fail(data, `归还 ${record.id} 已由柜台接办（${record.acceptedBy ?? '柜台'} 已接收实物），请直接办结。`, 'RETURN_ALREADY_ACCEPTED')
  }
  const at = nowIso(input.at)
  const counterAgent = input.counterAgent?.trim() || '柜台'
  const bars = input.batteryBars ?? parseBatteryText(input.batteryText) ?? record.batteryBars ?? findAsset(data, record.serial)?.batteryBars ?? 3
  const calibrationOk = input.calibrationOk ?? true
  const low = bars !== null && bars <= LOW_BATTERY_BARS
  record.status = '已接办'
  record.acceptedAt = at
  record.receivedAt = at
  record.acceptedBy = counterAgent
  record.batteryBars = bars
  record.calibrationOk = calibrationOk
  record.batteryNote = `回库核对电量：${batteryLabel(bars)}${calibrationOk ? '；校准核对通过' : '；校准核对异常'}`
  record.recheckRequired = low || !calibrationOk
  record.events.push({
    at,
    type: '柜台接收',
    actor: counterAgent,
    detail: `柜台实际收下 ${record.serial} 实物并完成回库核对：${batteryLabel(bars)}、校准${calibrationOk ? '合格' : '不合格'}。`,
  })
  const asset = findAsset(data, record.serial)
  if (asset) {
    asset.batteryBars = bars
    asset.calibrationOk = calibrationOk
    if (record.recheckRequired) asset.qualified = false
  }
  refreshAssetState(data, record.serial)
  pushEvent(data, {
    at,
    type: '柜台接办',
    actor: counterAgent,
    detail: `柜台接办归还 ${record.id}，实际收下 ${record.serial}；${low ? '电量只剩一格，归还仍可办结，但再次领用前必须重新核对合格。' : '电量核对正常，可沿原请求办结。'}`,
  })
  return ok(
    data,
    low
      ? `柜台已实际收下 ${record.serial} 并核对电量：只剩 ${bars} 格。本次归还可以继续办结；但下一班不能直接再次领用，须重新核对合格后才可开领用凭据。`
      : `柜台已实际收下 ${record.serial} 并核对电量（${bars} 格，校准${calibrationOk ? '合格' : '异常'}）。办理人可沿原请求 ${record.id} 办结这次归还。`,
    { id: record.id, code: low ? 'LOW_BATTERY' : 'RECEIVED' },
  )
}

/* ------------------------------ 办结归还（唯一归还凭据） ------------------------------ */

export interface CompleteReturnInput {
  returnId: string
  actor?: string
  at?: string
}

export function completeReturn(source: GearFlowData, input: CompleteReturnInput): OpOutcome {
  const data = cloneData(source)
  const record = data.returns.find((r) => r.id === input.returnId)
  if (!record) return fail(data, `没有找到归还请求 ${input.returnId}。`, 'RETURN_NOT_FOUND')
  if (record.status === '已办结') {
    return {
      ok: false,
      code: 'RETURN_ALREADY_COMPLETED',
      conflict: true,
      id: record.id,
      data,
      message: `归还 ${record.id} 已办结：归还凭据 ${record.receiptNo ?? ''} 已开给 ${record.completedBy ?? record.handler}。一笔归还只有一张凭据，不能由两人重复取得。`,
    }
  }
  if (record.status === '待接件') {
    return fail(
      data,
      `归还请求 ${record.id} 尚待柜台接件：柜台接收实物前不能办结；且申请阶段 T8 不会在库存变成可领。`,
      'RETURN_NOT_RECEIVED',
    )
  }

  const at = nowIso(input.at)
  const actor = input.actor?.trim() || record.handler
  const effectiveTransfer = findEffectiveTransfer(data, record.serial)

  // 归属校验：原申请人 / 已接手的办理人；若存在已生效转借，转借接收人也可沿原请求办结
  // （兼容「确认转借即生效、随后直接交回」与显式「乙接手」两种操作顺序）。
  const eligibleActors = new Set<string>([record.requester, record.handler].filter(Boolean))
  if (effectiveTransfer) eligibleActors.add(effectiveTransfer.toPerson)
  if (!eligibleActors.has(actor)) {
    return fail(
      data,
      `办理人「${actor}」与归还 ${record.id} 的归属不符：原领用 / 申请人为 ${record.requester}，当前办理归属为 ${record.handler}（${record.handlerRole}）；关联转借 ${effectiveTransfer ? `${effectiveTransfer.id} 状态「${effectiveTransfer.status}」（${effectiveTransfer.fromPerson}→${effectiveTransfer.toPerson}）` : '无已生效转借'}。请凭原领用或已完成的转借由有权限的人沿原请求办结，不能另开归还。`,
      'NOT_RETURN_OWNER',
    )
  }

  // 乙依据已生效转借直接办结时，补记接手事实，保证链路可追溯。
  if (record.handler !== actor && effectiveTransfer?.toPerson === actor) {
    record.handler = actor
    record.handlerRole = '转借接收人'
    record.transferId = effectiveTransfer.id
    record.takeoverAt = at
    record.events.push({
      at,
      type: '乙接手归还',
      actor,
      detail: `${actor} 凭已生效转借 ${effectiveTransfer.id} 在柜台接手原归还请求 ${record.id} 并办理办结。`,
    })
  }

  const n = serialCount(data.returns, record.serial)
  const receiptNo = `RCP-${record.serial}-${n}`
  record.status = '已办结'
  record.completedAt = at
  record.completedBy = actor
  record.receiptNo = receiptNo
  record.events.push({
    at,
    type: '归还办结',
    actor,
    detail: `${actor} 沿原归还请求 ${record.id} 完成 T8 归还，开具唯一归还凭据 ${receiptNo}；回库电量 ${record.batteryBars ?? '未记录'} 格。`,
  })

  // 关闭对应原领用记录（甲的原领用或乙接手后的链路都收敛到同一笔归还）。
  const loan = data.loans.find((l) => l.id === record.loanId) ?? findActiveLoan(data, record.serial)
  if (loan) {
    loan.status = '已归还'
    loan.closedAt = at
    loan.returnId = record.id
    loan.receiptNo = loan.receiptNo
  }

  const asset = findAsset(data, record.serial)
  if (asset) {
    asset.holder = null
    asset.batteryBars = record.batteryBars ?? asset.batteryBars
    if (record.recheckRequired) asset.qualified = false
    else asset.qualified = asset.calibrationOk !== false
  }
  refreshAssetState(data, record.serial)

  const low = record.recheckRequired || (record.batteryBars !== null && record.batteryBars !== undefined && record.batteryBars <= LOW_BATTERY_BARS)
  pushEvent(data, {
    at,
    type: '归还办结',
    actor,
    detail: `T8 归还办结，完成人 ${actor}，归还凭据 ${receiptNo}；${low ? '电量只剩一格，待重新核对合格后才可再次领用。' : '回库核对合格，可安排下一班领用。'}`,
  })

  return ok(
    data,
    low
      ? `T8 已由 ${actor} 沿原请求 ${record.id} 完成归还，归还凭据 ${receiptNo} 已开具（唯一凭据）。电量只剩一格，归还成功但下一班不能直接领用；重新核对合格后才可给另一班开领用凭据。`
      : `T8 已由 ${actor} 沿原请求 ${record.id} 完成归还，归还凭据 ${receiptNo} 已开具（唯一凭据），回库核对合格，可安排下一班领用。`,
    { id: record.id, code: 'RETURN_COMPLETED', conflict: false },
  )
}

/* ------------------------------ 重新核对（电量 / 校准） ------------------------------ */

export interface RecheckInput {
  serial: string
  checker?: string
  batteryBars: number
  calibrationOk?: boolean
  result: RecheckResult
  note?: string
  returnId?: string
  at?: string
}

export function recheckGear(source: GearFlowData, input: RecheckInput): OpOutcome {
  const data = cloneData(source)
  const serial = input.serial?.trim()
  if (!serial) return fail(data, '请填写要重新核对的器材编号。', 'MISSING_SERIAL')
  const result = input.result === '不合格' ? '不合格' : '合格'
  const bars = Number(input.batteryBars)
  if (!Number.isFinite(bars) || bars < 1 || bars > 5) {
    return fail(data, '请选择核对后的电量格数（1-5 格）。', 'BAD_BATTERY')
  }
  const at = nowIso(input.at)
  const asset = requireAsset(data, serial, at)
  const n = serialCount(data.rechecks, serial) + 1
  const record: RecheckRecord = {
    id: `RC-${serial}-${n}`,
    serial,
    returnId: input.returnId || data.returns.filter((r) => r.serial === serial).slice(-1)[0]?.id,
    checker: input.checker?.trim() || '柜台核对员',
    checkedAt: at,
    batteryBars: bars,
    calibrationOk: input.calibrationOk ?? true,
    result,
    note: input.note?.trim(),
  }
  data.rechecks.push(record)
  asset.batteryBars = bars
  asset.calibrationOk = record.calibrationOk
  asset.qualified = result === '合格' && record.calibrationOk
  if (result === '合格') {
    const openReturn = findOpenReturn(data, serial)
    if (!openReturn && !findActiveLoan(data, serial)) {
      asset.stockState = 'in-stock'
      asset.stateText = '重新核对合格 · 在库可领'
    }
  }
  refreshAssetState(data, serial)
  // refreshAssetState 可能依据 qualified 覆盖文案，合格且无在途时再固定一次文案。
  if (result === '合格' && !findOpenReturn(data, serial) && !findActiveLoan(data, serial)) {
    asset.stockState = 'in-stock'
    asset.stateText = '重新核对合格 · 在库可领（可给下一班开领用凭据）'
  }
  pushEvent(data, {
    at,
    type: '重新核对',
    actor: record.checker,
    detail: `${record.checker} 对 ${serial} 重新核对：电量 ${batteryLabel(bars)}、校准${record.calibrationOk ? '合格' : '不合格'}，结论「${result}」。`,
  })
  return ok(
    data,
    result === '合格'
      ? `${serial} 重新核对合格（电量 ${bars} 格），现已可给另一班开具领用凭据。`
      : `${serial} 重新核对结论为不合格，仍不能再次领用；请继续处理电量 / 校准后再核对。`,
    { id: record.id, code: result === '合格' ? 'RECHECK_PASSED' : 'RECHECK_FAILED' },
  )
}

/* ------------------------------ 班次交接确认（不联动关闭器材归还） ------------------------------ */

export interface ConfirmHandoverInput {
  handoverId: string
  confirmer?: string
  at?: string
}

export function confirmHandover(source: GearFlowData, input: ConfirmHandoverInput): OpOutcome {
  const data = cloneData(source)
  const handover = data.handovers.find((h) => h.id === input.handoverId)
  if (!handover) return fail(data, `没有找到班次交接 ${input.handoverId}。`, 'HANDOVER_NOT_FOUND')
  if (handover.status === '已确认') {
    return ok(data, `班次交接 ${handover.id} 已确认，接替班次已开始；关联器材状态不受影响。`, { id: handover.id })
  }
  const at = nowIso(input.at)
  handover.status = '已确认'
  handover.confirmedAt = at
  handover.confirmer = input.confirmer?.trim() || handover.toPerson
  const outstanding = handover.serials.filter((s) => deriveStock(data, s).state !== 'in-stock')
  pushEvent(data, {
    at,
    type: '班次交接确认',
    actor: handover.confirmer,
    detail: `班次交接 ${handover.id} 确认：${handover.fromPerson} → ${handover.toPerson}，接替班次已开始。关联器材 ${handover.serials.join('、')} 中仍在外 / 未闭环：${outstanding.join('、') || '无'}；器材归还请求继续有效，不会因班次接替而丢失或自动办结。`,
  })
  return ok(
    data,
    `班次交接 ${handover.id} 已确认，接替班次已开始。T8 等仍在外器材的归还请求原样保留，可继续在随行器材页沿原请求办理。`,
    { id: handover.id, code: 'HANDOVER_CONFIRMED' },
  )
}

export interface CreateHandoverInput {
  fromPerson: string
  toPerson: string
  handoverPoint: string
  team?: string
  serials?: string[]
  shiftNo?: string
  at?: string
}

export function createHandover(source: GearFlowData, input: CreateHandoverInput): OpOutcome {
  const data = cloneData(source)
  const from = input.fromPerson?.trim()
  const to = input.toPerson?.trim()
  const point = input.handoverPoint?.trim()
  if (!from || !to || !point) return fail(data, '班次交接需要出发人员、接替人员和交接地点。', 'MISSING_HANDOVER_FIELDS')
  const at = nowIso(input.at)
  const id = `SH-${String(data.handovers.length + 1).padStart(3, '0')}`
  const handover: ShiftHandover = {
    id,
    shiftNo: input.shiftNo,
    fromPerson: from,
    toPerson: to,
    handoverPoint: point,
    team: input.team,
    serials: (input.serials ?? []).map((s) => s.trim()).filter(Boolean),
    status: '待交接',
    createdAt: at,
  }
  data.handovers.push(handover)
  return ok(data, `班次交接 ${id} 已登记：${from} → ${to}，交接点「${point}」。`, { id })
}

/* ------------------------------ 查询 / 追溯 ------------------------------ */

export interface TraceNode {
  at: string
  kind: string
  label: string
  detail: string
  refId?: string
  actor?: string
  tone?: 'ok' | 'warn' | 'muted' | 'danger'
}

export interface TraceResult {
  serial: string
  asset?: GearAsset
  loans: LoanRecord[]
  transfers: TransferRecord[]
  returns: ReturnRecord[]
  rechecks: RecheckRecord[]
  handovers: ShiftHandover[]
  timeline: TraceNode[]
  ownership: OwnershipInfo
}

export interface OwnershipInfo {
  serial: string
  /** 最近一笔归还（含进行中 / 已办结）。 */
  lastReturn?: ReturnRecord
  openReturn?: ReturnRecord
  completedBy?: string
  receiptNo?: string
  handler: string | null
  handlerRole?: string
  effectiveTransfer?: TransferRecord
  /** 尚未办完、需要继续核对的转借（申请中或未生效）。 */
  unfinishedTransfer?: TransferRecord
  continueCheck?: { transferId: string; text: string; route: string; anchor: string }
  headline: string
}

export function ownershipOf(data: GearFlowData, serial: string): OwnershipInfo {
  const key = serial.trim()
  const returns = data.returns.filter((r) => r.serial === key).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  const lastReturn = returns[0]
  const openReturn = findOpenReturn(data, key)
  const effectiveTransfer = findEffectiveTransfer(data, key)
  const unfinishedTransfer = data.transfers
    .filter((t) => t.serial === key && (t.status === '申请中' || t.status === '未生效'))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0]

  let headline = `${key} 暂无归还记录`
  if (lastReturn) {
    if (lastReturn.status === '已办结') {
      headline = `T8 的最后归还由 ${lastReturn.completedBy ?? lastReturn.handler} 沿原请求 ${lastReturn.id} 办结，归还凭据 ${lastReturn.receiptNo}。`
    } else if (lastReturn.status === '已接办') {
      headline = `T8 的归还请求 ${lastReturn.id} 已由柜台接办，当前办理人 ${lastReturn.handler}（${lastReturn.handlerRole}），待办结并开具凭据。`
    } else {
      headline = `T8 的归还请求 ${lastReturn.id} 已登记、尚待柜台接件，当前归属 ${lastReturn.handler}（${lastReturn.handlerRole}）；柜台接收实物前库存不可领。`
    }
  }

  let continueCheck: OwnershipInfo['continueCheck']
  if (unfinishedTransfer) {
    const statusText = unfinishedTransfer.status
    const reason = unfinishedTransfer.ineffectiveReason ? `；${unfinishedTransfer.ineffectiveReason}` : ''
    continueCheck = {
      transferId: unfinishedTransfer.id,
      route: `/gear?serial=${encodeURIComponent(key)}`,
      anchor: `transfer-${unfinishedTransfer.id}`,
      text: `尚未办完的转借 ${unfinishedTransfer.id}（${unfinishedTransfer.fromPerson} → ${unfinishedTransfer.toPerson}，交接点「${unfinishedTransfer.handoverPoint}」，状态「${statusText}」${reason}）请到随行器材页 T8 的「转借记录」处继续核对。`,
    }
  }

  return {
    serial: key,
    lastReturn,
    openReturn,
    completedBy: lastReturn?.completedBy,
    receiptNo: lastReturn?.receiptNo,
    handler: lastReturn?.handler ?? findAsset(data, key)?.holder ?? null,
    handlerRole: lastReturn?.handlerRole,
    effectiveTransfer,
    unfinishedTransfer,
    continueCheck,
    headline,
  }
}

export function traceSerial(data: GearFlowData, serial: string): TraceResult {
  const key = serial.trim()
  const asset = findAsset(data, key)
  const loans = data.loans.filter((l) => l.serial === key).sort((a, b) => (a.issuedAt < b.issuedAt ? -1 : 1))
  const transfers = data.transfers.filter((t) => t.serial === key).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
  const returns = data.returns.filter((r) => r.serial === key).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
  const rechecks = data.rechecks.filter((r) => r.serial === key).sort((a, b) => (a.checkedAt < b.checkedAt ? -1 : 1))
  const handovers = data.handovers.filter((h) => h.serials.includes(key))

  const timeline: TraceNode[] = []
  for (const h of handovers) {
    timeline.push({
      at: h.createdAt,
      kind: '班次交接',
      label: `班次交接 ${h.id}：${h.fromPerson} → ${h.toPerson}`,
      detail: `交接点「${h.handoverPoint}」${h.team ? `，班组 ${h.team}` : ''}，状态「${h.status}」${h.confirmedAt ? `，确认于 ${formatDateTime(h.confirmedAt)}` : ''}。`,
      refId: h.id,
      actor: h.fromPerson,
      tone: h.status === '已确认' ? 'ok' : 'muted',
    })
  }
  for (const loan of loans) {
    timeline.push({
      at: loan.issuedAt,
      kind: '原领用',
      label: `${loan.person} 领用 ${key}（凭据 ${loan.receiptNo}）`,
      detail: `原领用记录 ${loan.id}${loan.team ? `，班组 ${loan.team}` : ''}${loan.handoverPoint ? `，交接点「${loan.handoverPoint}」` : ''}；状态「${loan.status}」${loan.closedAt ? `，${formatDateTime(loan.closedAt)} 随归还关闭` : ''}。`,
      refId: loan.id,
      actor: loan.person,
      tone: loan.status === '已归还' ? 'ok' : 'warn',
    })
  }
  for (const t of transfers) {
    timeline.push({
      at: t.createdAt,
      kind: '转借申请',
      label: `转借申请 ${t.id}：${t.fromPerson} → ${t.toPerson}`,
      detail: `准备在「${t.handoverPoint}」交接；申请已发出，等待确认。`,
      refId: t.id,
      actor: t.fromPerson,
      tone: 'muted',
    })
    if (t.confirmedAt) {
      timeline.push({
        at: t.confirmedAt,
        kind: t.status === '已生效' ? '转借生效' : '转借未生效',
        label: `确认转借 ${t.id}：${t.status}`,
        detail: t.ineffectiveReason ?? `转借已实际生效，${t.toPerson} 成为 T8 实际责任人${t.returnId ? `，联动归还 ${t.returnId}` : ''}。`,
        refId: t.id,
        actor: t.actor ?? t.toPerson,
        tone: t.status === '已生效' ? 'ok' : 'danger',
      })
    }
  }
  for (const r of returns) {
    timeline.push({
      at: r.createdAt,
      kind: '归还申请',
      label: `归还请求 ${r.id} 已登记（${r.source === 'shift' ? '发自班次交接列表页' : '发自随行器材页'}）`,
      detail: `申请人 ${r.requester}；状态「待接件」——柜台接收实物前库存不可领。${r.shiftRef ? `关联班次交接 ${r.shiftRef}。` : ''}`,
      refId: r.id,
      actor: r.requester,
      tone: 'warn',
    })
    for (const ev of r.events) {
      if (ev.type === '乙接手归还' && ev.at !== r.createdAt) {
        timeline.push({ at: ev.at, kind: '归还接手', label: `${ev.actor} 接手原归还 ${r.id}`, detail: ev.detail, refId: r.id, actor: ev.actor, tone: 'ok' })
      }
    }
    if (r.receivedAt) {
      timeline.push({
        at: r.receivedAt,
        kind: '柜台接收',
        label: `柜台实际收下 ${key}（${r.id}）`,
        detail: `${r.acceptedBy ?? '柜台'} 接办；回库电量 ${batteryLabel(r.batteryBars)}${r.recheckRequired ? '，需重新核对' : '，核对正常'}。`,
        refId: r.id,
        actor: r.acceptedBy,
        tone: r.recheckRequired ? 'warn' : 'muted',
      })
    }
    if (r.completedAt) {
      timeline.push({
        at: r.completedAt,
        kind: '最后归还结果',
        label: `归还办结：${r.completedBy} 完成，凭据 ${r.receiptNo}`,
        detail: `沿原请求 ${r.id} 完成；一笔归还仅开具一张凭据。${r.batteryBars !== null && r.batteryBars !== undefined && r.batteryBars <= LOW_BATTERY_BARS ? ' 回库时仅剩一格，已转重新核对流程。' : ''}`,
        refId: r.receiptNo ?? r.id,
        actor: r.completedBy,
        tone: 'ok',
      })
    }
  }
  for (const rc of rechecks) {
    timeline.push({
      at: rc.checkedAt,
      kind: '重新核对',
      label: `重新核对 ${rc.id}：${rc.result}（${batteryLabel(rc.batteryBars)}）`,
      detail: `${rc.checker} 核对；校准${rc.calibrationOk ? '合格' : '不合格'}。${rc.result === '合格' ? '之后可给另一班开领用凭据。' : '仍不可领用。'}`,
      refId: rc.id,
      actor: rc.checker,
      tone: rc.result === '合格' ? 'ok' : 'danger',
    })
  }

  timeline.sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0))

  return {
    serial: key,
    asset,
    loans,
    transfers,
    returns,
    rechecks,
    handovers,
    timeline,
    ownership: ownershipOf(data, key),
  }
}

/** 班次交接页使用：所有尚未回到「在库可领」的关联器材。 */
export function outstandingSerials(data: GearFlowData, handover?: ShiftHandover): string[] {
  const serials = handover ? handover.serials : Array.from(new Set(data.handovers.flatMap((h) => h.serials)))
  return serials.filter((s) => deriveStock(data, s).state !== 'in-stock')
}

export { cloneData }
