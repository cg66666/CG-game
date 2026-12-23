// 运的增加：所有「加运」都走 gainLuck。现在的来源是修为精进（advanceLuck，在 game/index.ts 里接上）和奇遇·机缘的「转运」结果
// （events/incident.ts）。任务模块还没做：以后任务完成时调 gainLuck 给运（给多少由任务模块定）。
// 减运（机缘、绕道、逃跑）在各自模块里，不走这里。
import type { GameState } from '.'
import { getRealm, type RealmState } from '../modules/realm'
import { LUCK } from '../modules/realm/attributes'

/** 运增加 amount，结果夹在 [LUCK.min, LUCK.max]；旧状态没有运按 LUCK.neutral。gained 是实际增加的数（运已满时为 0） */
export function gainLuck(game: GameState, amount: number): { game: GameState; gained: number } {
  const before = game.luck ?? LUCK.neutral
  const after = Math.min(LUCK.max, Math.max(LUCK.min, before + amount))
  return { game: { ...game, luck: after }, gained: after - before }
}

/**
 * 修为从 before 到 after 应该加多少运：进入更高的大境界加 LUCK.realmGain（只算这一次，不叠加小境界的）；
 * 同一大境界里小境界（道境的步）升了，每升一个加 LUCK.stageGain；跌落、回档不加不减（返回 0）。
 */
export function advanceLuck(before: RealmState, after: RealmState): number {
  if (before.realmId !== after.realmId) {
    return (getRealm(after.realmId)?.order ?? 0) > (getRealm(before.realmId)?.order ?? 0) ? LUCK.realmGain : 0
  }
  return after.stage > before.stage ? LUCK.stageGain * (after.stage - before.stage) : 0
}
