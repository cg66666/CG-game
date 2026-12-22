import { describe, expect, it } from 'vitest'
import { newGame, type GameState } from '../../game'
import { battlePowerText, planBattle, powerRatio } from '../combat'
import { buildTravelEvent } from '../events'
import { createMapSkeleton, locationChain } from '../map'
import { basePower, playerPower } from '../realm'
import {
  canInvite,
  companionAllies,
  companionsOf,
  createMeeting,
  dismissCompanion,
  fightPreview,
  finishJourney,
  inviteCompanion,
  leaveChance,
  patchPerson,
  planHelp,
  removePerson,
  upgradeSocial,
  type Person,
} from '.'

const seeds = (i: number) => (i * 2654435761 + 17) >>> 0
const base = createMapSkeleton(newGame('companions'))
const year = base.time.year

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
    bornYear: year - 30,
    favor: 70,
    metYear: year,
    updatedYear: year,
    seen: { year, realm },
    home: { regionIds: locationChain(base).map((x) => x.region.id), placeText: '清河乡' },
    deeds: [{ year, text: '相识' }],
    ...over,
  }
}
const withPeople = (game: GameState, ...people: Person[]): GameState => ({ ...game, social: { nextId: people.length + 1, people } })
const mate = (id: string, name: string, over: Partial<Person> = {}) => person({ id, name, companionSince: year, ...over })
const texts = (events: { text: string }[]) => events.map((e) => e.text).join('\n')

describe('邀请与道别', () => {
  it('好感够、名额未满、在世、未同行才能邀，最多两人', () => {
    let g = withPeople(base, person({ id: 'p-1' }), person({ id: 'p-2' }), person({ id: 'p-3' }))
    expect(canInvite(g, 'p-1')).toBe(true)
    expect(canInvite(g, 'p-9')).toBe(false)
    expect(canInvite(withPeople(base, person({ death: { year, reason: 'x' } })), 'p-1')).toBe(false)
    g = inviteCompanion(g, 'p-1').game
    expect(canInvite(g, 'p-1')).toBe(false)
    const r = inviteCompanion(g, 'p-2')
    expect(texts(r.events)).toContain('结伴同行')
    g = r.game
    expect(companionsOf(g).map((p) => p.id)).toEqual(['p-1', 'p-2'])
    expect(canInvite(g, 'p-3')).toBe(false)
    expect(inviteCompanion(g, 'p-3')).toEqual({ game: g, events: [] })
    const left = dismissCompanion(g, 'p-1')
    expect(companionsOf(left.game).map((p) => p.id)).toEqual(['p-2'])
    expect(left.game.social.people[0]).not.toHaveProperty('companionSince')
    expect(texts(left.events)).not.toMatch(/\d|好感/)
    expect(canInvite(left.game, 'p-3')).toBe(true)
  })

  it('删人、改成已故都结束同行', () => {
    const g = withPeople(base, mate('p-1', '甲'))
    expect(companionsOf(removePerson(g, 'p-1'))).toHaveLength(0)
    expect(patchPerson(g, 'p-1', { death: { year, reason: 'x' } }).social.people[0]).not.toHaveProperty('companionSince')
  })
})

