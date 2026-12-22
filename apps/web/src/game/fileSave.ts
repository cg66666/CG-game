// 文件存档：把 localStorage 里的存档自动同步到开发 / 预览服务的 /api/save（服务端写 saves/save.json）。
// 注意：本文件不能（直接或间接）import store.ts —— 启动时要在 store 创建之前先读档，见 main.tsx。
// 接口不可用（没跑开发服务、静态部署）时一切静默跳过，游戏照常只用 localStorage。

/** 与 store.ts 的 SAVE_KEY 保持一致（这里不能 import store） */
const SAVE_KEY = 'cg-game:save'
/** 最近一次与文件对上的 savedAt（下载应用文件，或上传成功） */
const SYNCED_KEY = 'cg-game:save-synced-at'
/** 本机有尚未传到文件的改动：值是最后一次改动的时间；上传成功后清除 */
const DIRTY_KEY = 'cg-game:save-dirty-at'
/** 文件覆盖本机存档前，把本机原存档留一份在这里（防误覆盖） */
const OVERWRITTEN_KEY = 'cg-game:save-overwritten'

const API = '/api/save'
const TIMEOUT_MS = 2000
const DEBOUNCE_MS = 2000
/** keepalive 请求体上限约 64 KB，超过就用普通请求 */
const KEEPALIVE_LIMIT = 60_000

export interface FileSaveStatus {
  /** null：还没试过；true：接口可用；false：不可用（没跑服务 / 请求失败） */
  connected: boolean | null
  /** 最近一次存到文件（或与文件对上）的时间，ISO 字符串 */
  lastSavedAt: string | null
  /** 最近一次失败的原因（没失败为 null） */
  error: string | null
}

export interface FileSave {
  savedAt: string
  save: unknown
}

let status: FileSaveStatus = { connected: null, lastSavedAt: null, error: null }
const listeners = new Set<() => void>()
const setStatus = (patch: Partial<FileSaveStatus>) => {
  status = { ...status, ...patch }
  listeners.forEach((l) => l())
}
export const getFileSaveStatus = (): FileSaveStatus => status
export const subscribeFileSaveStatus = (cb: () => void): (() => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

const lsGet = (k: string): string | null => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const lsSet = (k: string, v: string): boolean => {
  try {
    localStorage.setItem(k, v)
    return true
  } catch {
    return false
  }
}
const lsDel = (k: string) => {
  try {
    localStorage.removeItem(k)
  } catch {
    /* 忽略 */
  }
}
const ms = (iso: string | null): number => {
  const t = iso ? new Date(iso).getTime() : NaN
  return Number.isNaN(t) ? 0 : t
}

async function request(init?: RequestInit): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    return await fetch(API, { ...init, signal: ctrl.signal, cache: 'no-store' })
  } finally {
    clearTimeout(timer)
  }
}

/** 读文件存档：file = 有；null = 接口可用但还没有文件；'unavailable' = 接口不可用 */
export async function fetchFileSave(): Promise<FileSave | null | 'unavailable'> {
  try {
    const res = await request()
    if (res.status === 204) return null
    if (!res.ok) return 'unavailable'
    const o = (await res.json()) as Partial<FileSave> | null // 静态部署回落成 index.html 时这里会抛错 → 视为不可用
    if (!o || typeof o.savedAt !== 'string' || typeof o.save !== 'object' || o.save === null) return 'unavailable'
    return { savedAt: o.savedAt, save: o.save }
  } catch {
    return 'unavailable'
  }
}

/** 标记本机存档有未同步的改动（直接写 localStorage 的地方，比如导入 / 从备份恢复，要调用） */
export function markLocalChanged(): void {
  lsSet(DIRTY_KEY, new Date().toISOString())
}

/** 把文件存档写进 localStorage（写之前把本机原存档留一份），并标记已同步。调用方随后 location.reload() */
export function applyFileSave(file: FileSave): boolean {
  const old = lsGet(SAVE_KEY)
  const text = JSON.stringify(file.save)
  if (old !== null && old !== text) lsSet(OVERWRITTEN_KEY, old)
  if (!lsSet(SAVE_KEY, text)) return false
  lsSet(SYNCED_KEY, file.savedAt)
  lsDel(DIRTY_KEY)
  cancelPending()
  return true
}

