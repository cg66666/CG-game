// 交际的引擎侧入口（接到 ENGINE_EVENT_HANDLERS.social）：先按存档里现有的数据决定遇到的是熟人还是生人（不推演任何人），
// 只把选中的目标推演到今年，再按顺序定内容。好感的判断一律用有效好感（favor.ts）。
// 本文件不能在运行时引用 modules/events（它反过来引用本文件），只引用类型。
import type { ActionResult, GameState } from '../../game'
import { nextRandom } from '../../random'
import type { EngineEventHandler, SocialEvent } from '../events'
import { SOCIAL } from './data'
import { effectiveFavor, outOfReach } from './favor'
import { catchUpPerson, personInReach } from './people'
import type { AcquaintanceKind, Person } from './types'

/** 熟人在事发地点附近时，这次相遇的概率 */
export function meetChance(favor: number): number {
  return Math.min(SOCIAL.meetMaxChance, SOCIAL.meetBaseChance + Math.abs(favor) * SOCIAL.meetChancePerFavor)
}

/** 好感够赠与门槛时，这次相遇是赠与的概率 */
export function giftChance(favor: number): number {
  return Math.min(SOCIAL.giftMaxChance, SOCIAL.giftBaseChance + (favor - SOCIAL.giftFavor) * SOCIAL.giftChancePerFavor)
}

/** 好感是否够得上这项内容（内容表的 available 和开发模式强制时挑人都用它） */
export function favorAllows(kind: AcquaintanceKind, favor: number): boolean {
  switch (kind) {
    case 'clash':
      return true
    case 'provoke':
    case 'ambush':
      return favor <= SOCIAL.foeFavor
    case 'discuss':
      return favor >= SOCIAL.discussFavor
    case 'gift':
      return favor >= SOCIAL.giftFavor
    case 'trade':
      return favor >= SOCIAL.tradeFavor
    case 'reunion':
      return favor > SOCIAL.foeFavor
  }
}

/** 能被遇到的熟人：活着（按存档现有的数据）、不在同行、不比主角低两个大境界 */
export const meetable = (game: GameState): Person[] =>
  game.social.people.filter((p) => !p.death && p.companionSince === undefined && !outOfReach(game, p))

/** 遇到熟人后定内容：按 交战 → 挑衅 / 偷袭 → 论道 → 赠与 → 买卖 → 叙旧 的顺序，前面的中了就不看后面的 */
export function rollAcquaintanceKind(favor: number, rng: number): [AcquaintanceKind, number] {
  let r = rng
  const hit = (chance: number): boolean => {
    const [v, next] = nextRandom(r)
    r = next
    return v < chance
  }
  const kind = ((): AcquaintanceKind => {
    if (hit(SOCIAL.clashChance)) return 'clash'
    if (favorAllows('provoke', favor)) return hit(SOCIAL.provokeChance) ? 'provoke' : 'ambush'
    if (favorAllows('discuss', favor) && hit(SOCIAL.discussChance)) return 'discuss'
    if (favorAllows('gift', favor) && hit(giftChance(favor))) return 'gift'
    if (favorAllows('trade', favor) && hit(SOCIAL.tradeChance)) return 'trade'
    return 'reunion'
  })()
  return [kind, r]
}

/** 按 |有效好感| 从大到小排（并列保持原来的先后） */
function byTie(game: GameState, people: readonly Person[]): Person[] {
  const tie = (p: Person) => Math.abs(effectiveFavor(game, p))
  return [...people].sort((a, b) => tie(b) - tie(a))
}

/**
 * 依次试候选人：只把轮到的这一个推演到今年并写回，活着就是目标；推演后已去世的换下一个
 * （不标 deathKnown，留给 hearDeaths 告知）。全都去世时 person 为 undefined。
 */
function pickTarget(game: GameState, candidates: readonly Person[]): { game: GameState; person: Person | undefined } {
  let g = game
  for (const c of candidates) {
    const [p, rng] = catchUpPerson(c, g.time.year, g.rng)
    if (p !== c) g = { ...g, rng, social: { ...g.social, people: g.social.people.map((x) => (x === c ? p : x)) } }
    if (!p.death) return { game: g, person: p }
  }
  return { game: g, person: undefined }
}

