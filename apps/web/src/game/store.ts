import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import {
  breakthrough as engineBreakthrough,
  gainExternalExperience,
  learnTechnique as engineLearnTechnique,
  meditateYears,
  setTechniqueMounted,
  newGame as engineNewGame,
  upgradeSavedGame,
  useItem as engineUseItem,
  type ActionResult,
  type ActProposal,
  type Auction,
  type DetailFailures,
  type GameEvent,
  type GameState,
  type Meeting,
  type TradeEncounter,
  type TradeSide,
  type HaggleChoice,
  type TravelEvent,
} from '@cg-game/engine'
import type { NarrativeEntry } from '../shell/types'

export const SAVE_KEY = 'cg-game:save'
export const SAVE_VERSION = 14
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

/** 战斗进行到哪一步（只在内存里，不存档；刷新页面等于这次历练作废） */
export type CombatPhase = 'preparing' | 'narrating' | 'choosing' | 'ending'

export interface CombatChoiceUi {
  prompt: string
  options: string[]
  /** 限时抉择的截止时间（毫秒时间戳）；不限时为 null */
  deadline: number | null
  /** 限时抉择的总秒数；不限时为 null */
  totalSeconds: number | null
  /** 玩家选了第几项（由界面调用 answerChoice） */
  resolve: (index: number) => void
  /** 玩家选了代码固定加的「设法脱身（逃跑）」（由界面调用 chooseEscape）；成不成功由战斗流程掷骰 */
  escape: () => void
}

export interface CombatUi {
  phase: CombatPhase
  /** 取消这场战斗 */
  abort: AbortController
  choice?: CombatChoiceUi
}

/** 地图生成进度（只在内存里）：遮罩显示「天地初开……（1/3）」 */
export interface MapProgress {
  title: string
  done: number
  total: number
}

/**
 * 详细描述的懒加载状态（只在内存里，刷新页面后从头再试）：键见引擎的 detailKey。
 * pending 正在打听的；failed 失败记录（次数、时间、原因，自动重试按它调度）；
 * announced 已经加过「你向当地人打听此地风物……」的任务；exhaustedNotified 已经提示过「打听未果」的任务。
 */
export interface MapDetailState {
  pending: string[]
  failed: DetailFailures
  announced: string[]
  exhaustedNotified: string[]
}

export const emptyMapDetail = (): MapDetailState => ({ pending: [], failed: {}, announced: [], exhaustedNotified: [] })

/** 交易面板上的一个按钮（对话框用） */
export interface TradeButton {
  label: string
  /** 主按钮（朱砂底） */
  primary?: boolean
  onClick: () => void
}

/** 交易面板当前显示什么：货单 / 讨价抉择 / 结局对话 */
export type TradeView =
  | { kind: 'shop' }
  | {
      kind: 'haggle'
      side: TradeSide
      /** 货物 id（买入）或行囊物品 id（卖出） */
      targetId: string
      itemName: string
      /** 生成中为 null */
      choice: HaggleChoice | null
      /** 界面上第 k 个选项对应的原选项下标（打乱顺序，避免上策总在第一个） */
      order: number[]
      source: 'ai' | 'offline'
    }
  | { kind: 'dialog'; title: string; lines: string[]; buttons: TradeButton[] }
  /** 拍卖开场前：consign 是挑来寄拍的行囊物品 id，不寄拍为 null */
  | { kind: 'auctionLobby'; consign: string | null }
  /** 正在拍卖（状态在 TradeUi.auction） */
  | { kind: 'auction' }

/** 正在进行的交易（只在内存里，不存档；刷新页面等于这次交易作罢，钱包和行囊的变动已经写进存档） */
export interface TradeUi {
  id: string
  /** 生成遭遇文字期间为 null；败敌赎命没有遭遇，一直为 null */
  encounter: TradeEncounter | null
  /** 拍卖会开场后才有，散场（含截杀）前一直在 */
  auction?: Auction
  view: TradeView
  /** 正在处理时的提示（如「正在生成……」），按钮置灰；空闲为 null */
  busy: string | null
  /** 文字退回离线词池的原因（AI 写成时没有） */
  offlineReason?: string
}

/** 交际面板当前等什么：等文字 / 抉择 / 撞见交战时的三个走向 / 得胜后处置对方 / 要不要邀其同行 */
export type SocialView =
  | { kind: 'wait' }
  | {
      kind: 'choice'
      /** 界面上第 k 个选项对应的原选项下标（打乱顺序，避免上策总在第一个） */
      order: number[]
    }
  | { kind: 'fight' }
  | { kind: 'fate' }
  | { kind: 'invite' }

