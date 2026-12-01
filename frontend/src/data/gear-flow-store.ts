import {
  FLOW_VERSION,
  initialGearFlowData,
  type GearFlowData,
} from '@/domain/gear-flow'

/**
 * 器材转借 / 归还链路的本地持久化。
 * 与通用台账的 `field-notebook:entries` 分开存放：流程记录（领用、转借、归还、核对）
 * 是独立的业务聚合，刷新或重开浏览器后仍在。
 */
const FLOW_STORAGE_KEY = 'field-notebook:gear-flow-v1'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readStorage(): GearFlowData {
  const fallback = initialGearFlowData()
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(FLOW_STORAGE_KEY)
  if (!raw) {
    window.localStorage.setItem(FLOW_STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Partial<GearFlowData>
    if (!parsed || parsed.version !== FLOW_VERSION || !Array.isArray(parsed.returns)) {
      window.localStorage.setItem(FLOW_STORAGE_KEY, JSON.stringify(fallback))
      return fallback
    }
    // 与默认结构合并，保证旧版本 / 缺字段时页面仍可渲染。
    return { ...fallback, ...parsed } as GearFlowData
  } catch {
    window.localStorage.setItem(FLOW_STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: GearFlowData | null = null

export function readGearFlow(): GearFlowData {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function writeGearFlow(data: GearFlowData): void {
  cache = clone(data)
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(FLOW_STORAGE_KEY, JSON.stringify(cache))
  }
}

export function resetGearFlow(): GearFlowData {
  const fresh = initialGearFlowData()
  writeGearFlow(fresh)
  return fresh
}

export function replaceGearFlow(data: GearFlowData): GearFlowData {
  writeGearFlow(data)
  return cache as GearFlowData
}

export function gearFlowStorageKey(): string {
  return FLOW_STORAGE_KEY
}
