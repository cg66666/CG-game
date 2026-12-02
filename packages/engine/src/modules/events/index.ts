// 游历事件模块：事件类型表（data.ts）、掷类型、事件类型定义，以及每种事件的引擎侧入口 ENGINE_EVENT_HANDLERS。
// 除战斗外都是占位模块（入口为 null）：触发后只带预兆文字，暂无内容。作者定义某个模块后，在 ENGINE_EVENT_HANDLERS 里接入。
import type { GameState } from '../../game'
import { nextRandom } from '../../random'
import type { BattlePlan } from '../combat'
import type { TravelEstimate } from '../map/estimate'
import { TRAVEL_EVENTS } from '../map/data'
import { combatHandler } from './combat'
import { EVENT_TABLE, EVENT_TYPES, type EventType } from './data'

export * from './data'
export * from './incident'

/** 出处：赶路途中（前往）还是游历途中（wander），界面文字不同 */
export type EventContext = 'travel' | 'wander'

/** 战斗事件：带战斗安排和风险、收益推测 */
export interface CombatEvent {
  type: 'combat'
  /** 不可避免的事件（避无可避）直接开打 */
  avoidable: boolean
  context: EventContext
  /** 战斗安排；地形取事件发生的地点；选择参加后原样交给战斗流程 */
  plan: BattlePlan
  estimate: TravelEstimate
}

/** 占位事件（战斗之外的类型）：只带预兆文字，模块待作者定义 */
export interface PlaceholderEvent {
  type: Exclude<EventType, 'combat'>
  avoidable: boolean
  context: EventContext
  /** 预兆文字，事件卡上显示 */
  omen: string
}

export type TravelEvent = CombatEvent | PlaceholderEvent

/** 按事件表的概率掷出一个事件类型，返回类型和新的随机数状态（只消耗一个随机数） */
export function rollEventType(rng: number): [EventType, number] {
  const [v, next] = nextRandom(rng)
  let acc = 0
  for (const type of EVENT_TYPES) {
    acc += EVENT_TABLE[type].chance
    if (v < acc) return [type, next]
  }
  return [EVENT_TYPES[EVENT_TYPES.length - 1]!, next]
}

/** 占位结果文字，如「（交友模块尚未接入，此事暂且略过）」 */
export const placeholderResultText = (type: EventType): string => EVENT_TABLE[type].placeholder

/** 引擎侧入口的上下文：事件发生的地点（地形文字）、出处、已经定好的能否避开 */
export interface EngineEventContext {
  terrain: string
  context: EventContext
  avoidable: boolean
}

/** 引擎侧的处理入口：生成这种类型的事件（可以改随机数状态）。返回的事件交给界面走事件卡 / 执行 */
export type EngineEventHandler = (game: GameState, ctx: EngineEventContext) => { game: GameState; event: TravelEvent }

/**
 * 每种事件的引擎侧入口。除战斗外都是 null：模块待作者定义，null 时用默认的占位事件（只带预兆文字）。
 * 作者定义某个模块后，在对应的一项里接入它的处理函数（可以带上自己的事件数据，扩充 TravelEvent 即可）。
 */
export const ENGINE_EVENT_HANDLERS: Record<EventType, EngineEventHandler | null> = {
  combat: combatHandler,
  /** 模块待作者定义：在这里接入「交友」模块 */
  social: null,
  /** 模块待作者定义：在这里接入「寻宝」模块 */
  treasure: null,
  /** 模块待作者定义：在这里接入「探险」模块 */
  explore: null,
  /** 模块待作者定义：在这里接入「交易」模块 */
  trade: null,
  /** 模块待作者定义：在这里接入「委托」模块 */
  quest: null,
  /** 模块待作者定义：在这里接入「奇遇」模块 */
  encounter: null,
  /** 模块待作者定义：在这里接入「宗门」模块 */
  sect: null,
  /** 模块待作者定义：在这里接入「悟道」模块 */
  enlightenment: null,
  /** 模块待作者定义：在这里接入「天灾」模块 */
  calamity: null,
}

/**
 * 按事件表决定这个类型能不能避开：always 一定可避免，never 一定不可避免，roll 按 unavoidableChance 掷骰（才消耗一个随机数）。
 * 返回是否可避免和新的随机数状态。
 */
export function rollAvoidable(type: EventType, rng: number): [boolean, number] {
  const mode = EVENT_TABLE[type].avoidable
  if (mode === 'always') return [true, rng]
  if (mode === 'never') return [false, rng]
  const [v, next] = nextRandom(rng)
  return [v >= TRAVEL_EVENTS.unavoidableChance, next]
}

/**
 * 为掷出的类型生成事件：先按事件表定能否避开，再交给这个类型的引擎侧入口；入口是 null（模块待定）就给占位事件，只带预兆文字。
 * 随机数状态写回返回的 game。
 */
export function buildTravelEvent(game: GameState, type: EventType, terrain: string, context: EventContext): { game: GameState; event: TravelEvent } {
  const [avoidable, rng] = rollAvoidable(type, game.rng)
  const g = rng === game.rng ? game : { ...game, rng }
  const handler = ENGINE_EVENT_HANDLERS[type]
  if (handler) return handler(g, { terrain, context, avoidable })
  return { game: g, event: { type: type as Exclude<EventType, 'combat'>, avoidable, context, omen: EVENT_TABLE[type].omen } }
}
