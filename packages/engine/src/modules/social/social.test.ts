import { describe, expect, it } from 'vitest'
import { newGame, upgradeSavedGame, type GameState, type Item } from '../../game'
import { planBattle, powerRatio, resolveBattle, battlePowerText } from '../combat'
import { buildTravelEvent, rollContentPath, type SocialEvent } from '../events'
import { createMapSkeleton, locationChain, syncMapLevels } from '../map'
import { REALM_NUMBERS, basePower, getRealm, playerPower } from '../realm'
import {
  SOCIAL,
  betrayOpponent,
  catchUpPerson,
  createMeeting,
  emptySocial,
  fightPreview,
  hearDeaths,
  meetChance,
  patchPerson,
  personAge,
  personInReach,
  planBetray,
  planHelp,
  rememberMeeting,
  removePerson,
  settleBetray,
  settleChoice,
  settleHelp,
  settleNod,
  settleReunion,
  upgradeSocial,
  type Meeting,
  type Person,
  type StrangerKind,
  type Talent,
} from '.'

const seeds = (i: number) => (i * 2654435761 + 17) >>> 0
const base = createMapSkeleton(newGame('social'))
const at = (realmId: string, game: GameState = base): GameState => ({ ...game, realm: { realmId, stage: 0, cultivation: 0 } })

const strangerEvent = (kind: StrangerKind): SocialEvent => ({ type: 'social', path: ['stranger', kind], avoidable: true, context: 'wander', omen: '' })
const meet = (game: GameState, kind: StrangerKind) => createMeeting(game, strangerEvent(kind))

