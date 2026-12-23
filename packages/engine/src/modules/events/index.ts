// 游历事件模块：两层概率表（data.ts 的 EVENT_TABLE：模块 → 内容 → 子内容）、掷模块、掷内容、事件类型定义，以及每个模块的引擎侧入口 ENGINE_EVENT_HANDLERS。
// 遇事时先掷模块（rollEventType），再在模块的内容表里逐层抽到一项内容（rollContentPath），然后交给这个模块的引擎侧入口生成事件。
// 战斗、奇遇有引擎侧入口；其余模块入口为 null，生成只带路径和预兆的事件（交易的实际内容在前端按路径接入，交际也已实现，历险、任务、宗门是占位）。
import type { GameState } from '../../game'
import { nextRandom } from '../../random'
import type { BattlePlan } from '../combat'
import type { TravelEstimate } from '../map/estimate'
import { TRAVEL_EVENTS } from '../map/data'
import type { GeoCell } from '../map/tree'
import { socialHandler } from '../social/events'
import { catchUpCompanions } from '../social/people'
import { combatHandler } from './combat'
import {
  EVENT_TABLE,
  EVENT_TYPES,
  availableContentsOf,
  contentPathTitle,
  resolveEventContent,
  type AvoidMode,
  type EventContentDef,
  type EventType,
  type ResolvedContent,
} from './data'
import { encounterHandler } from './encounter'
import type { Incident } from './incident'

export * from './data'
export * from './incident'
export * from './act'
export { ENCOUNTER_HANDLERS, encounterEventBase, type EncounterHandler } from './encounter'

/** 出处：赶路途中（前往）还是游历途中（wander），界面文字不同 */
export type EventContext = 'travel' | 'wander'

/** 所有事件共有的字段 */
interface TravelEventBase {
  /**
   * 抽到的内容路径（第二层起的内容 id），模块是 type。例如奇遇·历险·寻宝是 type 'encounter'、path ['adventure', 'treasure']；
   * 交易的来人是 path ['merchant' | 'bandit' | 'mystic']。旧存档里的事件可能没有（当成模块下第一项处理）。
   */
  path: string[]
  /** 能不能避开：false 时直接执行（不出卡的内容如机缘也是 false） */
  avoidable: boolean
  context: EventContext
}

/** 战斗事件：带战斗安排和风险、收益推测 */
export interface CombatEvent extends TravelEventBase {
  type: 'combat'
  /** 战斗安排；地形取事件发生的地点；选择参加后原样交给战斗流程 */
  plan: BattlePlan
  estimate: TravelEstimate
}

/**
 * 奇遇事件：内容是机缘（path ['fortune']）或历险（path ['adventure', 寻宝 / 探险 / 天灾]）（用户 2026-12-08 定）。
 * 机缘不出事件卡（avoidable 为 false），引擎侧已经把结果应用到 game 里，记录放在 incident；
 * 历险出事件卡，avoidable 按内容表定（天灾不可避开），玩家选了「前去一探」才由前端处理（现在是占位）。
 */
export interface EncounterEvent extends TravelEventBase {
  type: 'encounter'
  /** 预兆文字（出卡的内容用；机缘不出卡，用不到） */
  omen: string
  /** 机缘：已经应用到 game 里的记录；实物收获还要前端起好名后调 finishItemIncident */
  incident?: Incident
}

/** 交际事件：path 是 ['stranger', 四档之一] 或 ['acquaintance', 熟人内容]（此时 personId 必有），见 modules/social/events.ts */
export interface SocialEvent extends TravelEventBase {
  type: 'social'
  /** 预兆文字，事件卡上显示 */
  omen: string
  /** 熟人在人脉里的 id */
  personId?: string
  /** 绕道要扣的运（只有仇人挑衅有），绕道时调 avoidSocialEvent */
  avoidLuckCost?: number
  /** 主角寻访来的（不是偶遇），见 modules/social/seek.ts */
  sought?: true
}

/** 其余模块的事件（任务、宗门、交易）：只带路径和预兆文字，内容由前端按路径接入（交易）或占位 */
export interface PlaceholderEvent extends TravelEventBase {
  type: Exclude<EventType, 'combat' | 'encounter' | 'social'>
  /** 预兆文字，事件卡上显示 */
  omen: string
}

export type TravelEvent = CombatEvent | EncounterEvent | SocialEvent | PlaceholderEvent

