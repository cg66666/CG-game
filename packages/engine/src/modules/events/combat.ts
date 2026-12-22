// 战斗事件的引擎侧入口：用 planBattle 定好战斗安排（地形取事件发生的地点），再做风险与收益推测。
// 选择参加后，界面把这里定好的 plan 原样交给战斗流程（apps/web/src/events/combat.ts → combat/flow.ts）。
import { planBattle } from '../combat'
import { estimateBattle } from '../map/estimate'
import type { EngineEventHandler } from '.'

export const combatHandler: EngineEventHandler = (game, ctx) => {
  const planned = planBattle(game, { terrain: ctx.terrain })
  const { estimate, rng } = estimateBattle(planned.game, planned.plan, planned.game.rng)
  return {
    game: { ...planned.game, rng },
    event: { type: 'combat', path: ctx.path, avoidable: ctx.avoidable, context: ctx.context, plan: planned.plan, estimate },
  }
}
