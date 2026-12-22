// 模块入口（交易，第一期）：路遇行商。来人已经在引擎的交易内容表里抽好（event.path[0]：merchant / bandit / mystic，用户 2026-12-08 定），
// 这里换算成来人交给交易流程；掷货物、AI 写文字，玩家在行动区的交易面板里买卖、讨价、抢夺或绕开；
// 交易不耗时，离开后这次游历 / 赶路就结束。流程见 trade/flow.ts。
import { tradeWhoOfContent } from '@cg-game/engine'
import { runTradeEncounter } from '../trade/flow'
import type { EventRunner } from './types'

export const run: EventRunner = async (ctx) => {
  if (ctx.event.type === 'trade') await runTradeEncounter(tradeWhoOfContent(ctx.event.path?.[0]))
}
