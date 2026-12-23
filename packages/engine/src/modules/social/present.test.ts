import { describe, expect, it } from 'vitest'
import { newGame, type GameState } from '../../game'
import type { Item } from '../../game/item'
import { REALMS } from '../realm'
import { PRESENT_DEED_PREFIX, SOCIAL, canPresent, givePresent, presentFavor, type Person } from '.'

const base = newGame('present')
const year = base.time.year
const low = REALMS[0]!.id
const high = REALMS.filter((r) => !r.flags.transitional)[3]!.id

function item(over: Partial<Item> = {}): Item {
  return {
    id: 'i-1',
    name: '青玉佩',
    kind: '玉佩',
    description: '一块旧玉',
    category: 'artifact',
    effect: 'attrPower',
    grade: low,
    obtainedYear: year,
    priceRoll: [0.5, 0.5],
    ...over,
  }
}
function person(over: Partial<Person> = {}): Person {
  const realm = over.realm ?? { realmId: low, stage: 0, cultivation: 0 }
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
    favor: 0,
    metYear: year,
    updatedYear: year,
    seen: { year, realm },
    home: { regionIds: [], placeText: '清河乡' },
    deeds: [{ year, text: '相识' }],
    ...over,
  }
}
const setup = (items: Item[] = [item()], p: Person = person()): GameState => ({
  ...base,
  inventory: items,
  social: { nextId: 2, people: [p] },
})
const at = (realmId: string) => person({ realm: { realmId, stage: 0, cultivation: 0 } })

describe('赠礼好感', () => {
  it('估值高的给得多', () => {
    const p = at(low)
    expect(presentFavor(item({ priceRoll: [1, 1] }), p)).toBeGreaterThanOrEqual(presentFavor(item({ priceRoll: [0, 0] }), p))
    expect(presentFavor(item({ grade: high }), p)).toBeGreaterThan(presentFavor(item({ grade: low, priceRoll: [0, 0] }), at(high)))
  })

  it('夹在上下限之间', () => {
    expect(presentFavor(item({ grade: high }), at(low))).toBe(SOCIAL.presentFavorMax)
    expect(presentFavor(item({ grade: low }), at(high))).toBe(SOCIAL.presentFavorMin)
  })

  it('境界低的人更领情', () => {
    const it2 = item({ grade: REALMS[1]!.id })
    expect(presentFavor(it2, at(low))).toBeGreaterThan(presentFavor(it2, at(high)))
  })
})

describe('送出', () => {
  it('移除物品、加好感、记往来，好感对仇人同样有效', () => {
    const g = setup([item(), item({ id: 'i-2', name: '铁剑' })], person({ favor: -80 }))
    const r = givePresent(g, 'p-1', 'i-1')
    const p = r.game.social.people[0]!
    expect(r.game.inventory.map((i) => i.id)).toEqual(['i-2'])
    expect(p.favor).toBe(-80 + presentFavor(item(), p))
    expect(p.deeds.at(-1)).toEqual({ year, text: `${PRESENT_DEED_PREFIX}他青玉佩` })
    expect(r.events.map((e) => e.kind)).toEqual(['narration', 'system'])
    expect(r.events[1]!.text).toBe('你把青玉佩赠给了沈青')
    expect(r.game.rng).not.toBe(g.rng)
    expect(r.game.time).toEqual(g.time)
  })

  it('同一年第二件被拒，跨年可以再送', () => {
    const g = givePresent(setup([item(), item({ id: 'i-2' })]), 'p-1', 'i-1').game
    expect(canPresent(g, 'p-1')).toBe(false)
    expect(() => givePresent(g, 'p-1', 'i-2')).toThrow('今年已经送过')
    const next: GameState = { ...g, time: { ...g.time, year: year + 1 } }
    expect(canPresent(next, 'p-1')).toBe(true)
    expect(givePresent(next, 'p-1', 'i-2').game.inventory).toEqual([])
  })

  it('不满足条件时抛错', () => {
    expect(canPresent(setup(), 'p-1')).toBe(true)
    expect(canPresent(setup([]), 'p-1')).toBe(false)
    expect(canPresent(setup(), 'p-9')).toBe(false)
    expect(canPresent({ ...setup(), status: 'dead' }, 'p-1')).toBe(false)
    expect(canPresent(setup([item()], person({ death: { year, reason: 'x' } })), 'p-1')).toBe(false)
    expect(() => givePresent(setup(), 'p-1', 'i-9')).toThrow('没有这件东西')
    expect(() => givePresent(setup(), 'p-9', 'i-1')).toThrow('没有这个人')
  })

  it('功法加书名号，女子用「她」', () => {
    const g = setup([item({ name: '长春诀', effect: 'technique', techniqueEffect: 'combatWin' })], person({ female: true }))
    const r = givePresent(g, 'p-1', 'i-1')
    expect(r.events[1]!.text).toBe('你把《长春诀》赠给了沈青')
    expect(r.game.social.people[0]!.deeds.at(-1)!.text).toBe(`${PRESENT_DEED_PREFIX}她《长春诀》`)
  })

  it('各档文字里都没有好感数字', () => {
    for (const [grade, realm] of [[low, high], [low, low], [high, low]] as const) {
      for (let rng = 0; rng < 20; rng++) {
        const g = { ...setup([item({ grade })], at(realm)), rng: rng * 2654435761 >>> 0 }
        const r = givePresent(g, 'p-1', 'i-1')
        const all = [...r.events.map((e) => e.text), r.game.social.people[0]!.deeds.at(-1)!.text].join('')
        expect(all).not.toMatch(/[0-9０-９]|好感/)
      }
    }
  })
})
