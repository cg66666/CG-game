import { describe, expect, it } from 'vitest'
import { ageOf } from '../modules/time'
import { breakthrough, gainExternalExperience, lifespanOf, meditateYears, newGame, type GameState } from '.'

const withRealm = (g: GameState, realm: GameState['realm']): GameState => ({ ...g, realm })

describe('newGame', () => {
  it('炼体一境、修为 0、16 岁、第 0 年，同种子同随机数状态', () => {
    const g = newGame('seed-1')
    expect(g.realm).toEqual({ realmId: 'lianti', stage: 0, cultivation: 0 })
    expect(g.time).toEqual({ year: 0, birthYear: -16 })
    expect(ageOf(g.time)).toBe(16)
    expect(g.status).toBe('alive')
    expect(g.version).toBe(1)
    expect(newGame('seed-1').rng).toBe(g.rng)
    expect(newGame('seed-2').rng).not.toBe(g.rng)
    expect(lifespanOf(g)).toBe(150)
  })
})

describe('meditateYears', () => {
  it('打坐涨修为、时间前进', () => {
    const { game, events } = meditateYears(newGame('a'), 1)
    // 炼体一境需 100，临破线 60；每年 24 → 24
    expect(game.realm.cultivation).toBe(24)
    expect(game.time.year).toBe(1)
    expect(ageOf(game.time)).toBe(17)
    expect(events[0]!.text).toBe('闭关打坐 1 年，修为 +24')
  })

  it('打坐 10 年只走 3 年：到临破线自动出关，不浪费寿元', () => {
    const { game, events } = meditateYears(newGame('a'), 10)
    expect(game.realm.cultivation).toBe(60)
    expect(game.time.year).toBe(3)
    expect(ageOf(game.time)).toBe(19)
    expect(events).toHaveLength(1)
    expect(events[0]!.text).toBe('闭关打坐 3 年，修为 +60，已达临破，自动出关（需在外历练）')
  })

  it('已在临破时打坐：不推进时间、不涨修为，给出原因', () => {
    const g0 = meditateYears(newGame('a'), 10).game
    const { game, events } = meditateYears(g0, 5)
    expect(game.realm.cultivation).toBe(60)
    expect(game.time).toEqual(g0.time)
    expect(events).toHaveLength(1)
    expect(events[0]!.text).toContain('未消耗时间')
  })

  it('待突破时打坐：不推进时间', () => {
    const g = withRealm(newGame('a'), { realmId: 'lianti', stage: 8, cultivation: 4400 })
    const { game, events } = meditateYears(g, 10)
    expect(game.time).toEqual(g.time)
    expect(events[0]!.text).toContain('圆满')
  })

  it('打坐速度为 0 的境界只过时间', () => {
    const g = withRealm(newGame('a'), { realmId: 'lunhui', stage: 0, cultivation: 0 })
    const { game, events } = meditateYears(g, 10)
    expect(game.realm.cultivation).toBe(0)
    expect(game.time.year).toBe(10)
    expect(events[0]!.text).toContain('无法靠打坐增加修为')
  })

  // 110 岁、炼体九境修为 0：到临破线（2640）要 110 年，但只剩 40 年寿元
  const oldAge = (): GameState => ({
    ...newGame('a'),
    time: { year: 94, birthYear: -16 },
    realm: { realmId: 'lianti', stage: 8, cultivation: 0 },
  })

  it('寿元耗尽坐化，年龄停在寿元', () => {
    const { game, events } = meditateYears(oldAge(), 1000)
    expect(game.status).toBe('dead')
    expect(game.deathReason).toBe('寿元耗尽，坐化')
    expect(ageOf(game.time)).toBe(150)
    expect(game.time.year).toBe(134)
    expect(game.realm.cultivation).toBe(960) // 40 年 × 24
    expect(events.some((e) => e.text.includes('寿元耗尽'))).toBe(true)
  })

  it('刚好坐到寿元也算坐化；差一年不算', () => {
    expect(meditateYears(oldAge(), 40).game.status).toBe('dead')
    expect(meditateYears(oldAge(), 39).game.status).toBe('alive')
  })

  it('寿命无限的境界不受寿元限制', () => {
    const g = withRealm(newGame('a'), { realmId: 'shen', stage: 0, cultivation: 0 })
    const r = meditateYears(g, 5_000_000).game
    expect(r.status).toBe('alive')
    expect(r.time.year).toBe(5_000_000)
  })

  it('道境步时没到限时不回档', () => {
    const g: GameState = {
      ...newGame('a'),
      realm: { realmId: 'dao', stage: 0, cultivation: 0, daoSteps: 9 },
      daoStepStartYear: 0,
    }
    const r = meditateYears(g, 999_999).game
    expect(r.realm.realmId).toBe('dao')
    expect(r.daoStepStartYear).toBe(0)
  })

  it('道境步时超时：只走到时限那一年，回档神境初期', () => {
    const g: GameState = {
      ...newGame('a'),
      time: { year: 100, birthYear: -16 },
      realm: { realmId: 'dao', stage: 0, cultivation: 0, daoSteps: 9 },
      daoStepStartYear: 100,
    }
    const { game, events } = meditateYears(g, 5_000_000)
    expect(game.time.year).toBe(100 + 1_000_000)
    expect(game.realm).toEqual({ realmId: 'shen', stage: 0, cultivation: 0 })
    expect(game.daoStepStartYear).toBeUndefined()
    expect(game.status).toBe('alive')
    expect(events.map((e) => e.text)).toContain('道境一步错，身死道消，回到神境初期')
  })

  it('死亡后不能再操作；年数必须是正整数', () => {
    const dead = meditateYears(oldAge(), 1000).game
    expect(() => meditateYears(dead, 1)).toThrow()
    expect(() => breakthrough(dead)).toThrow()
    expect(() => gainExternalExperience(dead, 10, '历练')).toThrow()
    expect(() => meditateYears(newGame('a'), 0)).toThrow()
    expect(() => meditateYears(newGame('a'), 1.5)).toThrow()
  })

  it('不修改传入的状态', () => {
    const g = newGame('a')
    const snapshot = JSON.stringify(g)
    meditateYears(g, 10)
    expect(JSON.stringify(g)).toBe(snapshot)
  })
})

