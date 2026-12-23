import { describe, expect, it } from 'vitest'
import { newGame, type GameState } from '../../game'
import { buildTravelEvent, type SocialEvent } from '../events'
import { createMapSkeleton, locationChain } from '../map'
import type { RealmState } from '../realm'
import { createFriendEncounter } from '../trade'
import {
  SOCIAL,
  canInvite,
  createMeeting,
  effectiveFavor,
  finishJourney,
  hearDeaths,
  majorGap,
  outOfReach,
  settleReunion,
  type Person,
} from '.'

const seeds = (i: number) => (i * 2654435761 + 17) >>> 0
const base = createMapSkeleton(newGame('favor'))
const realmOf = (realmId: string, stage = 0, cultivation = 0): RealmState => ({ realmId, stage, cultivation })
/** 只改境界不改地图：绑定地域按相遇时的区域算，照样在附近 */
const at = (realm: RealmState, game: GameState = base): GameState => ({ ...game, realm })

function person(over: Partial<Person> = {}): Person {
  const realm = over.realm ?? realmOf('lianti')
  return {
    id: 'p-1',
    name: '沈青',
    title: '镖局趟子手',
    personality: '爽直',
    look: '短打劲装',
    abilities: ['长刀'],
    female: false,
    talent: 1,
    realm,
    bornYear: -30,
    favor: 0,
    metYear: 0,
    updatedYear: 0,
    seen: { year: 0, realm },
    home: { regionIds: locationChain(base).map((x) => x.region.id), placeText: '清河乡' },
    deeds: [{ year: 0, text: '相识' }],
    ...over,
  }
}
const withPeople = (game: GameState, ...people: Person[]): GameState => ({ ...game, social: { nextId: people.length + 1, people } })
const eff = (mine: RealmState, other: RealmState, favor: number) => effectiveFavor(at(mine), person({ realm: other, favor }))
const social = (game: GameState, forced?: string[]) =>
  buildTravelEvent(game, 'social', '某地', 'wander', undefined, forced) as { game: GameState; event: SocialEvent | null }
/** 比炼体境高一个大境界 */
const up = realmOf('xingchen')

describe('大境界差', () => {
  it('过渡境界不算一个；不高返回 0', () => {
    const gap = (a: string, b: string) => majorGap(realmOf(a), realmOf(b))
    expect(gap('rongtian', 'riyue')).toBe(1)
    expect(gap('tianren', 'riyue')).toBe(0)
    expect(gap('huatian', 'riyue')).toBe(2)
    expect(gap('xingchen', 'lianti')).toBe(1)
    expect(gap('riyue', 'rongtian')).toBe(0)
    expect(gap('lianti', 'lianti')).toBe(0)
  })

  it('低两个大境界及以上遇不到', () => {
    const out = (mine: string, other: string) => outOfReach(at(realmOf(mine)), person({ realm: realmOf(other) }))
    expect([out('xingchen', 'lianti'), out('riyue', 'lianti'), out('rongtian', 'riyue'), out('huatian', 'riyue'), out('lianti', 'riyue')]).toEqual([
      false,
      true,
      false,
      true,
      false,
    ])
  })
})

describe('有效好感', () => {
  it('每高一个小境界 +5，同小境界只是修为更多也 +5，最多 +40', () => {
    expect(eff(realmOf('lianti', 1), realmOf('lianti', 0), 3)).toBe(8)
    expect(eff(realmOf('lianti', 0, 10), realmOf('lianti', 0, 9), 3)).toBe(8)
    expect(eff(realmOf('lianti', 8), realmOf('lianti', 0), 0)).toBe(40)
    expect(eff(realmOf('riyue', 1), realmOf('riyue', 0, 100), 0)).toBe(5)
    // 过渡境界不算大境界：天人对日月只有小境界加成（日境 → 天人初期高一个小境界）
    expect(eff(realmOf('tianren', 0), realmOf('riyue', 1), -10)).toBe(-5)
    expect(SOCIAL.favorLeadMax).toBe(40)
  })

  it('修为相同或更低没有加成', () => {
    expect(eff(realmOf('lianti', 3, 5), realmOf('lianti', 3, 5), -70)).toBe(-70)
    expect(eff(realmOf('lianti', 0), realmOf('lianti', 1), -70)).toBe(-70)
    expect(eff(realmOf('lianti', 8, 99), realmOf('xingchen'), -70)).toBe(-70)
    expect(eff(realmOf('lianti', 1, 0), realmOf('lianti', 1, 7), 12)).toBe(12)
  })

  it('高一个大境界时至少 60（含仇人），本来更高的只会加不会降', () => {
    expect(eff(realmOf('xingchen'), realmOf('lianti', 8), -80)).toBe(60)
    expect(eff(realmOf('xingchen'), realmOf('lianti', 8), 70)).toBe(75)
    expect(eff(realmOf('xingchen'), realmOf('lianti', 0), 70)).toBe(110)
    expect(eff(realmOf('shen'), realmOf('lianti'), -999)).toBe(60)
  })

  it('中间隔着道境且没有步数时不抛错', () => {
    expect(eff(realmOf('daozhu'), realmOf('shen'), 0)).toBe(60)
    expect(eff(realmOf('daozhu'), realmOf('dao'), 0)).toBe(60)
  })
})

