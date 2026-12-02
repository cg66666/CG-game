import { placeholderResultText, type EventType } from '@cg-game/engine'
import type { EventRunContext } from './types'

/** 占位模块的入口：只往叙事里追加占位结果文字（如「（交友模块尚未接入，此事暂且略过）」），不花时间、不给奖励 */
export function placeholderRun(ctx: EventRunContext, type: EventType): void {
  ctx.appendEntry('system', placeholderResultText(type))
}
