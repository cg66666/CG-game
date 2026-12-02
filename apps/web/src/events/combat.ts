// 模块入口（战斗）：转调现有的战斗流程，用引擎侧事件里定好的战斗安排（plan）开战；战斗结算后这次游历就结束。
import { startBattle } from '../combat/flow'
import type { EventRunner } from './types'

export const run: EventRunner = async (ctx) => {
  if (ctx.event.type === 'combat') await startBattle({ plan: ctx.event.plan })
}