describe('判断用有效好感', () => {
  const enemy = person({ favor: -80 })

  it('高一个大境界的仇人不再挑衅偷袭，也能邀同行；存档里的好感不改写', () => {
    const g = withPeople(at(up), enemy)
    let met = 0
    for (let i = 0; i < 1500; i++) {
      const { event } = social({ ...g, rng: seeds(i) })
      if (event!.path[0] !== 'acquaintance') continue
      met++
      expect(['clash', 'gift', 'trade', 'reunion']).toContain(event!.path[1])
      expect(event!.omen).not.toContain('过节')
    }
    expect(met).toBeGreaterThan(0)
    for (const kind of ['provoke', 'ambush']) expect(social(g, ['acquaintance', kind]).event).toBeNull()
    expect(canInvite(g, 'p-1')).toBe(true)
    expect(canInvite(withPeople(base, enemy), 'p-1')).toBe(false)

    const c = createMeeting(g, { type: 'social', path: ['acquaintance', 'reunion'], personId: 'p-1', avoidable: true, context: 'wander', omen: '' })
    expect(c.meeting.favor).toBe(60)
    expect(c.meeting.person.favor).toBe(-80)
    const r = settleReunion(c.game, c.meeting)
    expect(r.game.social.people[0]!.favor).toBe(-79)
    expect(r.events[0]!.text).toContain('叙了一番旧')
  })

  it('低两个大境界的人掷不到、强制也挑不到', () => {
    const g = withPeople(at(realmOf('riyue')), person({ favor: 90 }))
    for (let i = 0; i < 300; i++) expect(social({ ...g, rng: seeds(i) }).event!.path[0]).toBe('stranger')
    for (const forced of [['acquaintance'], ['acquaintance', 'clash'], ['acquaintance', 'gift']]) expect(social(g, forced).event).toBeNull()
  })

  it('熟人买卖按有效好感定价', () => {
    const p = person({ favor: 10 })
    expect(createFriendEncounter(withPeople(at(up), p), p).encounter.friend!.favor).toBe(60)
    expect(createFriendEncounter(withPeople(base, p), p).encounter.friend!.favor).toBe(10)
  })
})

describe('只推演目标', () => {
  /** 过了很多年：炼体境的人推演一定寿尽 */
  const later = (game: GameState, years = 1000): GameState => ({ ...game, time: { ...game.time, year: years } })

  it('一次交际事件只推演目标，其他人原封不动', () => {
    const target = person({ id: 'p-1', favor: 90, bornYear: -16 })
    const others = [person({ id: 'p-2', favor: 30 }), person({ id: 'p-3', favor: -50 }), person({ id: 'p-4', home: { regionIds: ['nope'], placeText: '' } })]
    const g = { ...withPeople(base, target, ...others), time: { ...base.time, year: 5 } }
    let met = 0
    for (let i = 0; i < 600; i++) {
      const r = social({ ...g, rng: seeds(i) })
      const after = r.game.social.people
      const id = r.event!.personId
      // 掷中后去世的不算（5 年里极少数意外身死）
      const touched = after.filter((p, n) => p !== g.social.people[n])
      if (!id) {
        expect(touched.every((p) => p.death)).toBe(true)
        continue
      }
      met++
      expect(touched.filter((p) => !p.death).map((p) => p.id)).toEqual([id])
      expect(after.find((p) => p.id === id)!.updatedYear).toBe(5)
    }
    expect(met).toBeGreaterThan(0)
  })

  it('目标推演后已死换下一个，deathKnown 不标', () => {
    const old = person({ id: 'p-1', favor: 100 })
    const young = person({ id: 'p-2', favor: 20, realm: realmOf('shen'), updatedYear: 1000 })
    const g = later(withPeople(base, old, young))
    const r = social(g, ['acquaintance'])
    expect(r.event).toMatchObject({ personId: 'p-2' })
    expect(r.game.social.people[0]!.death).toBeDefined()
    expect(r.game.social.people[0]!.deathKnown).toBeUndefined()
    expect(r.game.social.people[1]).toBe(young)
  })

  it('掷中的都已死：落到生人；强制熟人则无事', () => {
    const g = later(withPeople(base, person({ id: 'p-1', favor: 400 })))
    let dead = 0
    for (let i = 0; i < 100; i++) {
      const r = social({ ...g, rng: seeds(i) })
      expect(r.event!.path[0]).toBe('stranger')
      const p = r.game.social.people[0]!
      expect(p.deathKnown).toBeUndefined()
      if (p.death) dead++
    }
    expect(dead).toBeGreaterThan(0)
    const forced = social(g, ['acquaintance'])
    expect(forced.event).toBeNull()
    expect(forced.game.social.people[0]!.death).toBeDefined()
  })

  it('hearDeaths 不推演；finishJourney 只推演同行者', () => {
    const idle = person({ id: 'p-1' })
    const mate = person({ id: 'p-2', realm: realmOf('shen'), companionSince: 0, favor: 100 })
    const g = later(withPeople(base, idle, mate))
    const heard = hearDeaths(g)
    expect(heard.game).toBe(g)
    expect(heard.events).toEqual([])
    const done = finishJourney(g)
    expect(done.game.social.people[0]).toBe(idle)
    expect(done.game.social.people[1]!.updatedYear).toBe(1000)
  })

  it('同行者自行离开按有效好感算', () => {
    const mate = person({ favor: 0, companionSince: 0 })
    const left = (game: GameState) => {
      let n = 0
      for (let i = 0; i < 3000; i++) if (finishJourney(withPeople({ ...game, rng: seeds(i) }, mate)).game.social.people[0]!.companionSince === undefined) n++
      return n / 3000
    }
    expect(Math.abs(left(base) - 0.2)).toBeLessThan(0.025)
    // 高一个大境界：有效好感 60，离开概率 20% × 0.4
    expect(Math.abs(left(at(up)) - 0.08)).toBeLessThan(0.02)
  })
})
