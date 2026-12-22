// 事件入口汇总：每种事件类型一个前端入口（本目录下同名文件的 run），游历和赶路的流程统一按类型分发（见 map/flow.ts 的 runEvent）。
// 引擎侧的对应入口是 packages/engine/src/modules/events 的 ENGINE_EVENT_HANDLERS。
// 用户 2026-12-04 定：事件类型合并成 5 种后又新增任务，共 6 类；原 treasure/explore/enlightenment/calamity 的入口文件已删除（委托并入任务 quest）。
// Record<EventType, …> 保证新增类型时这里漏写会编译报错。
import type { EventType } from '@cg-game/engine'
import * as combat from './combat'
import * as social from './social'
import * as trade from './trade'
import * as encounter from './encounter'
import * as quest from './quest'
import * as sect from './sect'
import type { EventRunner } from './types'

export type { EventRunContext, EventRunner } from './types'

export const EVENT_RUNNERS: Record<EventType, EventRunner> = {
  combat: combat.run,
  social: social.run,
  trade: trade.run,
  encounter: encounter.run,
  quest: quest.run,
  sect: sect.run,
}
