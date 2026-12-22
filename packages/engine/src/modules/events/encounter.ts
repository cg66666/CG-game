// 奇遇事件的引擎侧入口：奇遇的内容已经在两层表（data.ts 的 EVENT_TABLE.encounter.contents）里抽好（ctx.path），这里按内容分发（用户 2026-12-08 定）：
// - 机缘（fortune）：非交互，直接结算（rollIncident），不出事件卡；没发生（运为 0 等）时返回 event: null，按无事处理；
// - 历险（adventure，下分寻宝、探险、天灾）及以后加的内容：没有专门入口的，生成只带路径和预兆的事件，前端出事件卡（现在显示占位结果）。
// 作者给某项奇遇内容加引擎侧数据时，在 ENCOUNTER_HANDLERS 里按内容 id（path[0]）加一个入口。
import type { GameState } from '../../game'
import { rollIncident } from './incident'
import type { EncounterEvent, EngineEventContext, EngineEventHandler } from '.'

/** 一项奇遇内容的引擎侧处理入口（可以改随机数状态）；返回 event: null 表示这次按无事处理 */
export type EncounterHandler = (game: GameState, ctx: EngineEventContext) => { game: GameState; event: EncounterEvent | null }

/** 奇遇事件的基础字段：路径、能否避开（已按内容表定好，不出卡的为 false）、出处、预兆 */
export function encounterEventBase(ctx: EngineEventContext): EncounterEvent {
  return { type: 'encounter', path: ctx.path, avoidable: ctx.avoidable, context: ctx.context, omen: ctx.content.omen }
}

/**
 * 有专门入口的奇遇内容，键是内容 id（path[0]）；没有的内容生成只带路径和预兆的事件。
 * 可变对象：单测里会临时加一项假内容，用完还原。
 */
export const ENCOUNTER_HANDLERS: Record<string, EncounterHandler> = {
  /** 机缘：直接结算，结果已应用到 game，记录放进 event.incident；游历时发生地从这片乡野的地点里挑 */
  fortune(game, ctx) {
    const r = rollIncident(game, ctx.cells ? { cells: ctx.cells } : {})
    if (!r.incident) return { game: r.game, event: null }
    return { game: r.game, event: { ...encounterEventBase(ctx), incident: r.incident } }
  },
}

/** 奇遇的入口：按抽到的内容（path[0]）交给它的处理入口，没有专门入口的生成基础事件 */
export const encounterHandler: EngineEventHandler = (game, ctx) => {
  const handler = ENCOUNTER_HANDLERS[ctx.path[0] ?? '']
  if (handler) return handler(game, ctx)
  return { game, event: encounterEventBase(ctx) }
}