/**
 * 开发模式用的强制项（可选，默认全不强制）：
 * - alwaysEvent：每次移动（游历则每年）必定遇事，跳过「有没有事」的概率判断；
 * - forceType：遇事时模块强制为它，不按第一层的概率掷；
 * - forceContent：按模块强制内容路径（第二层起），如 { encounter: ['adventure', 'calamity'], trade: ['bandit'] }。
 *   只在掷到（或强制成）这个模块时生效；路径可以只写前几层，余下照常抽；某一层的 id 表里没有就忽略这一层的强制；
 *   强制的内容不可用（如运为 0 时的机缘）按无事处理。能不能避开仍按内容表的规则定。
 */
export interface EventOverrides {
  alwaysEvent?: boolean
  forceType?: EventType
  forceContent?: Partial<Record<EventType, readonly string[]>>
}

/**
 * 第一层：按模块的概率掷出一个模块，返回模块和新的随机数状态（只消耗一个随机数）。
 * forceType 有值时直接返回它（仍然消耗一个随机数，其余随机数序列不受影响）。
 */
export function rollEventType(rng: number, forceType?: EventType): [EventType, number] {
  const [v, next] = nextRandom(rng)
  if (forceType !== undefined) return [forceType, next]
  let acc = 0
  for (const type of EVENT_TYPES) {
    acc += EVENT_TABLE[type].chance
    if (v < acc) return [type, next]
  }
  return [EVENT_TYPES[EVENT_TYPES.length - 1]!, next]
}

/** 在一层可用的内容里按权重抽一项（v 是 [0, 1) 的随机数） */
function pickWeighted(list: readonly EventContentDef[], v: number): EventContentDef {
  const total = list.reduce((s, c) => s + c.weight, 0)
  let acc = 0
  for (const c of list) {
    acc += c.weight
    if (v * total < acc) return c
  }
  return list[list.length - 1]!
}

/**
 * 第二层起：在模块的内容表里逐层抽，直到抽到没有子表的内容，返回完整路径和新的随机数状态。
 * 每一层只在可用的内容里抽（available 为真、权重大于 0）；只有一项可用时不消耗随机数；一项都没有时返回 path: null（按无事处理）。
 * forced 是强制路径（开发模式）：某一层强制的 id 表里有就用它（不可用则 path: null），表里没有就忽略、照常抽。
 * 强制只看 available，不看权重：权重 0 的内容（如交际的熟人）平时抽不到，可以强制出来。
 */
export function rollContentPath(game: GameState, type: EventType, forced?: readonly string[]): { path: string[] | null; rng: number } {
  let rng = game.rng
  const path: string[] = []
  let list: readonly EventContentDef[] | undefined = EVENT_TABLE[type].contents
  while (list && list.length > 0) {
    const avail = availableContentsOf(list, game)
    const f = forced?.[path.length]
    let pick: EventContentDef | undefined
    const wanted: EventContentDef | undefined = f === undefined ? undefined : list.find((c) => c.id === f)
    if (wanted) {
      if (wanted.available && !wanted.available(game)) return { path: null, rng }
      pick = wanted
    } else if (avail.length === 0) {
      return { path: null, rng }
    } else if (avail.length === 1) {
      pick = avail[0]!
    } else {
      const [v, next] = nextRandom(rng)
      rng = next
      pick = pickWeighted(avail, v)
    }
    path.push(pick.id)
    list = pick.contents
  }
  return { path, rng }
}

/**
 * 占位结果文字：内容自己写了 placeholder 就用它；否则按路径写「（历险·寻宝尚未接入，此事暂且略过）」；
 * 只有一项内容的模块（或路径名称都不显示的，如交易）用模块的「（交际模块尚未接入，此事暂且略过）」。
 */
export function placeholderResultText(type: EventType, path?: readonly string[]): string {
  const r = resolveEventContent(type, path)
  if (r?.def.placeholder) return r.def.placeholder
  const sub = contentPathTitle(type, path)
  return sub ? `（${sub}尚未接入，此事暂且略过）` : EVENT_TABLE[type].placeholder
}

/** 引擎侧入口的上下文：事件发生的地点（地形文字）、出处、抽到的内容、已经定好的能否避开 */
export interface EngineEventContext {
  terrain: string
  context: EventContext
  avoidable: boolean
  /** 抽到的内容路径（第二层起） */
  path: string[]
  /** 抽到的内容（字段已按上一层继承好：card、avoidable、omen） */
  content: ResolvedContent
  /** 游历时传这片乡野的地点（机缘的发生地从里面挑）；赶路时没有，发生地就是主角当前所在的地点 */
  cells?: readonly GeoCell[]
  /** 开发模式强制命中的前缀（如只强制到熟人是 ['acquaintance']）；没有强制时不存在 */
  forcedPath?: readonly string[]
}

