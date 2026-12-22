import { describe, expect, it } from 'vitest'
import {
  ITEMS,
  artifactTriggerChance,
  breakthrough,
  consumableValue,
  gradePower,
  meditateYears,
  newGame,
  rollArtifacts,
  upgradeSavedGame,
  useItem,
  type GameState,
  type Item,
  type LegacyItem,
} from '.'

const item = (over: Partial<Item> = {}): Item => ({
  id: 'i1',
  name: '测试物',
  kind: '丹药',
  description: '用于测试',
  category: 'consumable',
  effect: 'exp',
  grade: 'lianti',
  obtainedYear: 0,
  ...over,
})

const artifact = (over: Partial<Item> = {}): Item => item({ category: 'artifact', effect: 'combatWin', kind: '玉佩', ...over })

const withItems = (items: Item[], g: GameState = newGame('items')): GameState => ({ ...g, inventory: items })

describe('品级倍率', () => {
  it('同境界 1，每高一个大境界 +1，低于主角每低一个大境界减半', () => {
    expect(gradePower('lianti', 'lianti')).toBe(1)
    expect(gradePower('xingchen', 'lianti')).toBe(2)
    expect(gradePower('tianren', 'lianti')).toBe(4)
    expect(gradePower('lianti', 'xingchen')).toBe(0.5)
    expect(gradePower('lianti', 'riyue')).toBe(0.25)
  })
})

describe('useItem 消耗品', () => {
  it('修为丹：加修为（当前小境界所需 × 0.15 × 品级倍率），用后消失，可越过临破', () => {
    const g = withItems([item()], { ...newGame('a'), realm: { realmId: 'lianti', stage: 0, cultivation: 60 } })
    const r = useItem(g, 'i1')
    // 炼体一境需 100：100 × 0.15 = 15
    expect(r.game.realm.cultivation).toBe(75)
    expect(r.game.inventory).toHaveLength(0)
    expect(r.events[0]!.text).toBe('服下测试物，修为 +15')
    expect(g.inventory).toHaveLength(1)
  })

  it('修为丹的数值随品级：高一个境界翻倍，低于主角减半', () => {
    const star = { ...newGame('a'), realm: { realmId: 'xingchen', stage: 0, cultivation: 0 } }
    expect(consumableValue(item({ grade: 'xingchen' }), star.realm)).toBe(900) // 6000 × 0.15 × 1
    expect(consumableValue(item({ grade: 'riyue' }), star.realm)).toBe(1800)
    expect(consumableValue(item({ grade: 'lianti' }), star.realm)).toBe(450)
    expect(useItem(withItems([item({ grade: 'lianti' })], star), 'i1').game.realm.cultivation).toBe(450)
  })

  it('修为丹补满小境界会晋升', () => {
    const g = withItems([item({ grade: 'tianren' })], { ...newGame('a'), realm: { realmId: 'lianti', stage: 0, cultivation: 90 } })
    // 100 × 0.15 × 4 = 60 → 150：晋升炼体二境，余 50
    const r = useItem(g, 'i1')
    expect(r.game.realm).toEqual({ realmId: 'lianti', stage: 1, cultivation: 50 })
    expect(r.events.map((e) => e.text)).toContain('晋升 炼体二境')
  })

  it('破境丹：加到下一次突破的成功率，可叠加；数值随品级', () => {
    const a = useItem(withItems([item({ effect: 'breakthrough' }), item({ id: 'i2', effect: 'breakthrough' })]), 'i1')
    expect(a.game.buffs.breakthroughBonus).toBeCloseTo(0.05)
    expect(a.events[0]!.text).toBe('服下测试物，下一次突破成功率 +5%')
    const b = useItem(a.game, 'i2')
    expect(b.game.buffs.breakthroughBonus).toBeCloseTo(0.1)
    expect(b.game.inventory).toHaveLength(0)
    const high = useItem(withItems([item({ effect: 'breakthrough', grade: 'xingchen' })]), 'i1')
    expect(high.game.buffs.breakthroughBonus).toBeCloseTo(0.1)
  })

  it('疗伤丹：疗伤次数 +1', () => {
    const r = useItem(withItems([item({ effect: 'heal' })]), 'i1')
    expect(r.game.buffs.healCharges).toBe(1)
    expect(r.events[0]!.text).toBe('服下测试物，下一次落败不必养伤')
  })

  it('实物、没有效果的物品、不存在的物品、死亡后都不能使用', () => {
    expect(() => useItem(withItems([artifact()]), 'i1')).toThrow(/实物/)
    expect(() => useItem(withItems([item({ effect: null })]), 'i1')).toThrow()
    expect(() => useItem(withItems([item()]), 'nope')).toThrow()
    expect(() => useItem({ ...withItems([item()]), status: 'dead' }, 'i1')).toThrow()
  })
})

