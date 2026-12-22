// 开发模式设置的 React 订阅：设置页、顶栏、面板过滤、开发面板改了设置后，各处即时刷新。
// 数据仍然只存在 localStorage（见 settings.ts）；这里只加一层「变更通知」，另一个标签页改了也会同步（storage 事件）。
import { useSyncExternalStore } from 'react'
import { DEV_STORAGE_KEY, loadDevSettings, saveDevSettings, type DevSettings } from './settings'

const listeners = new Set<() => void>()
let cache: { raw: string | null; value: DevSettings } | null = null

function readRaw(): string | null {
  try {
    return localStorage.getItem(DEV_STORAGE_KEY)
  } catch {
    return null
  }
}

/** useSyncExternalStore 要求没变化时返回同一个对象：按原始字符串缓存 */
function snapshot(): DevSettings {
  const raw = readRaw()
  if (!cache || cache.raw !== raw) cache = { raw, value: loadDevSettings() }
  return cache.value
}

function emit(): void {
  cache = null
  listeners.forEach((l) => l())
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  const onStorage = (e: StorageEvent) => {
    if (e.key === DEV_STORAGE_KEY || e.key === null) emit()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', onStorage)
  }
}

/** 改一部分设置并保存、通知各处刷新；返回是否保存成功 */
export function updateDevSettings(patch: Partial<DevSettings>): boolean {
  const ok = saveDevSettings({ ...loadDevSettings(), ...patch })
  emit()
  return ok
}

export function useDevSettings(): DevSettings {
  return useSyncExternalStore(subscribe, snapshot)
}

/** 开发模式有没有开 */
export function useDevEnabled(): boolean {
  return useDevSettings().enabled
}