/** 引擎侧的处理入口：生成这个模块的事件（可以改随机数状态）。返回的事件交给界面走事件卡 / 执行；event 为 null 表示这次按无事处理 */
export type EngineEventHandler = (game: GameState, ctx: EngineEventContext) => { game: GameState; event: TravelEvent | null }

/** 只带路径和预兆的事件（没有引擎侧入口的模块、奇遇里没有专门入口的内容都用它） */
export function basicEvent(type: EventType, ctx: EngineEventContext): TravelEvent {
  return { type, path: ctx.path, avoidable: ctx.avoidable, context: ctx.context, omen: ctx.content.omen } as TravelEvent
}

/**
 * 每个模块的引擎侧入口。null 时用 basicEvent（只带路径和预兆文字），内容由前端按路径接入或显示占位。
 * 作者定义某个模块后，在对应的一项里接入它的处理函数（可以带上自己的事件数据，扩充 TravelEvent 即可）。
 */
export const ENGINE_EVENT_HANDLERS: Record<EventType, EngineEventHandler | null> = {
  combat: combatHandler,
  /** 奇遇：按内容分发，机缘直接结算（见 encounter.ts），历险等其余内容生成只带预兆的事件；用户 2026-12-08 定 */
  encounter: encounterHandler,
  /** 模块待作者定义：在这里接入「任务」模块（用户 2026-12-04 定，含原来的委托） */
  quest: null,
  /** 模块待作者定义：在这里接入「宗门」模块 */
  sect: null,
  /** 交易：来人已经在内容表里抽好（path[0]），前端按它开始交易（apps/web/src/trade/flow.ts），引擎侧不用入口 */
  trade: null,
  /** 交际：推演人脉、决定遇到熟人还是生人（modules/social/events.ts，规则见 docs/social.md） */
  social: socialHandler,
}

/**
 * 按可避免方式决定能不能避开：always 一定可避免，never 一定不可避免，roll 按 unavoidableChance 掷骰（才消耗一个随机数）。
 * 返回是否可避免和新的随机数状态。
 */
export function rollAvoidable(mode: AvoidMode, rng: number): [boolean, number] {
  if (mode === 'always') return [true, rng]
  if (mode === 'never') return [false, rng]
  const [v, next] = nextRandom(rng)
  return [v >= TRAVEL_EVENTS.unavoidableChance, next]
}

/**
 * 为掷出的模块生成事件：先在内容表里逐层抽内容（rollContentPath），再按内容定能否避开（不出卡的内容直接为 false），
 * 最后交给模块的引擎侧入口；入口是 null 就生成只带路径和预兆的事件。
 * 随机数状态写回返回的 game。内容都不可用（或机缘没发生）时 event 为 null（按无事处理）。
 * cells 是游历所在乡野的地点（机缘的发生地从里面挑）；forcedPath 是开发模式强制的内容路径。
 */
export function buildTravelEvent(
  game: GameState,
  type: EventType,
  terrain: string,
  context: EventContext,
  cells?: readonly GeoCell[],
  forcedPath?: readonly string[],
): { game: GameState; event: TravelEvent | null } {
  // 同行者先推演到今年，免得寿尽的人还在帮忙打架（没有同行者时原样返回，不消耗随机数）
  game = catchUpCompanions(game)
  const picked = rollContentPath(game, type, forcedPath)
  if (!picked.path) return { game: picked.rng === game.rng ? game : { ...game, rng: picked.rng }, event: null }
  const content = resolveEventContent(type, picked.path)!
  const [avoidable, rng] = content.card ? rollAvoidable(content.avoidable, picked.rng) : [false, picked.rng]
  const g = rng === game.rng ? game : { ...game, rng }
  let hits = 0
  while (forcedPath && hits < forcedPath.length && forcedPath[hits] === picked.path[hits]) hits++
  const ctx: EngineEventContext = {
    terrain,
    context,
    avoidable,
    path: picked.path,
    content,
    ...(cells ? { cells } : {}),
    ...(hits > 0 ? { forcedPath: forcedPath!.slice(0, hits) } : {}),
  }
  const handler = ENGINE_EVENT_HANDLERS[type]
  if (handler) return handler(g, ctx)
  return { game: g, event: basicEvent(type, ctx) }
}
