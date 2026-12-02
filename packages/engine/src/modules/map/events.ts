// 游历事件：每次移动后（或游历每年）按概率发生事件，类型由事件表（modules/events）掷出。
// 战斗事件在这里生成安排和推测；其他类型都是占位模块，触发后只带预兆文字，暂无内容。
import type { GameState } from '../../game'
import { nextRandom } from '../../random'
import { buildTravelEvent, rollEventType, type EventContext, type TravelEvent } from '../events'
import { TRAVEL_EVENTS } from './data'
import { currentLocation, terrainTextOf } from './index'

export * from './estimate'

/**
 * 移动到新地点后掷游历事件：先按 eventChance 判断有没有事件，再按事件表（modules/events）掷类型，
 * 再按 unavoidableChance 定能不能避开。战斗事件用 planBattle 定好安排，地形取当前所在格子（刚到的目的地）。
 * 随机数状态写回返回的 game；没有事件时 event 为 null。
 */
export function rollTravelEvent(game: GameState): { game: GameState; event: TravelEvent | null } {
  if (game.status === 'dead') return { game, event: null }
  const here = currentLocation(game)
  if (!here) throw new Error('还没有地图')

  const [chanceRoll, r1] = nextRandom(game.rng)
  if (chanceRoll >= TRAVEL_EVENTS.eventChance) return { game: { ...game, rng: r1 }, event: null }

  return rollEventOfKind({ ...game, rng: r1 }, terrainTextOf(here.cell), 'travel')
}

/**
 * 已经决定「有事」之后：先用 rollEventType 按事件表的概率掷出类型，再交给引擎侧的入口生成事件
 * （战斗：按事件表的可避免方式定能否避开，planBattle 定好安排并做推测；其他类型：占位事件，只带预兆文字）。
 * 随机数状态写回返回的 game。赶路（rollTravelEvent）和游历（wander）共用。
 */
export function rollEventOfKind(game: GameState, terrain: string, context: EventContext): { game: GameState; event: TravelEvent | null } {
  const [type, r1] = rollEventType(game.rng)
  const built = buildTravelEvent({ ...game, rng: r1 }, type, terrain, context)
  return { game: built.game, event: built.event }
}