describe('突破与破境丹加成', () => {
  const full = (bonus: number): GameState => ({
    ...newGame('b'),
    realm: { realmId: 'lianti', stage: 8, cultivation: 4400 },
    buffs: { breakthroughBonus: bonus, healCharges: 0 },
  })

  it('加成算进成功率：基础 0.3 + 0.3 = 0.6，roll 0.5 成功', () => {
    expect(breakthrough(full(0), { roll: 0.5 }).game.realm.realmId).toBe('lianti')
    expect(breakthrough(full(0.3), { roll: 0.5 }).game.realm.realmId).toBe('xingchen')
  })

  it('和传入的 pillBonus 相加，仍受 maxRate 上限（炼体 0.8）', () => {
    expect(breakthrough(full(0.2), { roll: 0.65, pillBonus: 0.2 }).game.realm.realmId).toBe('xingchen')
    expect(breakthrough(full(5), { roll: 0.85 }).game.realm.realmId).toBe('lianti')
  })

  it('不论成败，用后清零', () => {
    expect(breakthrough(full(0.3), { roll: 0.1 }).game.buffs.breakthroughBonus).toBe(0)
    expect(breakthrough(full(0.3), { roll: 0.99 }).game.buffs.breakthroughBonus).toBe(0)
  })

  it('没圆满时突破报错，加成保留', () => {
    const g = { ...newGame('b'), buffs: { breakthroughBonus: 0.1, healCharges: 0 } }
    expect(() => breakthrough(g, { roll: 0 })).toThrow()
    expect(g.buffs.breakthroughBonus).toBe(0.1)
  })
})

describe('实物触发概率', () => {
  it('同境界 0.2，每高一个大境界 +0.1，上限 0.8', () => {
    expect(artifactTriggerChance(artifact(), 'lianti')).toBeCloseTo(0.2)
    expect(artifactTriggerChance(artifact({ grade: 'xingchen' }), 'lianti')).toBeCloseTo(0.3)
    expect(artifactTriggerChance(artifact({ grade: 'tianren' }), 'lianti')).toBeCloseTo(0.5)
    expect(artifactTriggerChance(artifact({ grade: 'chuangshi' }), 'lianti')).toBe(ITEMS.artifactMaxChance)
  })

  it('品级低于主角当前大境界：失效（0）；消耗品和无效果的实物不触发', () => {
    expect(artifactTriggerChance(artifact({ grade: 'lianti' }), 'xingchen')).toBe(0)
    expect(artifactTriggerChance(item(), 'lianti')).toBe(0)
    expect(artifactTriggerChance(artifact({ effect: null }), 'lianti')).toBe(0)
  })
})