/** 事件卡上的预兆：叙旧、论道、赠与、买卖用同一种，不剧透；好感只影响语气，不显示数字 */
function omenOf(kind: AcquaintanceKind, name: string, favor: number): string {
  if (kind === 'clash') return `前方传来金铁交击之声，细看其中一人竟是${name}。`
  if (kind === 'provoke') return `${name}横在道中，抱臂冷笑，分明是冲着你来的。`
  if (kind === 'ambush') return `道旁忽起杀机，一道身影暴起扑来，竟是${name}！`
  return favor < 0
    ? `前面那道身影你认得，是${name}。旧日的过节还没了结，对方显然也看见了你。`
    : `前面那道身影有些眼熟，细看竟是${name}。`
}

/** 掷熟人：绑定地域包含当前地点、遇得到的活人各掷一次（不推演），掷中的按 |有效好感| 依次试 */
function rollAcquaintance(game: GameState): { game: GameState; person: Person | undefined } {
  let rng = game.rng
  const hits: Person[] = []
  for (const p of meetable(game)) {
    if (!personInReach(game, p)) continue
    const [v, next] = nextRandom(rng)
    rng = next
    if (v < meetChance(effectiveFavor(game, p))) hits.push(p)
  }
  return pickTarget(rng === game.rng ? game : { ...game, rng }, byTie(game, hits))
}

export const socialHandler: EngineEventHandler = (game, ctx) => {
  let g = game
  let person: Person | undefined
  // 开发模式强制到哪一层：['acquaintance'] 只定人，内容按规则掷；['acquaintance', kind] 内容也按强制的来
  const [top, sub] = ctx.forcedPath ?? []
  const forcedKind = top === 'acquaintance' ? (sub as AcquaintanceKind | undefined) : undefined
  if (top === 'acquaintance') {
    // 优先在附近的人里挑，附近没有就在全部符合条件的人里挑
    const eligible = meetable(g).filter((p) => !forcedKind || favorAllows(forcedKind, effectiveFavor(g, p)))
    const near = eligible.filter((p) => personInReach(g, p))
    ;({ game: g, person } = pickTarget(g, byTie(g, near.length > 0 ? near : eligible)))
    if (!person) return { game: g, event: null }
  } else if (top !== 'stranger') {
    ;({ game: g, person } = rollAcquaintance(g))
  }

  if (!person) {
    const event: SocialEvent = { type: 'social', path: ctx.path, avoidable: ctx.avoidable, context: ctx.context, omen: ctx.content.omen }
    return { game: g, event }
  }
  // 按推演后的境界重新算有效好感
  const favor = effectiveFavor(g, person)
  let kind = forcedKind
  if (!kind) {
    const [rolled, rng] = rollAcquaintanceKind(favor, g.rng)
    kind = rolled
    g = { ...g, rng }
  }
  const event: SocialEvent = {
    type: 'social',
    path: ['acquaintance', kind],
    // 偷袭不可避，直接开打
    avoidable: kind !== 'ambush',
    context: ctx.context,
    omen: omenOf(kind, person.name, favor),
    personId: person.id,
    ...(kind === 'provoke' ? { avoidLuckCost: SOCIAL.provokeAvoidLuck } : {}),
  }
  return { game: g, event }
}

/** 事件卡上选了「绕道而行」时调用：只有绕开仇人挑衅要扣运（最低到 0），其余什么也不发生 */
export function avoidSocialEvent(game: GameState, event: SocialEvent): ActionResult {
  if (!event.avoidLuckCost) return { game, events: [] }
  const cost = Math.min(game.luck, event.avoidLuckCost)
  return { game: { ...game, luck: game.luck - cost }, events: [{ kind: 'system', text: cost > 0 ? `你绕道避开了对方，运 −${cost}` : '你绕道避开了对方' }] }
}