/** 正在进行的交际（只在内存里，不存档；刷新页面等于这次相遇作罢） */
export interface SocialUi {
  id: string
  /** 生成文字期间为 null */
  meeting: Meeting | null
  view: SocialView
  /** 正在处理时的提示（如「正在生成……」），按钮置灰；空闲为 null */
  busy: string | null
  /** 文字退回离线文案的原因（AI 写成时没有） */
  offlineReason?: string
}

/** 自由行动的界面状态（见 act/flow.ts，只在内存里，不存档） */
export interface ActUi {
  /** 正在等 AI 判断 */
  busy: boolean
  /** 听出是现有功能时给玩家确认的提议；null 表示没有 */
  proposal: ActProposal | null
}

/** 交际进行中想做别的事时的提示 */
const SOCIAL_BUSY_TEXT = '正在与人交谈，暂时做不了别的事。'

interface GameStore {
  game: GameState
  entries: NarrativeEntry[]
  /** 正在进行的战斗；null 表示没有战斗 */
  combat: CombatUi | null
  /** 正在生成地图；null 表示没有（不存档） */
  mapProgress: MapProgress | null
  /** 正在处理机缘（奇遇的一种，流式写经历），不存档 */
  wanderBusy: boolean
  /** 地点 / 乡野详细描述的懒加载进度，不阻塞游戏 */
  mapDetail: MapDetailState
  /** 游历途中遇到的、等玩家选择参不参加的事件（不存档，刷新页面等于绕道而行） */
  pendingEvent: TravelEvent | null
  /** 正在进行的交易（游历「交易」事件，见 trade/flow.ts）；null 表示没有。不存档 */
  trade: TradeUi | null
  /** 正在进行的交际（游历「交际」事件，见 social/flow.ts）；null 表示没有。不存档 */
  social: SocialUi | null
  /** 正在进行的自由行动（见 act/flow.ts）；null 表示没有。不存档 */
  act: ActUi | null
  /** 打坐若干年 */
  meditate: (years: number) => void
  /** 尝试突破 */
  breakthrough: () => void
  /** 使用行囊里的消耗品 */
  consumeItem: (itemId: string) => void
  /** 参悟行囊里的功法 */
  learnTechnique: (itemId: string) => void
  /** 挂载 / 卸下功法 */
  mountTechnique: (techId: string, mounted: boolean) => void
  /** 外部经验（调试按钮用，以后战斗、奇遇接入） */
  gainExp: (amount: number) => void
  /** 开新游戏并清空叙事 */
  newGame: () => void

  // ---- 战斗流程用（见 combat/flow.ts） ----
  /** 追加一条叙事条目 */
  appendEntry: (kind: NarrativeEntry['kind'], text: string) => string
  /** 按 id 更新一条叙事条目的文字（流式叙事边生成边更新；比 updateLastEntry 稳，中途追加了别的条目也不会写错） */
  updateEntry: (id: string, text: string) => void
  /** 正在处理机缘（奇遇的一种，流式写经历）：这期间不能再游历或前往 */
  setWanderBusy: (busy: boolean) => void
  /** 更新最后一条叙事条目的文字（流式叙事边生成边更新） */
  updateLastEntry: (text: string) => void
  /** 只更新游戏状态（如战斗开始时写回随机数状态） */
  setGame: (game: GameState) => void
  /** 战斗结算：写回游戏状态并追加事件 */
  commitResult: (result: ActionResult) => void
  /** 设置战斗界面状态 */
  setCombat: (combat: CombatUi | null) => void
  /** 设置地图生成进度 */
  setMapProgress: (p: MapProgress | null) => void
  /** 更新详细描述的懒加载状态 */
  patchMapDetail: (fn: (d: MapDetailState) => MapDetailState) => void
  /** 设置待选择的游历事件 */
  setPendingEvent: (e: TravelEvent | null) => void
  /** 设置 / 清掉交易界面状态 */
  setTrade: (trade: TradeUi | null) => void
  /** 改交易界面状态（只在这场交易还是当前交易时生效） */
  patchTrade: (id: string, patch: Partial<Omit<TradeUi, 'id'>>) => void
  /** 设置 / 清掉交际界面状态 */
  setSocial: (social: SocialUi | null) => void
  /** 设置 / 清掉自由行动的界面状态 */
  setAct: (act: ActUi | null) => void
  /** 改交际界面状态（只在这场交际还是当前交际时生效） */
  patchSocial: (id: string, patch: Partial<Omit<SocialUi, 'id'>>) => void
  /** 玩家选了抉择的第几项 */
  answerChoice: (index: number) => void
  /** 玩家选了「设法脱身（逃跑）」 */
  chooseEscape: () => void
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