describe('同行战力', () => {
  const two = withPeople(base, mate('p-1', '甲'), mate('p-2', '乙', { realm: { realmId: 'xingchen', stage: 0, cultivation: 0 } }))

  it('每人 0.7 倍战力相加，每一场战斗都算，不多消耗随机数', () => {
    const allies = companionAllies(two)
    expect(allies.map((a) => a.power)).toEqual(two.social.people.map((p) => basePower(p.realm) * 0.7))
    const { plan, game } = planBattle(two)
    expect(plan.allies).toEqual(allies)
    expect(powerRatio(game, plan)).toBeCloseTo((playerPower(game) + allies[0]!.power + allies[1]!.power) / plan.enemyPower, 9)
    expect(battlePowerText(game, plan)).toContain('（甲、乙与你并肩迎敌）')
    expect(planBattle(base).game.rng).toBe(game.rng)
    expect(planBattle(base).plan.allies).toBeUndefined()
  })

  it('和「相助」叠加', () => {
    const g = withPeople(base, mate('p-1', '甲'), person({ id: 'p-2', name: '丙', favor: 0 }))
    const c = createMeeting(g, { type: 'social', path: ['acquaintance', 'clash'], personId: 'p-2', avoidable: true, context: 'wander', omen: '' })
    const { plan } = planHelp(c.game, c.meeting)
    expect(plan.allies!.map((a) => a.name)).toEqual(['甲', '丙'])
    expect(fightPreview(c.game, c.meeting).help.length).toBeGreaterThan(0)
  })

  it('事件开头推演同行者：寿尽的不再帮忙打架', () => {
    const g = { ...withPeople(base, mate('p-1', '甲')), time: { ...base.time, year: year + 500 } }
    const { game, event } = buildTravelEvent(g, 'combat', '某地', 'wander')
    expect(game.social.people[0]!.death).toBeDefined()
    expect(event).toMatchObject({ type: 'combat' })
    expect((event as { plan: { allies?: unknown } }).plan.allies).toBeUndefined()
  })
})

describe('同行者不会再被遇到', () => {
  it('不参与熟人判定，强制熟人也挑不到', () => {
    const g = withPeople(base, mate('p-1', '甲', { favor: 100 }))
    for (let i = 0; i < 500; i++) expect(buildTravelEvent({ ...g, rng: seeds(i) }, 'social', '某地', 'wander').event!.path[0]).toBe('stranger')
    expect(buildTravelEvent(g, 'social', '某地', 'wander', undefined, ['acquaintance']).event).toBeNull()
    expect(buildTravelEvent(g, 'social', '某地', 'wander', undefined, ['acquaintance', 'clash']).event).toBeNull()
  })
})

describe('游历收尾', () => {
  it('离开概率 20% × (1 − 好感/100)，最低 2%', () => {
    expect(leaveChance(0)).toBeCloseTo(0.2, 9)
    expect(leaveChance(60)).toBeCloseTo(0.08, 9)
    expect(leaveChance(95)).toBe(0.02)
    expect(leaveChance(500)).toBe(0.02)
    for (const favor of [60, 100]) {
      const N = 6000
      let left = 0
      for (let i = 0; i < N; i++) {
        const r = finishJourney(withPeople({ ...base, rng: seeds(i) }, mate('p-1', '甲', { favor })))
        const p = r.game.social.people[0]!
        if (p.companionSince !== undefined) continue
        left++
        expect(texts(r.events)).toContain('辞行')
      }
      expect(Math.abs(left / N - leaveChance(favor))).toBeLessThan(0.012)
    }
  })

  it('途中身故：告知一次、标已故、结束同行', () => {
    const g = { ...withPeople(base, mate('p-1', '甲')), time: { ...base.time, year: year + 500 } }
    const r = finishJourney(g)
    expect(texts(r.events)).toBe('同行的甲在途中身故')
    expect(r.game.social.people[0]).toMatchObject({ deathKnown: true })
    expect(r.game.social.people[0]).not.toHaveProperty('companionSince')
    expect(finishJourney(r.game).events).toEqual([])
  })

  it('没有人脉时原样返回', () => {
    expect(finishJourney(base).game).toBe(base)
  })
})

describe('存档', () => {
  it('companionSince 读写；旧存档没有也正常', () => {
    const p = mate('p-1', '甲')
    expect(upgradeSocial(JSON.parse(JSON.stringify({ nextId: 2, people: [p] }))).people).toEqual([p])
    const plain = person()
    expect(upgradeSocial({ nextId: 2, people: [plain] }).people).toEqual([plain])
    const dead = { ...p, death: { year, reason: 'x' } }
    expect(upgradeSocial({ nextId: 2, people: [dead] }).people[0]!.companionSince).toBe(year)
    expect(upgradeSocial({ nextId: 2, people: [{ ...dead, deathKnown: true }] }).people[0]).not.toHaveProperty('companionSince')
  })
})
