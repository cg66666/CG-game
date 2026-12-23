import { describe, expect, it } from 'vitest'
import { INCIDENTS, INCIDENT_RESULTS, rollIncident, type IncidentResult } from '../modules/events'
import { LUCK, requiredCultivation, type RealmState } from '../modules/realm'
import { advanceLuck, breakthrough, gainExternalExperience, gainLuck, newGame, useItem, type GameState, type Item } from '.'

const g0 = newGame('luck')
const at = (realm: RealmState, luck = 50): GameState => ({ ...g0, realm, luck })
const lianti = (stage: number, cultivation = 0): RealmState => ({ realmId: 'lianti', stage, cultivation })
/** 差 1 点就升到下一个小境界 */
const nearNext: RealmState = lianti(0, requiredCultivation(lianti(0)) - 1)
const texts = (events: { text: string }[]) => events.map((e) => e.text)

/** 临时把机缘结果固定成某一种，用完还原 */
const force = <T,>(result: IncidentResult, fn: () => T): T => {
  const old = Object.entries(INCIDENT_RESULTS).map(([k, d]) => [k, d.weight] as const)
  for (const [k, d] of Object.entries(INCIDENT_RESULTS)) d.weight = k === result ? 1 : 0
  try {
    return fn()
  } finally {
    for (const [k, w] of old) INCIDENT_RESULTS[k as IncidentResult].weight = w
  }
}

describe('gainLuck / advanceLuck', () => {
  it('夹在 [min, max]，gained 是实际增加数；旧状态没有运按 neutral', () => {
    expect(gainLuck(at(lianti(0), 50), 10)).toMatchObject({ gained: 10, game: { luck: 60 } })
    expect(gainLuck(at(lianti(0), 95), 10)).toMatchObject({ gained: 5, game: { luck: LUCK.max } })
    expect(gainLuck(at(lianti(0), LUCK.max), 10).gained).toBe(0)
    expect(gainLuck(at(lianti(0), 3), -10)).toMatchObject({ gained: -3, game: { luck: LUCK.min } })
    const old = { ...g0, luck: undefined } as unknown as GameState
    expect(gainLuck(old, 3).game.luck).toBe(LUCK.neutral + 3)
  })

  it('升一个小境界 +3，连升两个 +6；突破大境界只算 +10；跌落、回档 0；道境的步 +3', () => {
    expect(advanceLuck(lianti(0), lianti(1))).toBe(3)
    expect(advanceLuck(lianti(0), lianti(2))).toBe(6)
    expect(advanceLuck(lianti(8), { realmId: 'xingchen', stage: 0, cultivation: 0 })).toBe(10)
    expect(advanceLuck(lianti(3), lianti(1))).toBe(0)
    expect(advanceLuck(lianti(3), lianti(3, 5))).toBe(0)
    const dao = (stage: number): RealmState => ({ realmId: 'dao', stage, cultivation: 0, daoSteps: 9 })
    expect(advanceLuck(dao(0), dao(1))).toBe(3)
    expect(advanceLuck(dao(4), { realmId: 'shen', stage: 0, cultivation: 0 })).toBe(0)
  })
})

describe('修为精进加运', () => {
  it('外部经验（战斗、论道等）升小境界：运增加，事件在「晋升」之后', () => {
    const r = gainExternalExperience(at(nearNext), 1, '战斗')
    expect(r.game.realm.stage).toBe(1)
    expect(r.game.luck).toBe(53)
    expect(texts(r.events)).toEqual(['战斗所得，修为 +1', '晋升 炼体二境', '境界精进，运 +3'])
  })

  it('运已满：不加、不出事件', () => {
    const r = gainExternalExperience(at(nearNext, LUCK.max), 1, '战斗')
    expect(r.game.luck).toBe(LUCK.max)
    expect(texts(r.events)).not.toContain('境界精进，运 +0')
    expect(r.events).toHaveLength(2)
  })

  it('服药升小境界：运增加', () => {
    const pill: Item = { id: 'p', name: '聚气丹', kind: '丹药', description: '', grade: 'lianti', category: 'consumable', effect: 'exp', obtainedYear: 0, priceRoll: [0, 0] }
    const r = useItem({ ...at(nearNext), inventory: [pill] }, 'p')
    expect(r.game.realm.stage).toBe(1)
    expect(r.game.luck).toBe(53)
    expect(texts(r.events)).toContain('境界精进，运 +3')
  })

  it('突破成功 +10；失败跌落不加不减', () => {
    const full = lianti(8, requiredCultivation(lianti(8)))
    const ok = breakthrough(at(full), { roll: 0 })
    expect(ok.game.realm.realmId).toBe('xingchen')
    expect(ok.game.luck).toBe(60)
    expect(texts(ok.events)[1]).toBe('境界精进，运 +10')
    const fail = breakthrough(at(full), { roll: 0.999999 })
    expect(fail.game.realm.realmId).toBe('lianti')
    expect(fail.game.luck).toBe(50)
  })
})

describe('机缘与运', () => {
  it('各结果权重合计仍为 1，转运占其余好事的 0.08', () => {
    expect(Object.values(INCIDENT_RESULTS).reduce((s, d) => s + d.weight, 0)).toBeCloseTo(1, 9)
    expect(INCIDENT_RESULTS.luck.weight).toBeCloseTo(0.92 * 0.08, 9)
    expect(INCIDENT_RESULTS.luck.luckCost).toBe(0)
    expect(INCIDENTS.luckGain).toBe(10)
  })

  it('机缘里因修为升了小境界：扣运用加过之后的运（原运 + 3 − 扣运）', () => {
    const r = force('exp', () => rollIncident(at(nearNext)))
    expect(r.game.realm.stage).toBe(1)
    expect(r.game.luck).toBe(50 + 3 - 3)
    expect(r.incident!.luckCost).toBe(3)
    expect(texts(r.incident!.events)).toContain('境界精进，运 +3')
    const e = force('enlightenment', () => rollIncident(at(nearNext)))
    expect(e.game.luck).toBe(50 + 3 * e.game.realm.stage - 15)
  })

  it('转运：运 +10、不扣运、汇总不带「运 −」', () => {
    const r = force('luck', () => rollIncident(at(lianti(0))))
    expect(r.incident!.result).toBe('luck')
    expect(r.incident!.luckCost).toBe(0)
    expect(r.game.luck).toBe(60)
    expect(texts(r.incident!.events)).toEqual(['时来运转，运 +10'])
    expect(r.incident!.outcome).toBe('时来运转，冥冥中气运渐起')
  })

  it('转运接近上限：写实际增加的数', () => {
    const r = force('luck', () => rollIncident(at(lianti(0), 95)))
    expect(r.game.luck).toBe(100)
    expect(texts(r.incident!.events)).toEqual(['时来运转，运 +5'])
  })

  it('运已满时转运改成修为', () => {
    const r = force('luck', () => rollIncident(at(lianti(0), LUCK.max)))
    expect(r.incident!.result).toBe('exp')
    expect(r.game.realm.cultivation).toBeGreaterThan(0)
    expect(r.game.luck).toBe(LUCK.max - (INCIDENT_RESULTS.exp.luckCost as number))
  })
})
