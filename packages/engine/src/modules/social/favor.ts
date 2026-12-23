// 好感按修为差加成（作者 2026-12-23 定，规则见 docs/social.md「好感与修为差」）：存档里的 Person.favor 是本来的好感，
// 判断一律用这里现算的有效好感，不写回存档。
// 事件表（modules/events/data.ts）和交易（modules/trade/friend.ts）都要引用本文件，所以运行时只引用境界和 data.ts
// （引用 map / events / combat / trade 会循环依赖）。
import type { GameState } from '../../game'
import { REALMS, getRealm, stageCount, type RealmState } from '../realm'
import { SOCIAL } from './data'
import type { Person } from './types'

const orderOf = (state: RealmState): number => getRealm(state.realmId)!.order

/** mine 比 other 高几个大境界（过渡境界不算一个）；不高返回 0 */
export function majorGap(mine: RealmState, other: RealmState): number {
  const [lo, hi] = [orderOf(other), orderOf(mine)]
  return REALMS.filter((r) => r.order > lo && r.order <= hi && !r.flags.transitional).length
}

/** 这个大境界的小境界数；中间隔着的道境没有步数，按 9 步算（反正加成有上限） */
const stepsOf = (state: RealmState): number => stageCount({ ...state, daoSteps: state.daoSteps ?? 9 })

/** mine 比 other 高几个小境界：同一个小境界里只是修为更多也算 1；不高返回 0 */
function stageLead(mine: RealmState, other: RealmState): number {
  const [lo, hi] = [orderOf(other), orderOf(mine)]
  if (hi < lo) return 0
  if (hi === lo) {
    if (mine.stage !== other.stage) return Math.max(0, mine.stage - other.stage)
    return mine.cultivation > other.cultivation ? 1 : 0
  }
  const between = REALMS.filter((r) => r.order > lo && r.order < hi)
  return between.reduce((sum, r) => sum + stepsOf({ realmId: r.id, stage: 0, cultivation: 0 }), stepsOf(other) - other.stage + mine.stage)
}

/**
 * 有效好感：主角修为比对方高时，每高一个小境界加 favorPerStage（最多加 favorLeadMax）；
 * 高至少一个大境界时，结果至少是 favorMajorFloor。不比对方高就是本来的好感。
 */
export function effectiveFavor(game: Pick<GameState, 'realm'>, p: Pick<Person, 'favor' | 'realm'>): number {
  const lead = stageLead(game.realm, p.realm)
  if (lead <= 0) return p.favor
  const raised = p.favor + Math.min(SOCIAL.favorLeadMax, lead * SOCIAL.favorPerStage)
  return majorGap(game.realm, p.realm) >= 1 ? Math.max(SOCIAL.favorMajorFloor, raised) : raised
}

/** 比主角低 unreachableGap 个大境界及以上：偶遇不到了，只能寻访 */
export function outOfReach(game: Pick<GameState, 'realm'>, p: Pick<Person, 'realm'>): boolean {
  return majorGap(game.realm, p.realm) >= SOCIAL.unreachableGap
}
