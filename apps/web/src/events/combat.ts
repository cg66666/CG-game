// 模块入口（战斗）：转调现有的战斗流程，用引擎侧事件里定好的战斗安排（plan）开战；战斗结算后这次游历就结束。
// 只有这里的战斗得胜后可能出现「败敌赎命」（见 trade/ransomFlow.ts）。
import { startBattle, type StartBattleOptions } from '../combat/flow'
import { useGameStore } from '../game/store'
import { runRansom } from '../trade/ransomFlow'
import type { EventRunner } from './types'

export const run: EventRunner = async (ctx) => {
  if (ctx.event.type !== 'combat') return
  let info: Parameters<NonNullable<StartBattleOptions['onSettled']>>[0] | undefined
  const outcome = await startBattle({
    plan: ctx.event.plan,
    onSettled: (i) => {
      info = i
    },
  })
  if (outcome === 'win' && info && useGameStore.getState().game.status !== 'dead') await runRansom(info)
}
