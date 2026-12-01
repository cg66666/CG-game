import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import {
  breakthrough as engineBreakthrough,
  gainExternalExperience,
  meditateYears,
  newGame as engineNewGame,
  type ActionResult,
  type GameEvent,
  type GameState,
} from '@cg-game/engine'
import type { NarrativeEntry } from '../shell/types'

export const SAVE_KEY = 'cg-game:save'
export const SAVE_VERSION = 1
/** 叙事条目最多保留多少条，避免存档无限变大 */
const MAX_ENTRIES = 500

let seq = 0
const nextId = () => `e${Date.now().toString(36)}-${++seq}`

function entry(kind: NarrativeEntry['kind'], text: string): NarrativeEntry {
  return { id: nextId(), kind, text }
}

/** 种子：时间戳 + 随机数（只在开新游戏时用一次，之后一切随机都走种子） */
function makeSeed(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const START_TEXT = '修行之路开始：炼体一境，十六岁'

function freshState(): { game: GameState; entries: NarrativeEntry[] } {
  return { game: engineNewGame(makeSeed()), entries: [entry('system', START_TEXT)] }
}

/** localStorage 不可用（隐私模式、被禁用）时退化为不存档，不报错 */
const safeStorage: StateStorage = {
  getItem: (name) => {
    try {
      return localStorage.getItem(name)
    } catch {
      return null
    }
  },
  setItem: (name, value) => {
    try {
      localStorage.setItem(name, value)
    } catch {
      /* 忽略：存不进去也能继续玩 */
    }
  },
  removeItem: (name) => {
    try {
      localStorage.removeItem(name)
    } catch {
      /* 忽略 */
    }
  },
}

interface GameStore {
  game: GameState
  entries: NarrativeEntry[]
  /** 打坐若干年 */
  meditate: (years: number) => void
  /** 尝试突破 */
  breakthrough: () => void
  /** 外部经验（调试按钮用，以后战斗、奇遇接入） */
  gainExp: (amount: number) => void
  /** 玩家输入或点选的行动（推演尚未接入，只追加条目） */
  sendAction: (text: string) => void
  /** 开新游戏并清空叙事 */
  newGame: () => void
}

const toEntries = (events: GameEvent[]): NarrativeEntry[] => events.map((e) => entry(e.kind === 'narration' ? 'narration' : 'system', e.text))

export const useGameStore = create<GameStore>()(
  persist(
    (set, get) => {
      /** 执行一个引擎动作：成功则写回状态并追加事件，抛错则只追加一条提示 */
      const run = (action: (game: GameState) => ActionResult) => {
        const { game, entries } = get()
        if (game.status === 'dead') return
        try {
          const r = action(game)
          set({ game: r.game, entries: [...entries, ...toEntries(r.events)].slice(-MAX_ENTRIES) })
        } catch (err) {
          set({ entries: [...entries, entry('system', err instanceof Error ? err.message : String(err))].slice(-MAX_ENTRIES) })
        }
      }

      return {
        ...freshState(),
        meditate: (years) => run((g) => meditateYears(g, years)),
        breakthrough: () => run((g) => engineBreakthrough(g)),
        gainExp: (amount) => run((g) => gainExternalExperience(g, amount, '历练')),
        sendAction: (text) =>
          set((s) => ({
            entries: [...s.entries, entry('action', text), entry('system', '（推演尚未接入）')].slice(-MAX_ENTRIES),
          })),
        newGame: () => set(freshState()),
      }
    },
    {
      name: SAVE_KEY,
      version: SAVE_VERSION,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({ game: s.game, entries: s.entries }),
      // 存档结构不对（版本不同、被改坏）就丢弃，用初始的新游戏
      merge: (persisted, current) => {
        const p = persisted as Partial<Pick<GameStore, 'game' | 'entries'>> | undefined
        if (p?.game?.version === 1 && Array.isArray(p.entries)) return { ...current, game: p.game, entries: p.entries }
        return current
      },
    },
  ),
)
