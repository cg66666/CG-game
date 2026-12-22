// 交际的引擎侧入口（接到 ENGINE_EVENT_HANDLERS.social）：先把人脉里的活人推演到今年，再决定遇到的是熟人还是生人。
// 本文件不能在运行时引用 modules/events（它反过来引用本文件），只引用类型。
import type { GameState } from '../../game'
import { nextRandom } from '../../random'
import type { EngineEventHandler, SocialEvent } from '../events'
import { SOCIAL } from './data'
import { catchUpAll, personInReach } from './people'
import type { Person } from './types'

/** 熟人在事发地点附近时，这次相遇的概率 */
export function meetChance(favor: number): number {
  return Math.min(SOCIAL.meetMaxChance, SOCIAL.meetBaseChance + Math.abs(favor) * SOCIAL.meetChancePerFavor)
}

/** 一批人里 |好感| 最大的（并列取靠前的） */
function strongestTie(people: readonly Person[]): Person | undefined {
  return people.reduce<Person | undefined>((best, p) => (!best || Math.abs(p.favor) > Math.abs(best.favor) ? p : best), undefined)
}

/** 认出熟人时的预兆；好感只影响语气，不显示数字 */
function recognizeOmen(p: Person): string {
  return p.favor < 0
    ? `前面那道身影你认得，是${p.name}。旧日的过节还没了结，对方显然也看见了你。`
    : `前面那道身影有些眼熟，细看竟是${p.name}。`
}

/** 掷熟人：绑定地域包含当前地点的活人各掷一次，掷中多人取 |好感| 最大的 */
function rollAcquaintance(game: GameState): { game: GameState; person: Person | undefined } {
  let rng = game.rng
  const hits: Person[] = []
  for (const p of game.social.people) {
    if (p.death || !personInReach(game, p)) continue
    const [v, next] = nextRandom(rng)
    rng = next
    if (v < meetChance(p.favor)) hits.push(p)
  }
  return { game: rng === game.rng ? game : { ...game, rng }, person: strongestTie(hits) }
}

export const socialHandler: EngineEventHandler = (game, ctx) => {
  let g = catchUpAll(game)
  let person: Person | undefined
  if (ctx.path[0] === 'acquaintance') {
    // 只会是开发模式强制的：优先在附近的活人里挑，附近没有就在全部活人里挑
    const alive = g.social.people.filter((p) => !p.death)
    const near = alive.filter((p) => personInReach(g, p))
    person = strongestTie(near.length > 0 ? near : alive)
    if (!person) return { game: g, event: null }
  } else if (!(ctx.forced && ctx.path[0] === 'stranger')) {
    ;({ game: g, person } = rollAcquaintance(g))
  }
  const base = { type: 'social', avoidable: ctx.avoidable, context: ctx.context } as const
  const event: SocialEvent = person
    ? { ...base, path: ['acquaintance'], omen: recognizeOmen(person), personId: person.id }
    : { ...base, path: ctx.path, omen: ctx.content.omen }
  return { game: g, event }
}
