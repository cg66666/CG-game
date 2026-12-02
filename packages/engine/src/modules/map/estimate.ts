// 战斗事件的风险与收益推测：按双方战力比和偏移给出档位，再有一定概率偏一档，所以只是推测。
import { combatPower, playerAttributes, type GameState } from '../../game'
import { nextRandom } from '../../random'
import type { BattlePlan } from '../combat'
import { TRAVEL_EVENTS } from './data'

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
