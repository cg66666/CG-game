import { useCallback, useSyncExternalStore } from 'react'
import {
  createLlmClient,
  createLogStore,
  type LlmCallLog,
  type LlmClient,
  type LlmLogStore,
  type ModelTier,
} from '@cg-game/llm'
import { loadSettings, toLlmConfig, type LlmSettings } from './settings'

export * from './settings'

/** 发请求前检查设置是否可用；不可用返回中文提示，可用返回 null。默认检查已保存的设置 */
export function checkReady(tier: ModelTier, settings: LlmSettings = loadSettings()): string | null {
  const config = toLlmConfig(settings)
  if (settings.mode === 'direct' && !config.baseURL) return '请先在设置页填写接口地址'
  if (!config.models[tier]) return `请先在设置页填写${tier === 'strong' ? '强' : '快'}模型名`
  return null
}

// ---- 日志仓库：模块级单例，懒加载 ----
let store: LlmLogStore | null = null
let storeError: string | null = null
let version = 0
const listeners = new Set<() => void>()

/** 第一次用到时才创建；创建失败（接入层未就绪）返回 null，不让页面崩 */
export function getLogStore(): LlmLogStore | null {
  if (store) return store
  try {
    const s = createLogStore()
    s.subscribe(() => {
      version++
      cachedLogs = null
      listeners.forEach((fn) => fn())
    })
    store = s
    storeError = null
  } catch (e) {
    storeError = e instanceof Error ? e.message : String(e)
  }
  return store
}

// ---- 进行中的 AI 调用：界面据此显示加载提示 ----
/** 一次进行中的 AI 调用（label 没传时为空串） */
export interface AiCall {
  id: number
  label: string
  startedAt: number
}

const NO_CALLS: readonly AiCall[] = []
let activeCalls: readonly AiCall[] = NO_CALLS
let nextCallId = 1
const activityListeners = new Set<() => void>()

function setActiveCalls(next: readonly AiCall[]) {
  activeCalls = next.length === 0 ? NO_CALLS : next
  activityListeners.forEach((fn) => fn())
}

/** 登记一次调用，成功、失败、取消都会在结束时移除 */
async function trackCall<T>(label: string | undefined, run: () => Promise<T>): Promise<T> {
  const call: AiCall = { id: nextCallId++, label: label ?? '', startedAt: Date.now() }
  setActiveCalls([...activeCalls, call])
  try {
    return await run()
  } finally {
    setActiveCalls(activeCalls.filter((c) => c.id !== call.id))
  }
}

function withActivity(client: LlmClient): LlmClient {
  return {
    generateText: (o) => trackCall(o.label, () => client.generateText(o)),
    streamText: (o) => trackCall(o.label, () => client.streamText(o)),
    generateObject: (o) => trackCall(o.label, () => client.generateObject(o)),
  }
}

function subscribeActivity(fn: () => void) {
  activityListeners.add(fn)
  return () => {
    activityListeners.delete(fn)
  }
}

/** 订阅进行中的 AI 调用列表（按开始时间排序；没有时返回同一个空数组） */
export function useAiActivity(): readonly AiCall[] {
  return useSyncExternalStore(subscribeActivity, () => activeCalls)
}

// ---- 客户端：设置改了就重新创建 ----
let cache: { key: string; store: LlmLogStore | null; client: LlmClient } | null = null

/** 按当前保存的设置获取客户端；接入层未就绪时会抛错，调用方自行处理 */
export function getLlmClient(): LlmClient {
  const config = toLlmConfig(loadSettings())
  const log = getLogStore()
  const key = JSON.stringify(config)
  if (cache && cache.key === key && cache.store === log) return cache.client
  const client = withActivity(createLlmClient(config, log ?? undefined))
  cache = { key, store: log, client }
  return client
}

// ---- 订阅日志 ----
let cachedLogs: { version: number; list: LlmCallLog[] } | null = null
const EMPTY: LlmCallLog[] = []

function subscribe(fn: () => void) {
  getLogStore()
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function getSnapshot(): LlmCallLog[] {
  if (!store) return EMPTY
  if (!cachedLogs || cachedLogs.version !== version) cachedLogs = { version, list: store.list() }
  return cachedLogs.list
}

export function useLlmLogs(): { available: boolean; error: string | null; logs: LlmCallLog[]; clear: () => void } {
  getLogStore() // 首次渲染前创建，避免先显示「尚未就绪」
  const logs = useSyncExternalStore(subscribe, getSnapshot)
  const clear = useCallback(() => store?.clear(), [])
  return { available: store !== null, error: storeError, logs, clear }
}