describe('rollArtifacts', () => {
  it('只掷对应模块的有效实物；失效的和别的模块的不掷，不耗随机数', () => {
    const g = withItems([
      artifact({ id: 'a', effect: 'meditationExp' }),
      artifact({ id: 'b', effect: 'combatWin', grade: 'xingchen' }),
    ])
    const none = rollArtifacts(withItems([artifact({ effect: 'combatWin' })], { ...newGame('x'), realm: { realmId: 'xingchen', stage: 0, cultivation: 0 } }), 'combat')
    expect(none.triggered).toEqual([])
    expect(none.game.rng).toBe(newGame('x').rng) // 失效的不掷
    expect(rollArtifacts(g, 'social').triggered).toEqual([])
    expect(rollArtifacts(g, 'social').game).toBe(g)
    const m = rollArtifacts(g, 'meditation')
    expect(m.triggered.every((i) => i.id === 'a')).toBe(true)
    expect(m.game.rng).not.toBe(g.rng)
  })

  it('各件独立掷骰：触发率约等于各自的概率，同种子可复现', () => {
    const items = [artifact({ id: 'a' }), artifact({ id: 'b', grade: 'tianren' })] // 0.2 与 0.5
    let g = withItems(items)
    const n = 4000
    const hit = { a: 0, b: 0 }
    let both = 0
    for (let i = 0; i < n; i++) {
      const r = rollArtifacts(g, 'combat')
      g = r.game
      const ids = r.triggered.map((t) => t.id)
      if (ids.includes('a')) hit.a++
      if (ids.includes('b')) hit.b++
      if (ids.length === 2) both++
    }
    expect(hit.a / n).toBeGreaterThan(0.17)
    expect(hit.a / n).toBeLessThan(0.23)
    expect(hit.b / n).toBeGreaterThan(0.46)
    expect(hit.b / n).toBeLessThan(0.54)
    expect(both / n).toBeGreaterThan(0.07) // 独立：约 0.1
    expect(both / n).toBeLessThan(0.13)
    expect(rollArtifacts(withItems(items), 'combat')).toEqual(rollArtifacts(withItems(items), 'combat'))
  })
})

describe('打坐中的实物', () => {
  const find = (want: boolean) => {
    for (let i = 0; i < 500; i++) {
      const g = withItems([artifact({ effect: 'meditationExp', grade: 'tianren' })], newGame(`med-${i}`))
      if (rollArtifacts(g, 'meditation').triggered.length > 0 === want) return g
    }
    throw new Error('没找到合适的种子')
  }

  it('触发后速度提高：1 年 +36（24 × 1.5），事件里有实物发动', () => {
    const { game, events } = meditateYears(find(true), 1)
    expect(game.realm.cultivation).toBe(36)
    expect(game.time.year).toBe(1)
    expect(events.map((e) => e.text)).toContain('测试物发动：修为精进更快')
  })

  it('没触发时照旧：1 年 +24；打坐 10 年时 3 年到临破线', () => {
    expect(meditateYears(find(false), 1).game.realm.cultivation).toBe(24)
    const { game, events } = meditateYears(find(false), 10)
    expect(game.realm.cultivation).toBe(60)
    expect(game.time.year).toBe(3)
    expect(events.every((e) => !e.text.includes('发动'))).toBe(true)
  })

  it('不论触不触发，打坐都停在临破线，突破不了的保证不破', () => {
    for (let i = 0; i < 100; i++) {
      const g = withItems(
        [artifact({ id: 'a', effect: 'meditationExp', grade: 'tianren' }), artifact({ id: 'b', effect: 'meditationExp', grade: 'tianren' })],
        { ...newGame(`line-${i}`), realm: { realmId: 'lianti', stage: 8, cultivation: 0 } },
      )
      const r = meditateYears(g, 1000).game
      expect(r.realm.cultivation).toBeLessThanOrEqual(2640) // 炼体九境 4400 × 0.6
      expect(r.realm.stage).toBe(8)
    }
  })

  it('已在临破时打坐：不掷骰，不推进时间', () => {
    const g = withItems([artifact({ effect: 'meditationExp' })], { ...newGame('v'), realm: { realmId: 'lianti', stage: 0, cultivation: 60 } })
    const r = meditateYears(g, 5)
    expect(r.game.time).toEqual(g.time)
    expect(r.game.rng).toBe(g.rng)
  })

  it('其他模块的实物不影响打坐', () => {
    const g = withItems([artifact({ effect: 'combatWin' })], newGame('o'))
    expect(meditateYears(g, 10).game.time.year).toBe(3)
  })
})

