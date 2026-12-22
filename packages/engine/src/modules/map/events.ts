// 游历事件：每次移动后（或游历每年）按概率发生事件，类型由事件表（modules/events）掷出。
// 两层概率：先按第一层掷模块，再在模块的内容表里逐层抽内容（modules/events/data.ts 的 EVENT_TABLE，用户 2026-12-08 定）。
// 战斗生成安排和推测；奇遇里机缘直接结算（赶路掷到也会出）、历险出事件卡；交易按抽到的来人开始；其余模块是占位，只带预兆文字。
import type { GameState } from '../../game'
import { nextRandom } from '../../random'
import { buildTravelEvent, rollEventType, type EventContext, type EventOverrides, type TravelEvent } from '../events'
import { travelEventChance } from './data'
import { currentLocation, terrainTextOf } from './index'
import type { GeoCell } from './tree'

export * from './estimate'

/**
 * 移动到新地点后掷游历事件：先按 travelEventChance()（等同于游历，99%）判断有没有事件，再按两层表（modules/events）掷模块和内容，
 * 再按内容的可避免方式定能不能避开。战斗事件用 planBattle 定好安排，地形取当前所在格子（刚到的目的地）。
 * 随机数状态写回返回的 game；没有事件时 event 为 null。
 */
export function rollTravelEvent(game: GameState, overrides?: EventOverrides): { game: GameState; event: TravelEvent | null } {
  if (game.status === 'dead') return { game, event: null }
  const here = currentLocation(game)
  if (!here) throw new Error('还没有地图')

  // alwaysEvent（开发模式）：照常消耗这个随机数，但不管结果都算有事
  const [chanceRoll, r1] = nextRandom(game.rng)
  if (!overrides?.alwaysEvent && chanceRoll >= travelEventChance()) return { game: { ...game, rng: r1 }, event: null }

  return rollEventOfKind({ ...game, rng: r1 }, terrainTextOf(here.cell), 'travel', overrides)
}

/**
 * 已经决定「有事」之后：先用 rollEventType 按第一层的概率掷出模块，再由 buildTravelEvent 在模块的内容表里逐层抽内容、
 * 按内容定能否避开、交给引擎侧的入口生成事件（内容都不可用时 event 为 null，按无事处理）。
 * 随机数状态写回返回的 game。赶路（rollTravelEvent）和游历（wander）共用。
 * overrides.forceType / forceContent（开发模式）强制模块 / 内容，「可避免」仍按内容表处理。cells 是游历所在乡野的地点（机缘的发生地从里面挑）。
 */
export function rollEventOfKind(
  game: GameState,
  terrain: string,
  context: EventContext,
  overrides?: EventOverrides,
  cells?: readonly GeoCell[],
): { game: GameState; event: TravelEvent | null } {
  const [type, r1] = rollEventType(game.rng, overrides?.forceType)
  const built = buildTravelEvent({ ...game, rng: r1 }, type, terrain, context, cells, overrides?.forceContent?.[type])
  return { game: built.game, event: built.event }
}