function person(over: Partial<Person> = {}): Person {
  const realm = over.realm ?? { realmId: 'lianti', stage: 0, cultivation: 0 }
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
const last = (g: GameState) => g.social.people[g.social.people.length - 1]!
const texts = (events: { text: string }[]) => events.map((e) => e.text).join('\n')

describe('内容表与遇到谁', () => {
  it('生人四档大样本分布接近内容表权重', () => {
    const N = 40_000
    const count: Record<string, number> = {}
    for (let i = 0; i < N; i++) {
      const path = rollContentPath({ ...base, rng: seeds(i) }, 'social').path!
      expect(path[0]).toBe('stranger')
      count[path[1]!] = (count[path[1]!] ?? 0) + 1
    }
    for (const [k, w] of Object.entries(SOCIAL.strangerWeights)) expect(Math.abs((count[k] ?? 0) / N - w), k).toBeLessThan(0.01)
  })

  it('熟人概率 5% + |好感| × 0.25%，最多 20%', () => {
    expect(meetChance(0)).toBeCloseTo(0.05, 9)
    expect(meetChance(20)).toBeCloseTo(0.1, 9)
    expect(meetChance(-20)).toBeCloseTo(0.1, 9)
    expect(meetChance(1000)).toBe(0.2)
  })

  const rate = (p: Person, game: GameState = base) => {
    const N = 6000
    let hit = 0
    for (let i = 0; i < N; i++) {
      const { event } = buildTravelEvent(withPeople({ ...game, rng: seeds(i) }, p), 'social', '某地', 'wander')
      if (event!.path[0] === 'acquaintance') hit++
    }
    return hit / N
  }

  it('绑定地域内的活人按概率遇到；死人、没有地图不遇', () => {
    expect(Math.abs(rate(person({ favor: 20 })) - 0.1)).toBeLessThan(0.015)
    expect(rate(person({ favor: 20, death: { year: 0, reason: 'x' } }))).toBe(0)
    expect(rate(person({ favor: 20, home: { regionIds: ['nope'], placeText: '' } }))).toBe(0)
    expect(rate(person({ favor: 20 }), { ...newGame('no-map') })).toBe(0)
  })

  it('掷中多人取 |好感| 最大的；预兆不含数字', () => {
    const a = person({ id: 'p-1', name: '甲', favor: 400 })
    const b = person({ id: 'p-2', name: '乙', favor: -500 })
    let both = 0
    for (let i = 0; i < 3000; i++) {
      const { event } = buildTravelEvent(withPeople({ ...base, rng: seeds(i) }, a, b), 'social', '某地', 'wander')
      const e = event as SocialEvent
      if (e.path[0] !== 'acquaintance') continue
      expect(e.omen).not.toMatch(/\d/)
      if (e.personId === 'p-2') both++
      else expect(e.personId).toBe('p-1')
    }
    expect(both).toBeGreaterThan(0)
  })

  it('强制生人跳过熟人判定；强制熟人取 |好感| 最大的', () => {
    const g = withPeople(base, person({ id: 'p-1', favor: 5 }), person({ id: 'p-2', favor: -50 }))
    for (let i = 0; i < 300; i++) {
      const { event } = buildTravelEvent({ ...g, rng: seeds(i) }, 'social', '某地', 'wander', undefined, ['stranger'])
      expect(event!.path[0]).toBe('stranger')
    }
    const forced = buildTravelEvent(g, 'social', '某地', 'wander', undefined, ['acquaintance']).event
    expect(forced).toMatchObject({ path: ['acquaintance'], personId: 'p-2' })
  })
})

describe('生人与结算', () => {
  it('骨架：离线文字、相遇地、年龄、境界分布', () => {
    const N = 3000
    let lower = 0
    let higher = 0
    for (let i = 0; i < N; i++) {
      const g = at('riyue', { ...base, rng: seeds(i) })
      const { meeting: m } = meet(g, 'pass')
      expect(m.source).toBe('offline')
      expect(m.person.id).toBe('')
      expect(m.person.name.length).toBeGreaterThan(0)
      expect(m.person.home.regionIds).toEqual(locationChain(base).map((x) => x.region.id))
      expect(personAge(m.person, g.time.year)).toBeGreaterThanOrEqual(16)
      expect(getRealm(m.person.realm.realmId)!.flags.transitional).toBeUndefined()
      if (m.person.realm.realmId === 'xingchen') lower++
      if (m.person.realm.realmId === 'rongtian') higher++
    }
    expect(Math.abs(lower / N - 0.15)).toBeLessThan(0.025)
    expect(Math.abs(higher / N - 0.15)).toBeLessThan(0.025)
  })

  it('点头之交：好感 0–10，记入人脉，结果不含数字', () => {
    for (let i = 0; i < 200; i++) {
      const c = meet({ ...base, rng: seeds(i) }, 'nod')
      const r = settleNod(c.game, c.meeting)
      expect(r.game.social.people).toHaveLength(1)
      const p = last(r.game)
      expect(p.id).toBe('p-1')
      expect(r.game.social.nextId).toBe(2)
      expect(p.favor).toBeGreaterThanOrEqual(0)
      expect(p.favor).toBeLessThanOrEqual(10)
      expect(p.deeds).toHaveLength(1)
      expect(texts(r.events)).not.toMatch(/\d|好感/)
      expect(p.deeds[0]!.text).not.toMatch(/好感/)
    }
  })

  it('抉择：上策 20、中策 10–15、下策 0–5、败招不结识', () => {
    for (let i = 0; i < 200; i++) {
      const c = meet({ ...base, rng: seeds(i) }, 'choice')
      const m: Meeting = { ...c.meeting, person: { ...c.meeting.person, realm: { realmId: 'lianti', stage: 0, cultivation: 0 } } }
      const top = settleChoice(c.game, m, 4)
      expect([top.rating, top.joined, last(top.game).favor]).toEqual([4, true, 20])
      const mid = last(settleChoice(c.game, m, 3).game).favor
      expect(mid).toBeGreaterThanOrEqual(10)
      expect(mid).toBeLessThanOrEqual(15)
      const low = last(settleChoice(c.game, m, 2).game).favor
      expect(low).toBeGreaterThanOrEqual(0)
      expect(low).toBeLessThanOrEqual(5)
      const bad = settleChoice(c.game, m, 1)
      expect(bad.joined).toBe(false)
      expect(bad.game.social.people).toHaveLength(0)
      expect(texts(bad.events)).not.toMatch(/\d|好感/)
    }
  })

  it('对方高一个大境界：下策不结识，中策照常', () => {
    const c = meet(base, 'choice')
    const m: Meeting = { ...c.meeting, person: { ...c.meeting.person, realm: { realmId: 'xingchen', stage: 0, cultivation: 0 } } }
    expect(settleChoice(c.game, m, 2).joined).toBe(false)
    expect(settleChoice(c.game, m, 3).joined).toBe(true)
  })

  it('socialFavor 触发时评级提一档（最高 4）并追加发动事件', () => {
    const charm: Item = {
      id: 'i-1', name: '结缘玉坠', kind: '器物', description: '', obtainedYear: 0, grade: 'xingchen',
      category: 'artifact', effect: 'socialFavor', priceRoll: [0, 0],
    }
    let raised = 0
    for (let i = 0; i < 300; i++) {
      const c = meet({ ...base, rng: seeds(i) }, 'choice')
      const m: Meeting = { ...c.meeting, person: { ...c.meeting.person, realm: { realmId: 'lianti', stage: 0, cultivation: 0 } } }
      const r = settleChoice({ ...c.game, inventory: [charm] }, m, 1)
      if (r.rating === 2) {
        raised++
        expect(r.joined).toBe(true)
        expect(texts(r.events)).toContain('结缘玉坠发动')
      } else expect(r.rating).toBe(1)
      expect(settleChoice({ ...c.game, inventory: [charm] }, m, 4).rating).toBe(4)
    }
    expect(raised).toBeGreaterThan(0)
  })

  it('叙旧：好感 +1，更新最后一次见到的样子并记往来，往来最多 deedLimit 条', () => {
    const p = person({ favor: 3, realm: { realmId: 'lianti', stage: 2, cultivation: 0 }, seen: { year: 0, realm: { realmId: 'lianti', stage: 0, cultivation: 0 } } })
    let g = withPeople({ ...base, time: { ...base.time, year: 0 } }, p)
    const c = createMeeting(g, { type: 'social', path: ['acquaintance'], personId: 'p-1', avoidable: true, context: 'wander', omen: '' })
    expect(c.meeting.kind).toBe('reunion')
    expect(c.meeting.reunion).toMatchObject({ years: 0, realmNow: { stage: 2 }, realmBefore: { stage: 0 } })
    g = c.game
    for (let i = 0; i < 12; i++) g = settleReunion(g, c.meeting).game
    expect(last(g).favor).toBe(15)
    expect(last(g).seen.realm.stage).toBe(2)
    expect(last(g).deeds).toHaveLength(SOCIAL.deedLimit)
  })

  it('场景和人名写进去重缓存', () => {
    const c = meet(base, 'pass')
    const g = rememberMeeting(c.game, c.meeting)
    expect(g.recent.characters).toHaveLength(1)
    expect(g.recent.scenes.length).toBe(c.meeting.text.scene ? 1 : 0)
  })

  it('开发模式的改和删', () => {
    const g = withPeople(base, person())
    expect(last(patchPerson(g, 'p-1', { favor: 9, id: 'x' })).favor).toBe(9)
    expect(last(patchPerson(g, 'p-1', { id: 'x' })).id).toBe('p-1')
    expect(removePerson(g, 'p-1').social.people).toHaveLength(0)
  })
})

describe('正与人交战', () => {
  const fight = (i = 0, game: GameState = base) => meet({ ...game, rng: seeds(i) }, 'fight')

  it('另一方：85% 同位置上下一个小境界，15% 高一个大境界', () => {
    const N = 3000
    let higher = 0
    for (let i = 0; i < N; i++) {
      const { meeting: m } = fight(i, at('riyue'))
      const diff = getRealm(m.fight!.foeRealm.realmId)!.order - getRealm(m.person.realm.realmId)!.order
      if (diff >= 1 && !getRealm(m.fight!.foeRealm.realmId)!.flags.transitional) higher++
      expect(typeof m.fight!.watchWin).toBe('boolean')
    }
    // 上下浮动一个小境界也可能跨进相邻大境界，所以比 15% 略多
    expect(higher / N).toBeGreaterThan(0.12)
    expect(higher / N).toBeLessThan(0.45)
  })

  it('相助：战力合计，境界压制按两人里更有利的一方', () => {
    const c = fight()
    const m: Meeting = {
      ...c.meeting,
      person: { ...c.meeting.person, realm: { realmId: 'xingchen', stage: 0, cultivation: 0 } },
      fight: { foeRealm: { realmId: 'xingchen', stage: 0, cultivation: 0 }, watchWin: true },
    }
    const { plan, game } = planHelp(c.game, m)
    expect(plan.ally!.power).toBeCloseTo(basePower(m.person.realm) * 0.7, 9)
    expect(plan.kind).toContain(m.person.name)
    expect(powerRatio(game, plan)).toBeCloseTo((playerPower(game) + plan.ally!.power) / plan.enemyPower, 9)
    expect(battlePowerText(game, plan)).toContain(`（${m.person.name}与你并肩迎敌）`)
    expect(plan.offset).toBeGreaterThan(0)
    // 独自对敌时高一个大境界要除以 3；有同大境界的帮手就不除
    let alone = 0
    let helped = 0
    const answers = plan.choices.map(() => 4)
    for (let i = 0; i < 2000; i++) {
      const s = { ...game, rng: seeds(i) }
      if (resolveBattle(plan, answers, s).outcome === 'win') helped++
      if (resolveBattle({ ...plan, ally: undefined }, answers, s).outcome === 'win') alone++
    }
    expect(helped).toBeGreaterThan(alone * 3)
  })

  it('落井下石：对手就是他，战力 7 折、没有战利品', () => {
    for (let i = 0; i < 100; i++) {
      const c = fight(i)
      const { plan } = planBetray(c.game, c.meeting)
      const foe = basePower(c.meeting.person.realm)
      expect(plan.enemyRealm).toMatchObject({ realmId: c.meeting.person.realm.realmId, stage: c.meeting.person.realm.stage })
      expect(plan.enemyPower / foe).toBeGreaterThanOrEqual(0.9 * 0.7 - 1e-9)
      expect(plan.enemyPower / foe).toBeLessThanOrEqual(1.1 * 0.7 + 1e-9)
      expect(plan.hasLoot).toBe(false)
      expect(plan.ally).toBeUndefined()
    }
  })

  it('不传新选项时安排和随机数与原来一样；指定对手境界时 offset 反算得回来', () => {
    for (let i = 0; i < 100; i++) {
      const g = at('riyue', { ...base, rng: seeds(i) })
      const a = planBattle(g)
      const b = planBattle(g, { enemyRealm: a.plan.enemyRealm })
      expect(b.plan.offset).toBe(a.plan.offset)
      expect(b.plan.enemyPower).toBe(a.plan.enemyPower)
      expect(b.game.rng).toBe(a.game.rng)
    }
  })

  it('两个按钮旁各一句实力对比；已知对手形状', () => {
    const c = fight()
    const p = fightPreview(c.game, c.meeting)
    expect(p.help).toContain(c.meeting.person.name)
    expect(p.betray.length).toBeGreaterThan(0)
    expect(betrayOpponent(c.meeting)).toMatchObject({ name: c.meeting.person.name, appearance: c.meeting.person.look })
  })

  it('各结算的好感和是否记入', () => {
    const c = fight()
    expect(last(settleHelp(c.game, c.meeting, 'win').game).favor).toBe(25)
    expect(last(settleHelp(c.game, c.meeting, 'defeat').game).favor).toBe(10)
    expect(last(settleHelp(c.game, c.meeting, 'escape').game).favor).toBe(10)
    expect(settleBetray(c.game, c.meeting, 'win', 'kill').game.social.people).toHaveLength(0)
    const spared = settleBetray(c.game, c.meeting, 'win', 'spare')
    expect(last(spared.game).favor).toBe(-20)
    expect(texts(spared.events)).toContain('结下了梁子')
    expect(texts(spared.events)).not.toMatch(/\d|好感/)
    expect(last(settleBetray(c.game, c.meeting, 'escape').game).favor).toBe(-20)
    expect(last(settleBetray(c.game, c.meeting, 'defeat').game).favor).toBe(-20)
    expect(() => settleBetray(c.game, c.meeting, 'win')).toThrow()
  })
})

describe('推演', () => {
  it('时间没走不变，也不消耗随机数', () => {
    const p = person({ updatedYear: 5 })
    expect(catchUpPerson(p, 5, 123)).toEqual([p, 123])
    expect(catchUpPerson(p, 3, 123)).toEqual([p, 123])
  })

  it('只改 realm / updatedYear / death；天资高的更快', () => {
    const run = (talent: Talent) => {
      let sum = 0
      for (let i = 0; i < 200; i++) {
        const p = person({ talent, bornYear: -16 })
        // 20 年内天资最高的也修不满炼体境，只比小境界就够
        const [q] = catchUpPerson(p, 20, seeds(i))
        expect(q.seen).toEqual(p.seen)
        expect(q.favor).toBe(p.favor)
        sum += q.realm.stage
      }
      return sum / 200
    }
    expect(run(3)).toBeGreaterThan(run(1))
    expect(run(1)).toBeGreaterThan(run(0))
  })

  it('寿尽必死，死在寿元到头那年或之前', () => {
    for (let i = 0; i < 200; i++) {
      const [q] = catchUpPerson(person({ talent: 0, bornYear: -30 }), 1000, seeds(i))
      expect(q.death).toBeDefined()
      const life = REALM_NUMBERS[q.realm.realmId]!.lifespan!
      expect(q.death!.year).toBeLessThanOrEqual(q.bornYear + life)
    }
  })

  it('寿元不限的境界不会寿尽；50 万年跨度很快算完', () => {
    const shen = person({ realm: { realmId: 'shen', stage: 0, cultivation: 0 }, talent: 3 })
    const lunhui = person({ realm: { realmId: 'lunhui', stage: 0, cultivation: 0 }, talent: 3 })
    const start = Date.now()
    for (const p of [shen, lunhui, person({ talent: 3 })]) catchUpPerson(p, 500_000, 1)
    expect(Date.now() - start).toBeLessThan(100)
    for (let i = 0; i < 100; i++) {
      const [q] = catchUpPerson(shen, 500_000_000, seeds(i))
      expect(q.death?.reason ?? '').not.toContain('寿元')
    }
    const [dao] = catchUpPerson(person({ realm: { realmId: 'dao', stage: 0, cultivation: 0, daoSteps: 9 } }), 1000, 1)
    expect(dao.realm.cultivation).toBe(0)
  })

  it('高境界一次游历跨度内的死亡率不离谱', () => {
    for (const realmId of ['tongtian', 'cangqiong', 'jiashen'] as const) {
      const span = REALM_NUMBERS[realmId]!.lifespan! * 0.02
      let dead = 0
      for (let i = 0; i < 2000; i++) {
        const p = person({ realm: { realmId, stage: 0, cultivation: 0 }, bornYear: -16 })
        if (catchUpPerson(p, span, seeds(i))[0].death) dead++
      }
      expect(dead / 2000, realmId).toBeLessThan(0.03)
    }
  })
})

describe('绑定地域与死讯', () => {
  it('相遇地在地图扩展（突破）后仍然成立', () => {
    const p = person()
    expect(personInReach(base, p)).toBe(true)
    let g = base
    for (const realmId of ['xingchen', 'riyue']) {
      g = syncMapLevels(at(realmId, g))
      expect(personInReach(g, p), realmId).toBe(true)
    }
    // 再突破到融天境，当年记下的三级区域都被裁掉了：按规则算不包含
    expect(personInReach(syncMapLevels(at('rongtian', g)), p)).toBe(false)
  })

  it('死讯约 30%，只说一次；不在绑定地域不说', () => {
    const dead = person({ death: { year: 0, reason: 'x' } })
    const N = 4000
    let heard = 0
    for (let i = 0; i < N; i++) {
      const r = hearDeaths(withPeople({ ...base, rng: seeds(i) }, dead))
      if (r.events.length === 0) continue
      heard++
      expect(last(r.game).deathKnown).toBe(true)
      expect(hearDeaths(r.game).events).toHaveLength(0)
    }
    expect(Math.abs(heard / N - SOCIAL.hearDeathChance)).toBeLessThan(0.025)
    const far = person({ ...dead, home: { regionIds: ['nope'], placeText: '' } })
    for (let i = 0; i < 100; i++) expect(hearDeaths(withPeople({ ...base, rng: seeds(i) }, far)).events).toHaveLength(0)
  })

  it('没有人脉时原样返回', () => {
    expect(hearDeaths(base).game).toBe(base)
  })
})

describe('存档', () => {
  it('新游戏是空人脉；旧存档补空', () => {
    expect(newGame('x').social).toEqual(emptySocial())
    const old = { ...newGame('x') } as Partial<GameState>
    delete old.social
    expect(upgradeSavedGame(old as GameState).social).toEqual(emptySocial())
  })

  it('好数据原样保留，坏的单条丢弃', () => {
    const p = person({ id: 'p-4', death: { year: 3, reason: 'x' }, deathKnown: true })
    expect(upgradeSocial(JSON.parse(JSON.stringify({ nextId: 5, people: [p] })))).toEqual({ nextId: 5, people: [p] })
    const got = upgradeSocial({ nextId: 1, people: [p, null, { id: 'p-9' }, { ...p, id: 'p-7', realm: { realmId: 'nope' } }, p] })
    expect(got.people).toEqual([p])
    expect(got.nextId).toBe(5)
    for (const bad of [undefined, null, 1, 'a', [], { people: 1 }]) expect(upgradeSocial(bad)).toEqual(emptySocial())
  })
})
