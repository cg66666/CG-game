import { describe, expect, it } from 'vitest'
import { newGame, type GameState } from '../../game'
import { createMapSkeleton, journey, locationChain } from '../map'
import { REALM_NUMBERS, type RealmState } from '../realm'
import { SOCIAL, canSeek, createMeeting, seekPerson, seekYears, type Person } from '.'

const seeds = (i: number) => (i * 2654435761 + 17) >>> 0
const base = createMapSkeleton(newGame('seek'))
const realmOf = (realmId: string, stage = 0): RealmState => ({ realmId, stage, cultivation: 0 })
/** 日月境主角：炼体境的人遇不到了 */
const me: GameState = { ...base, realm: realmOf('riyue') }
const year = base.time.year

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
    bornYear: year - 16,
    favor: 0,
    metYear: year,
    updatedYear: year,
    seen: { year, realm },
    home: { regionIds: locationChain(base).map((x) => x.region.id), placeText: '清河乡' },
    deeds: [{ year, text: '相识' }],
    ...over,
  }
}
const withPeople = (game: GameState, ...people: Person[]): GameState => ({ ...game, social: { nextId: people.length + 1, people } })

/** 假神境的人寿元长、推演不会寿尽；主角道境时低两个大境界以上 */
const lasting = (over: Partial<Person> = {}) => person({ realm: realmOf('shen'), ...over })
const high: GameState = { ...base, realm: realmOf('daozhu') }

describe('能不能寻访', () => {
  it('遇不到、活着的主角、不在同行、没听说死讯', () => {
    const can = (p: Person, game: GameState = me) => canSeek(withPeople(game, p), p)
    expect(can(person())).toBe(true)
    expect(can(person(), base)).toBe(false)
    expect(can(person({ realm: realmOf('xingchen') }))).toBe(false)
    expect(can(person(), { ...me, status: 'dead' })).toBe(false)
    expect(can(person({ companionSince: year }))).toBe(false)
    const death = { year, reason: 'x' }
    expect(can(person({ death }))).toBe(true)
    expect(can(person({ death, deathKnown: true }))).toBe(false)
  })

  it('耗时 = 本境界寿元的 1%，至少 1 年', () => {
    expect(seekYears(me)).toBe(Math.max(1, Math.round(REALM_NUMBERS.riyue!.lifespan! * SOCIAL.seekLifespanRatio)))
    expect(seekYears(base)).toBeGreaterThanOrEqual(1)
    expect(seekYears({ ...base, realm: realmOf('shen') })).toBe(Math.round(REALM_NUMBERS.jiashen!.lifespan! * 0.01))
  })

  it('不满足条件抛错', () => {
    expect(() => seekPerson(withPeople(base, person()), 'p-1')).toThrow(/寻访/)
    expect(() => seekPerson(withPeople(me, person()), 'p-9')).toThrow()
    expect(() => seekPerson(withPeople({ ...me, status: 'dead' }, person()), 'p-1')).toThrow(/寻访/)
  })
})

