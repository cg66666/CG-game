// 事件入口汇总：每种事件类型一个前端入口（本目录下同名文件的 run），游历和赶路的流程统一按类型分发（见 map/flow.ts 的 runEvent）。
// 引擎侧的对应入口是 packages/engine/src/modules/events 的 ENGINE_EVENT_HANDLERS。
// Record<EventType, …> 保证新增类型时这里漏写会编译报错。
import type { EventType } from '@cg-game/engine'
import * as combat from './combat'
import * as social from './social'
import * as treasure from './treasure'
import * as explore from './explore'
import * as trade from './trade'
import * as quest from './quest'
import * as encounter from './encounter'
import * as sect from './sect'
import * as enlightenment from './enlightenment'
import * as calamity from './calamity'
import type { EventRunner } from './types'

export type { EventRunContext, EventRunner } from './types'

export const EVENT_RUNNERS: Record<EventType, EventRunner> = {
  combat: combat.run,
  social: social.run,
  treasure: treasure.run,
  explore: explore.run,
  trade: trade.run,
  quest: quest.run,
  encounter: encounter.run,
  sect: sect.run,
  enlightenment: enlightenment.run,
  calamity: calamity.run,
}