describe('旧存档升级', () => {
  const { inventory: _inv, buffs: _buffs, ...v1 } = newGame('old')
  const legacy = (over: Partial<LegacyItem>): LegacyItem => ({
    id: 'a',
    name: '旧物',
    kind: '杂物',
    description: '旧存档里的东西',
    obtainedYear: 3,
    ...over,
  })

  it('没有行囊补空，没有 buffs 补 0', () => {
    const u = upgradeSavedGame(v1)
    expect(u.inventory).toEqual([])
    expect(u.buffs).toEqual({ breakthroughBonus: 0, healCharges: 0 })
  })

  it('没有品级补炼体；种类是「丹药」的改成消耗品（加修为），其余改成实物、没有效果', () => {
    const u = upgradeSavedGame({ ...v1, inventory: [legacy({ id: 'p', kind: '丹药' }), legacy({ id: 'q', kind: '玉佩' })] })
    expect(u.inventory[0]).toMatchObject({ id: 'p', grade: 'lianti', category: 'consumable', effect: 'exp' })
    expect(u.inventory[1]).toMatchObject({ id: 'q', grade: 'lianti', category: 'artifact', effect: null })
  })

  it('已是新结构的物品和 buffs 原样保留', () => {
    // 已带价格随机数（2026-12-10 起所有物品都带）的原样保留；缺的迁移时按 id 哈希补上，其余字段不变
    const it2 = item({ id: 'n', effect: 'heal', grade: 'riyue', priceRoll: [0.25, 0.75] })
    const u = upgradeSavedGame({ ...v1, inventory: [it2], buffs: { breakthroughBonus: 0.1, healCharges: 2 } })
    expect(u.inventory[0]).toEqual(it2)
    const { priceRoll: _p, ...bare } = it2
    expect(upgradeSavedGame({ ...v1, inventory: [bare] }).inventory[0]).toEqual({ ...bare, priceRoll: expect.any(Array) })
    expect(u.buffs).toEqual({ breakthroughBonus: 0.1, healCharges: 2 })
  })
})

describe('炼体境没有实物和功法', () => {
  it('炼体品级只掷出消耗品，星辰品级仍会出实物', async () => {
    const { rollLootTraits } = await import('./loot')
    const seen = { lianti: new Set<string>(), xingchen: new Set<string>() }
    for (let seed = 1; seed <= 400; seed++) {
      seen.lianti.add(rollLootTraits(seed * 7919, 'lianti')[0].category)
      seen.xingchen.add(rollLootTraits(seed * 7919, 'xingchen')[0].category)
    }
    expect([...seen.lianti]).toEqual(['consumable'])
    expect(seen.xingchen.has('artifact')).toBe(true)
  })
})

describe('苍穹境以上没有功法', () => {
  it('轮回品级的实物不会掷出功法，苍穹品级仍会', async () => {
    const { rollLootTraits } = await import('./loot')
    const effects = { lunhui: new Set<string>(), cangqiong: new Set<string>() }
    for (let seed = 1; seed <= 2000; seed++) {
      effects.lunhui.add(rollLootTraits(seed * 104729, 'lunhui')[0].effect)
      effects.cangqiong.add(rollLootTraits(seed * 104729, 'cangqiong')[0].effect)
    }
    expect(effects.lunhui.has('technique')).toBe(false)
    expect(effects.lunhui.has('combatWin')).toBe(true)
    expect(effects.cangqiong.has('technique')).toBe(true)
  })
})