describe('gainExternalExperience', () => {
  it('补经验、晋升小境界并出事件', () => {
    const { game, events } = gainExternalExperience(newGame('a'), 130, '历练')
    // 100 → 一境满晋二境，余 30
    expect(game.realm).toEqual({ realmId: 'lianti', stage: 1, cultivation: 30 })
    expect(events.map((e) => e.text)).toEqual(['历练所得，修为 +130', '晋升 炼体二境', '境界精进，运 +3'])
    expect(game.time.year).toBe(0)
  })

  it('道境里小境界变了，重置步时起点', () => {
    const g: GameState = {
      ...newGame('a'),
      time: { year: 500, birthYear: -16 },
      realm: { realmId: 'dao', stage: 0, cultivation: 0, daoSteps: 9 },
      daoStepStartYear: 100,
    }
    const same = gainExternalExperience(g, 10, '奇遇').game
    expect(same.daoStepStartYear).toBe(100)
    const up = gainExternalExperience(g, 300_000_000_000, '奇遇').game
    expect(up.realm.stage).toBe(1)
    expect(up.daoStepStartYear).toBe(500)
  })
})

describe('breakthrough', () => {
  const full = (): GameState => withRealm(newGame('b'), { realmId: 'lianti', stage: 8, cultivation: 4400 })

  it('roll 小于成功率则成功，不花时间', () => {
    const { game, events } = breakthrough(full(), { roll: 0.1 })
    expect(game.realm.realmId).toBe('xingchen')
    expect(game.realm.cultivation).toBe(0)
    expect(game.time.year).toBe(0)
    expect(events[0]!.text).toMatch(/^突破成功，晋入/)
  })

  it('roll 不小于成功率则失败掉境界', () => {
    const { game, events } = breakthrough(full(), { roll: 0.99 })
    expect(game.realm).toEqual({ realmId: 'lianti', stage: 7, cultivation: 0 })
    expect(events[0]!.text).toBe('突破失败，境界跌落至 炼体八境')
  })

  it('丹药加成提高成功率', () => {
    expect(breakthrough(full(), { roll: 0.5 }).game.realm.realmId).toBe('lianti')
    expect(breakthrough(full(), { roll: 0.5, pillBonus: 0.3 }).game.realm.realmId).toBe('xingchen')
  })

  it('不注入 roll 时使用种子随机数并更新 rng，结果可复现', () => {
    const a = breakthrough(full())
    const b = breakthrough(full())
    expect(a.game.rng).not.toBe(full().rng)
    expect(a.game).toEqual(b.game)
  })

  it('未圆满时不能突破', () => {
    expect(() => breakthrough(newGame('a'), { roll: 0 })).toThrow()
  })

  it('进入道境记录步时起点；道境突破失败回档神境初期', () => {
    const shenFull: GameState = {
      ...newGame('a'),
      time: { year: 42, birthYear: -16 },
      realm: { realmId: 'shen', stage: 4, cultivation: 30_000_000_000 },
    }
    const ok = breakthrough(shenFull, { roll: 0 }).game
    expect(ok.realm.realmId).toBe('dao')
    expect(ok.realm.daoSteps).toBe(9)
    expect(ok.daoStepStartYear).toBe(42)

    const daoFull: GameState = {
      ...ok,
      realm: { realmId: 'dao', stage: 8, cultivation: 300_000_000_000, daoSteps: 9 },
    }
    const fail = breakthrough(daoFull, { roll: 0.99 })
    expect(fail.game.realm).toEqual({ realmId: 'shen', stage: 0, cultivation: 0 })
    expect(fail.game.daoStepStartYear).toBeUndefined()
    expect(fail.events[0]!.text).toBe('道境一步错，身死道消，回到神境初期')
  })
})
