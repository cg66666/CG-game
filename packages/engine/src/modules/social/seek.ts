// 寻访（作者 2026-12-23 定，规则见 docs/social.md「寻访」）：低两个大境界及以上的人偶遇不到，可以花时间专程去找。
// 寻访结束后的收尾（同行者离开、死讯）由调用方接 finishJourney。
import type { ActionResult, GameEvent, GameState } from '../../game'
import type { SocialEvent } from '../events'
import { journey } from '../map'
import { SOCIAL } from './data'
import { rollAcquaintanceKind } from './events'
import { effectiveFavor, outOfReach } from './favor'
import { catchUpCompanions, catchUpPerson, patchPerson, referenceLifespan } from './people'
import type { AcquaintanceKind, Person } from './types'

/** 人脉面板上能不能「寻访」。已死但没听说的照样返回 true，免得按钮泄露生死 */
export function canSeek(game: GameState, p: Person): boolean {
  return game.status !== 'dead' && outOfReach(game, p) && p.companionSince === undefined && !(p.death && p.deathKnown)
}

/** 寻访要花的年数：主角本境界寿元 × seekLifespanRatio，至少 1 年（未按寿元截断） */
export function seekYears(game: GameState): number {
  return Math.max(1, Math.round(referenceLifespan(game.realm.realmId) * SOCIAL.seekLifespanRatio))
}

const fmtNum = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 0 })

/** 找到他时的那句话：不剧透论道、赠与、买卖 */
function foundText(kind: AcquaintanceKind, name: string): string {
  if (kind === 'clash') return `远远便听见金铁交击之声，${name}正与人动手。`
  if (kind === 'provoke') return `${name}一见是你，当即横身拦住去路，抱臂冷笑。`
  if (kind === 'ambush') return `你才寻到踪迹，一道身影便暴起扑来，正是${name}！`
  return `几经打听，你终于寻到了${name}。`
}

/**
 * 寻访一个人：花掉时间 → 把他推演到那一年 → 按熟人相遇定内容。
 * event 为 null：他已去世、主角坐化或道境回档；否则直接执行事件（events 里已写好找到他的那句话）。
 */
export function seekPerson(game: GameState, id: string): ActionResult & { event: SocialEvent | null } {
  const found = game.social.people.find((p) => p.id === id)
  if (!found) throw new Error('人脉里没有这个人')
  if (!canSeek(game, found)) throw new Error('现在没法寻访此人')

  const years = seekYears(game)
  const events: GameEvent[] = [{ kind: 'narration', text: `你动身寻访${found.name}，沿着旧日的踪迹一路打听，前后约 ${fmtNum(years)} 年` }]
  let g = journey(game, years, events)
  if (g.status === 'dead' || g.realm.realmId !== game.realm.realmId) return { game: g, events, event: null }

  const [person, rng] = catchUpPerson(found, g.time.year, g.rng)
  g = patchPerson({ ...g, rng }, id, person)
  if (person.death) {
    events.push({ kind: 'system', text: `你几经打听，才知${person.name}早已不在人世` })
    return { game: patchPerson(g, id, { deathKnown: true }), events, event: null }
  }
  // 找到人后可能直接开打：同行者先推演到今年，免得寿尽的人还在帮忙
  g = catchUpCompanions(g)
  const [kind, next] = rollAcquaintanceKind(effectiveFavor(g, person), g.rng)
  const line = foundText(kind, person.name)
  events.push({ kind: 'narration', text: line })
  const event: SocialEvent = {
    type: 'social',
    path: ['acquaintance', kind],
    avoidable: false,
    context: 'travel',
    omen: line,
    personId: id,
    sought: true,
  }
  return { game: { ...g, rng: next }, events, event }
}