      /** 战斗、交际期间所有会改变游戏状态的操作都不响应；交际时额外提示一句（行囊、功法面板的按钮没置灰） */
      const blocked = (): boolean => {
        const { combat, social } = get()
        if (combat) return true
        if (!social) return false
        set((s) => ({ entries: [...s.entries, entry('system', SOCIAL_BUSY_TEXT)].slice(-MAX_ENTRIES) }))
        return true
      }

      return {
        ...freshState(),
        combat: null,
        mapProgress: null,
        mapDetail: emptyMapDetail(),
        wanderBusy: false,
        pendingEvent: null,
        trade: null,
        social: null,
        act: null,
        meditate: (years) => {
          if (!blocked()) run((g) => meditateYears(g, years))
        },
        breakthrough: () => {
          if (!blocked()) run((g) => engineBreakthrough(g))
        },
        consumeItem: (itemId) => {
          if (!blocked()) run((g) => engineUseItem(g, itemId))
        },
        learnTechnique: (itemId) => {
          if (!blocked()) run((g) => engineLearnTechnique(g, itemId))
        },
        mountTechnique: (techId, mounted) => {
          if (!blocked()) run((g) => setTechniqueMounted(g, techId, mounted))
        },
        gainExp: (amount) => {
          if (!blocked()) run((g) => gainExternalExperience(g, amount, '历练'))
        },
        newGame: () => {
          get().combat?.abort.abort()
          set({ ...freshState(), combat: null, pendingEvent: null, trade: null, social: null, act: null, mapDetail: emptyMapDetail(), wanderBusy: false })
        },
        appendEntry: (kind, text) => {
          const e = entry(kind, text)
          set((s) => ({ entries: [...s.entries, e].slice(-MAX_ENTRIES) }))
          return e.id
        },
        updateEntry: (id, text) => set((s) => ({ entries: s.entries.map((e) => (e.id === id ? { ...e, text } : e)) })),
        setWanderBusy: (wanderBusy) => set({ wanderBusy }),
        updateLastEntry: (text) =>
          set((s) => {
            const last = s.entries[s.entries.length - 1]
            return last ? { entries: [...s.entries.slice(0, -1), { ...last, text }] } : {}
          }),
        setGame: (game) => set({ game }),
        commitResult: (r) => set((s) => ({ game: r.game, entries: [...s.entries, ...toEntries(r.events)].slice(-MAX_ENTRIES) })),
        setCombat: (combat) => set({ combat }),
        setMapProgress: (mapProgress) => set({ mapProgress }),
        patchMapDetail: (fn) => set((s) => ({ mapDetail: fn(s.mapDetail) })),
        setPendingEvent: (pendingEvent) => set({ pendingEvent }),
        setTrade: (trade) => set({ trade }),
        patchTrade: (id, patch) => set((s) => (s.trade?.id === id ? { trade: { ...s.trade, ...patch } } : {})),
        setSocial: (social) => set({ social }),
        setAct: (act) => set({ act }),
        patchSocial: (id, patch) => set((s) => (s.social?.id === id ? { social: { ...s.social, ...patch } } : {})),
        answerChoice: (index) => get().combat?.choice?.resolve(index),
        chooseEscape: () => get().combat?.choice?.escape(),
      }
    },
    {
      name: SAVE_KEY,
      version: SAVE_VERSION,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({ game: s.game, entries: s.entries }),
      // 旧存档：补行囊（版本 1）、物品品级（版本 2）、物品类别与效果和 buffs（版本 3）、地图 map 补成 undefined（版本 5，进入后触发「天地初开」）、功法列表 techniques 补成空（版本 6）、旧版平铺地图丢掉重建成整棵树（版本 7）、运 luck 补成 50（版本 8）、永久属性加成 attrBonus 补 0（版本 9）、攻击 / 防御 / 身法 / 神识合并成战力：旧物品和功法的属性效果改成 attrPower，旧 attrBonus 折算成 powerBonus（版本 10）、钱包 wallet 按当前境界的平均身家补上（版本 11，交易模块）、去重缓存 recent 补成空的（版本 12）、实物和功法的小境界 stage 补 0（版本 13，消耗品不带）、人脉 social 补成空的（版本 14，交际模块）
      migrate: (persisted) => {
        const p = persisted as { game?: Parameters<typeof upgradeSavedGame>[0] } | undefined
        if (p?.game) p.game = upgradeSavedGame(p.game)
        return persisted as GameStore
      },
      // 存档结构不对（版本不同、被改坏）就丢弃，用初始的新游戏
      merge: (persisted, current) => {
        const p = persisted as Partial<Pick<GameStore, 'game' | 'entries'>> | undefined
        if (p?.game?.version === 1 && Array.isArray(p.entries)) {
          return { ...current, game: upgradeSavedGame(p.game), entries: p.entries }
        }
        return current
      },
    },
  ),
)