describe('寻访', () => {
  it('花时间、在赶路一样地修炼，找到活人必有事件', () => {
    const other = person({ id: 'p-2', name: '乙' })
    const g = withPeople(me, person(), other)
    const years = seekYears(g)
    let found = 0
    const kinds = new Set<string>()
    for (let i = 0; i < 300; i++) {
      const r = seekPerson({ ...g, rng: seeds(i) }, 'p-1')
      expect(r.game.time.year).toBe(year + years)
      expect(r.events[0]).toEqual({ kind: 'narration', text: `你动身寻访沈青，沿着旧日的踪迹一路打听，前后约 ${years.toLocaleString('zh-CN')} 年` })
      // 只推演要找的人
      expect(r.game.social.people[1]).toBe(other)
      expect(r.game.map).toEqual(g.map)
      expect(r.game.realm).toEqual(journey(g, years, []).realm)
      if (!r.event) continue
      found++
      const kind = r.event.path[1]!
      kinds.add(kind)
      expect(r.event).toMatchObject({ type: 'social', path: ['acquaintance', kind], personId: 'p-1', sought: true, avoidable: false, context: 'travel' })
      expect(r.event).not.toHaveProperty('avoidLuckCost')
      expect(r.event.omen).toContain('沈青')
      expect(r.event.omen).not.toMatch(/\d|好感/)
      expect(r.events[r.events.length - 1]).toEqual({ kind: 'narration', text: r.event.omen })
      expect(r.game.social.people[0]!.updatedYear).toBe(year + years)
      const c = createMeeting(r.game, r.event)
      expect(c.meeting).toMatchObject({ kind, sought: true, person: { id: 'p-1' } })
    }
    expect(found).toBeGreaterThan(250)
    expect(kinds.has('reunion')).toBe(true)
  })

  it('找到人时同行者一并推演到今年（可能直接开打）', () => {
    const mate = lasting({ id: 'p-2', name: '乙', companionSince: year })
    const r = seekPerson(withPeople(high, lasting(), mate), 'p-1')
    expect(r.event).not.toBeNull()
    expect(r.game.social.people[1]!.updatedYear).toBe(r.game.time.year)
  })

  it('偶遇的相遇不带 sought', () => {
    const c = createMeeting(withPeople(base, person()), { type: 'social', path: ['acquaintance', 'reunion'], personId: 'p-1', avoidable: true, context: 'wander', omen: '' })
    expect(c.meeting).not.toHaveProperty('sought')
  })

  it('他已去世：当场得知并标已故，没有事件', () => {
    for (const p of [person({ death: { year, reason: 'x' } }), person({ bornYear: year - 100_000 })]) {
      const r = seekPerson(withPeople(me, p), 'p-1')
      expect(r.event).toBeNull()
      expect(r.game.social.people[0]).toMatchObject({ deathKnown: true })
      expect(r.game.social.people[0]!.death).toBeDefined()
      expect(r.events.map((e) => e.text).join('\n')).toContain('才知沈青早已不在人世')
      expect(canSeek(r.game, r.game.social.people[0]!)).toBe(false)
    }
  })

  it('寿元不够：途中坐化，不推演、没有事件', () => {
    const p = person()
    // 日月境寿元只剩一年
    const g = withPeople({ ...me, time: { ...me.time, year: me.time.birthYear + REALM_NUMBERS.riyue!.lifespan! - 1 } }, p)
    const r = seekPerson(g, 'p-1')
    expect(r.game.status).toBe('dead')
    expect(r.event).toBeNull()
    expect(r.game.social.people[0]).toBe(p)
  })

  it('仍高出对方很多时，旧仇人只会恭敬相待', () => {
    const g = withPeople(high, lasting({ favor: -80 }))
    for (let i = 0; i < 200; i++) {
      const r = seekPerson({ ...g, rng: seeds(i) }, 'p-1')
      expect(['provoke', 'ambush']).not.toContain(r.event?.path[1])
    }
  })

  it('这些年追上来的旧仇人可能是来寻仇的', () => {
    // 存档里还是炼体境（日月境主角遇不到）；天资绝顶、隔了两百年没推演，寻访时补算，有的追到了日月境
    const p = person({ favor: -80, talent: 3 })
    const g = withPeople({ ...me, time: { ...me.time, year: year + 200 } }, p)
    expect(canSeek(g, p)).toBe(true)
    let feuds = 0
    let caughtUp = 0
    for (let i = 0; i < 600; i++) {
      const r = seekPerson({ ...g, rng: seeds(i) }, 'p-1')
      if (!r.event) continue
      const realmId = r.game.social.people[0]!.realm.realmId
      const feud = r.event.path[1] === 'provoke' || r.event.path[1] === 'ambush'
      if (realmId === 'riyue') caughtUp++
      // 还差着大境界的，好感被压到下限以上，不会寻仇
      else expect(feud, realmId).toBe(false)
      if (feud) feuds++
    }
    expect(caughtUp).toBeGreaterThan(0)
    expect(feuds).toBeGreaterThan(0)
  })
})