/**
 * 启动前同步（在 store 创建之前 await 一次）。永不抛错。
 * 规则（f = 文件的 savedAt，S = 本机最近一次与文件对上的时间，D = 本机未同步改动的时间）：
 *  - 接口不可用：什么都不做。
 *  - 文件不存在：本机有存档就标记为待上传。
 *  - 本机没有存档：用文件。
 *  - 本机有未同步改动且 D > f：以本机为准（稍后上传）。
 *  - 否则 f > S：文件更新，用文件（本机原存档留一份在 cg-game:save-overwritten）。
 *  - 否则：两边一致，不动。
 */
export async function syncFromFile(): Promise<void> {
  const file = await fetchFileSave()
  if (file === 'unavailable') return setStatus({ connected: false })
  setStatus({ connected: true, error: null })
  const local = lsGet(SAVE_KEY)
  if (!file) {
    if (local) markLocalChanged()
    return
  }
  const dirty = lsGet(DIRTY_KEY)
  const localWins = !!dirty && ms(dirty) > ms(file.savedAt)
  const useFile = !local || (!localWins && ms(file.savedAt) > ms(lsGet(SYNCED_KEY)))
  if (useFile) {
    if (applyFileSave(file)) setStatus({ lastSavedAt: file.savedAt })
  } else {
    setStatus({ lastSavedAt: lsGet(SYNCED_KEY) })
  }
}

let timer: ReturnType<typeof setTimeout> | undefined
let seq = 0 // 每次本机变化 +1，用来判断上传期间有没有新改动
let inFlight: Promise<boolean> | null = null
let again = false

function cancelPending() {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
}

/** 立即把 localStorage 里的存档传到文件。成功返回 true；失败静默（只更新状态），返回 false */
export function uploadNow(opts: { keepalive?: boolean } = {}): Promise<boolean> {
  cancelPending()
  if (inFlight) {
    again = true
    return inFlight
  }
  const run = async (): Promise<boolean> => {
    const raw = lsGet(SAVE_KEY)
    if (!raw) return false
    let save: unknown
    try {
      save = JSON.parse(raw)
    } catch {
      return false
    }
    const savedAt = new Date().toISOString()
    const body = JSON.stringify({ savedAt, save })
    const startSeq = seq
    try {
      const res = await request({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: opts.keepalive && body.length < KEEPALIVE_LIMIT,
      })
      if (!res.ok) {
        let msg = `HTTP ${res.status}`
        try {
          msg = ((await res.json()) as { error?: string }).error ?? msg
        } catch {
          /* 忽略 */
        }
        setStatus({ connected: res.status === 404 || res.status === 405 ? false : status.connected, error: msg })
        return false
      }
      lsSet(SYNCED_KEY, savedAt)
      if (seq === startSeq) lsDel(DIRTY_KEY)
      setStatus({ connected: true, lastSavedAt: savedAt, error: null })
      return true
    } catch (e) {
      setStatus({ connected: false, error: e instanceof Error ? e.message : String(e) })
      return false
    }
  }
  inFlight = run().finally(() => {
    inFlight = null
    if (again) {
      again = false
      void uploadNow(opts)
    }
  })
  return inFlight
}

interface Subscribable {
  subscribe: (listener: (state: { game: unknown; entries: unknown }, prev: { game: unknown; entries: unknown }) => void) => unknown
}

/** 在 store 创建之后调用一次：game / entries 变化 → 防抖 2 秒上传；页面隐藏 / 关闭时立即上传一次 */
export function startFileAutosave(store: Subscribable): void {
  store.subscribe((s, p) => {
    if (s.game === p.game && s.entries === p.entries) return
    seq++
    markLocalChanged()
    cancelPending()
    timer = setTimeout(() => void uploadNow(), DEBOUNCE_MS)
  })
  const flush = () => {
    if (timer !== undefined || lsGet(DIRTY_KEY)) void uploadNow({ keepalive: true })
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
  window.addEventListener('pagehide', flush)
  // 启动时有待传的（文件不存在、或本机比文件新）：稍后上传
  if (status.connected && lsGet(DIRTY_KEY)) timer = setTimeout(() => void uploadNow(), DEBOUNCE_MS)
}
