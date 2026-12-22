import { placeholderResultText, type EventType } from '@cg-game/engine'
import type { EventRunContext } from './types'

/**
 * 占位入口：只往叙事里追加占位结果文字，不花时间、不给奖励。文字按事件的内容路径定：
 * 只有一项内容的模块是「（交际模块尚未接入，此事暂且略过）」，多层的是「（历险·寻宝尚未接入，此事暂且略过）」。
 */
export function placeholderRun(ctx: EventRunContext, type: EventType): void {
  ctx.appendEntry('system', placeholderResultText(type, ctx.event.type === type ? ctx.event.path : undefined))
}
