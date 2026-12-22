// 开发面板各节共用的小组件与工具
import type { ReactNode } from 'react'
import type { GameState } from '@cg-game/engine'
import { useGameStore } from '../game/store'

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2 border-t border-line pt-3">
      <h3 className="m-0 font-serif-cn text-xs tracking-[0.3em] text-gold">{title}</h3>
      {hint && <p className="m-0 text-xs leading-relaxed text-ink-soft">{hint}</p>}
      {children}
    </section>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-ink-soft">
      <span>{label}</span>
      {children}
      {hint && <span className="leading-relaxed">{hint}</span>}
    </label>
  )
}

/** 读当前游戏状态（订阅） */
export const useGame = (): GameState => useGameStore((s) => s.game)

/** 读当前游戏状态（不订阅，事件处理里用，保证拿到最新的） */
export const readGame = (): GameState => useGameStore.getState().game

/** 写回游戏状态：走 store 的 setGame，persist 中间件会照常存档 */
export const writeGame = (g: GameState): void => useGameStore.getState().setGame(g)

/** 解析非负安全整数；不合法返回 null */
export function parseNonNegInt(text: string): number | null {
  const t = text.trim()
  if (!/^\d+$/.test(t)) return null
  const n = Number(t)
  return Number.isSafeInteger(n) ? n : null
}

/** 解析有限数字；空串或不合法返回 null */
export function parseNum(text: string): number | null {
  const t = text.trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** 操作结果提示：ok 金色、error 朱红 */
export function Notice({ result }: { result: { ok: boolean; text: string } | null }) {
  if (!result) return null
  return (
    <p role="status" aria-live="polite" className={`m-0 text-xs leading-relaxed break-words ${result.ok ? 'text-gold' : 'text-cinnabar'}`}>
      {result.text}
    </p>
  )
}
