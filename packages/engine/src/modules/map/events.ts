// 游历事件：每次移动后按概率发生事件。目前只有战斗事件，交易、交友、奇遇等模块做好后再接入（见 TRAVEL_EVENTS.typeWeights）。
import { combatPower, playerAttributes, type GameState } from '../../game'
import { nextRandom } from '../../random'
import { planBattle, type BattlePlan } from '../combat'
import { TRAVEL_EVENTS } from './data'
import { currentLocation, terrainTextOf } from './index'

/** 一档推测：level 是档位下标，label 是档位名（如「高」「丰厚」），hint 是配的一句描述 */
export interface EstimateLevel {
  level: number
  label: string
  hint: string
}

/** 风险与收益的推测（有 estimateErrorChance 的概率各自偏差一档，所以只是推测） */
export interface TravelEstimate {
  risk: EstimateLevel
  reward: EstimateLevel
}

export interface CombatTravelEvent {
  type: 'combat'
  /** 不可避免的事件（避无可避）直接开打 */
  avoidable: boolean
  /** 战斗安排；地形取目的地格子；选择参加后原样交给战斗流程 */
  plan: BattlePlan
  estimate: TravelEstimate
}

/** 游历事件；TODO：交易（trade）、交友（social）、奇遇（encounter）接入后在这里加类型 */
export type TravelEvent = CombatTravelEvent

/** 真实的风险档（0 低 / 1 中 / 2 高 / 3 极高）：按双方战力比分档，再按偏移定下限 */
export function riskLevelOf(game: GameState, plan: BattlePlan): number {
  const ratio = combatPower(playerAttributes(game).total) / plan.enemyPower
  const levels = TRAVEL_EVENTS.riskLevels
  let level = levels.findIndex((l) => ratio >= l.minRatio)
  if (level < 0) level = levels.length - 1
  for (const f of TRAVEL_EVENTS.riskFloorByOffset) if (plan.offset >= f.offset) level = Math.max(level, f.level)
  return level
}

/** 真实的收益档（0 寻常 / 1 可观 / 2 丰厚）：按偏移定基础档，有战利品再升一档 */
export function rewardLevelOf(plan: BattlePlan): number {
  const max = TRAVEL_EVENTS.rewardLevels.length - 1
  let level = 0
  for (const r of TRAVEL_EVENTS.rewardByOffset) {
    if (plan.offset >= r.offset) {
      level = r.level
      break
    }
  }
  if (plan.hasLoot) level += TRAVEL_EVENTS.lootBump
  return Math.min(max, level)
}

/** 把档位变成给玩家看的推测；有战利品时收益描述加「隐有宝光」 */
export function estimateOf(riskLevel: number, rewardLevel: number, hasLoot: boolean): TravelEstimate {
  const r = TRAVEL_EVENTS.riskLevels[riskLevel]!
  const w = TRAVEL_EVENTS.rewardLevels[rewardLevel]!
  return {
    risk: { level: riskLevel, label: r.label, hint: r.hint },
    reward: { level: rewardLevel, label: w.label, hint: hasLoot ? `${w.hint}，${TRAVEL_EVENTS.lootHint}` : w.hint },
  }
}

/** 推测有偏差：以 estimateErrorChance 的概率偏一档（在两端时只能往里偏）。总是消耗两个随机数。 */
function maybeShift(level: number, max: number, rng: number): [number, number] {
  const [v1, r1] = nextRandom(rng)
  const [v2, r2] = nextRandom(r1)
  if (v1 >= TRAVEL_EVENTS.estimateErrorChance) return [level, r2]
  if (level <= 0) return [1, r2]
  if (level >= max) return [max - 1, r2]
  return [v2 < 0.5 ? level - 1 : level + 1, r2]
}

/** 给一场战斗做风险和收益推测（含偏差），返回新的随机数状态 */
export function estimateBattle(game: GameState, plan: BattlePlan, rngState: number): { estimate: TravelEstimate; rng: number } {
  const [risk, r1] = maybeShift(riskLevelOf(game, plan), TRAVEL_EVENTS.riskLevels.length - 1, rngState)
  const [reward, r2] = maybeShift(rewardLevelOf(plan), TRAVEL_EVENTS.rewardLevels.length - 1, r1)
  return { estimate: estimateOf(risk, reward, plan.hasLoot), rng: r2 }
}

/**
 * 移动到新地点后掷游历事件：先按 eventChance 判断有没有事件，再按 typeWeights 抽类型，
 * 再按 unavoidableChance 定能不能避开。战斗事件用 planBattle 定好安排，地形取当前所在格子（刚到的目的地）。
 * 随机数状态写回返回的 game；没有事件时 event 为 null。
 */
export function rollTravelEvent(game: GameState): { game: GameState; event: TravelEvent | null } {
  if (game.status === 'dead') return { game, event: null }
  const here = currentLocation(game)
  if (!here) throw new Error('还没有地图')

  const [chanceRoll, r1] = nextRandom(game.rng)
  if (chanceRoll >= TRAVEL_EVENTS.eventChance) return { game: { ...game, rng: r1 }, event: null }

  // 按权重抽类型
  const entries = Object.entries(TRAVEL_EVENTS.typeWeights)
  const total = entries.reduce((s, [, w]) => s + w, 0)
  const [typeRoll, r2] = nextRandom(r1)
  if (total <= 0) return { game: { ...game, rng: r2 }, event: null }
  let acc = 0
  let type = entries[entries.length - 1]![0]
  for (const [name, w] of entries) {
    acc += w
    if (typeRoll * total < acc) {
      type = name
      break
    }
  }
  // TODO：trade / social / encounter 的模块做好后在这里分支；现在它们的权重是 0，不会抽到
  if (type !== 'combat') return { game: { ...game, rng: r2 }, event: null }

  const [avoidRoll, r3] = nextRandom(r2)
  const avoidable = avoidRoll >= TRAVEL_EVENTS.unavoidableChance
  const planned = planBattle({ ...game, rng: r3 }, { terrain: terrainTextOf(here.cell) })
  const { estimate, rng } = estimateBattle(planned.game, planned.plan, planned.game.rng)
  return { game: { ...planned.game, rng }, event: { type: 'combat', avoidable, plan: planned.plan, estimate } }
}
