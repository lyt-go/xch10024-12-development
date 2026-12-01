import { listRows } from '@/data/local-store'
import {
  confirmHandover as engineConfirmHandover,
  confirmTransfer as engineConfirmTransfer,
  completeReturn as engineCompleteReturn,
  conflictScenarioData,
  createHandover as engineCreateHandover,
  initialGearFlowData,
  issueLoan as engineIssueLoan,
  ownershipOf,
  parseBatteryText,
  receiveReturn as engineReceiveReturn,
  registerAsset as engineRegisterAsset,
  requestReturn as engineRequestReturn,
  requestTransfer as engineRequestTransfer,
  recheckGear as engineRecheck,
  takeoverReturn as engineTakeoverReturn,
  traceSerial,
  type ConfirmHandoverInput,
  type ConfirmTransferInput,
  type CompleteReturnInput,
  type CreateHandoverInput,
  type GearFlowData,
  type IssueLoanInput,
  type OpOutcome,
  type ReceiveReturnInput,
  type RegisterAssetInput,
  type RecheckInput,
  type RequestReturnInput,
  type RequestTransferInput,
  type TakeoverReturnInput,
  type TraceResult,
} from '@/domain/gear-flow'
import { readGearFlow, replaceGearFlow, resetGearFlow } from '@/data/gear-flow-store'

/**
 * 器材转借 / 归还的统一读写入口。页面只调用这里，不直接操作 localStorage；
 * 领域规则全部在 `src/domain/gear-flow.ts`。
 */
function commit(outcome: OpOutcome): OpOutcome {
  replaceGearFlow(outcome.data)
  return outcome
}

export function getGearFlow(): GearFlowData {
  return readGearFlow()
}

/**
 * 把通用「随行器材」台账（field-notebook:entries 里的 gear 行）中的器材编号
 * 并入流程台账作为资产目录；流程中已存在的编号绝不覆盖。
 */
export function syncLegacyGearCatalog(): GearFlowData {
  const data = readGearFlow()
  let next = data
  for (const row of listRows('gear')) {
    const serial = String(row['器材编号'] ?? '').trim()
    if (!serial || next.assets.some((asset) => asset.serial === serial)) continue
    const outcome = engineRegisterAsset(next, {
      serial,
      calibratedAt: String(row['校准时刻'] ?? ''),
      batteryText: String(row['电量记录'] ?? ''),
      batteryBars: parseBatteryText(String(row['电量记录'] ?? '')) ?? undefined,
      team: String(row['负责人'] ?? '') || undefined,
    })
    next = outcome.data
  }
  replaceGearFlow(next)
  return next
}

export const gearFlowApi = {
  state(): GearFlowData {
    return syncLegacyGearCatalog()
  },
  reset(): GearFlowData {
    resetGearFlow()
    return syncLegacyGearCatalog()
  },
  /** 载入需求描述的冲突现场（甲领用 + 转借申请 + 待接件归还）。 */
  loadConflictScenario(): GearFlowData {
    replaceGearFlow(conflictScenarioData())
    return syncLegacyGearCatalog()
  },
  /** 回到基础剧情：甲已领用 T8，班次交接 SH-T8-1 已登记。 */
  loadBaseScenario(): GearFlowData {
    replaceGearFlow(initialGearFlowData())
    return syncLegacyGearCatalog()
  },
  registerAsset(input: RegisterAssetInput): OpOutcome {
    return commit(engineRegisterAsset(readGearFlow(), input))
  },
  issueLoan(input: IssueLoanInput): OpOutcome {
    return commit(engineIssueLoan(readGearFlow(), input))
  },
  requestTransfer(input: RequestTransferInput): OpOutcome {
    return commit(engineRequestTransfer(readGearFlow(), input))
  },
  confirmTransfer(input: ConfirmTransferInput): OpOutcome {
    return commit(engineConfirmTransfer(readGearFlow(), input))
  },
  takeoverReturn(input: TakeoverReturnInput): OpOutcome {
    return commit(engineTakeoverReturn(readGearFlow(), input))
  },
  requestReturn(input: RequestReturnInput): OpOutcome {
    return commit(engineRequestReturn(readGearFlow(), input))
  },
  receiveReturn(input: ReceiveReturnInput): OpOutcome {
    return commit(engineReceiveReturn(readGearFlow(), input))
  },
  completeReturn(input: CompleteReturnInput): OpOutcome {
    return commit(engineCompleteReturn(readGearFlow(), input))
  },
  recheckGear(input: RecheckInput): OpOutcome {
    return commit(engineRecheck(readGearFlow(), input))
  },
  confirmHandover(input: ConfirmHandoverInput): OpOutcome {
    return commit(engineConfirmHandover(readGearFlow(), input))
  },
  createHandover(input: CreateHandoverInput): OpOutcome {
    return commit(engineCreateHandover(readGearFlow(), input))
  },
  trace(serial: string): TraceResult {
    return traceSerial(readGearFlow(), serial)
  },
  ownership(serial: string) {
    return ownershipOf(readGearFlow(), serial)
  },
}

export type GearFlowApi = typeof gearFlowApi

/** 方便浏览器内 / 外部测试脚本直接驱动整条链路。 */
declare global {
  interface Window {
    gearFlow?: GearFlowApi
  }
}

if (typeof window !== 'undefined') {
  window.gearFlow = gearFlowApi
}
