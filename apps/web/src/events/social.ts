// 模块入口：「交际」事件——生人相遇四档与熟人的各种内容（规则见 docs/social.md）。
// 交际不耗时，结束后这次游历 / 赶路就结束。流程见 social/flow.ts。
import { runSocialMeeting } from '../social/flow'
import type { EventRunner } from './types'

export const run: EventRunner = async (ctx) => {
  if (ctx.event.type === 'social') await runSocialMeeting(ctx.event)
}
