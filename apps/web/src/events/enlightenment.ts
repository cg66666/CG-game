// 模块入口：作者定义「悟道」模块后在这里实现。
// 现在是占位：只往叙事里追加占位结果文字就结束，不花时间、不给奖励。
import { placeholderRun } from './placeholder'
import type { EventRunner } from './types'

export const run: EventRunner = (ctx) => placeholderRun(ctx, 'enlightenment')
