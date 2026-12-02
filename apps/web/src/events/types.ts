import type { TravelEvent } from '@cg-game/engine'
import type { EntryKind } from '../shell/types'

/** 事件入口拿到的上下文：事件本身（引擎侧生成的），以及往叙事里追加条目的函数 */
export interface EventRunContext {
  event: TravelEvent
  appendEntry: (kind: EntryKind, text: string) => void
}

/** 一种事件的前端入口：玩家选了「前去一探」（或事件不可避免）后调用，处理完这件事，这次游历 / 赶路就结束 */
export type EventRunner = (ctx: EventRunContext) => void | Promise<void>
