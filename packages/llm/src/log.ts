import type { LlmCallLog, LlmLogStore } from './types'

/** 内存环形日志：超过 limit 条丢弃最旧的；list() 最新的在前 */
export function createLogStore(limit = 200): LlmLogStore {
  const max = Math.max(1, Math.floor(limit))
  // 内部按时间顺序（旧→新）存放
  let entries: LlmCallLog[] = []
  const listeners = new Set<() => void>()

  const notify = () => {
    for (const fn of [...listeners]) fn()
  }

  return {
    list() {
      return [...entries].reverse()
    },
    add(entry) {
      entries.push(entry)
      if (entries.length > max) entries = entries.slice(entries.length - max)
      notify()
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    clear() {
      entries = []
      notify()
    },
  }
}
