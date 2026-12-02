import { describe, expect, it } from 'vitest'
import { ARTIFACT_MODULES, artifactTriggerChance, newGame, rollArtifacts, type GameState, type Item } from '../../game'
import { COMBAT, enemyRealmFor, resolveBattle, type BattlePlan } from '../combat'
import {
  ATTRIBUTES,
  ATTRIBUTE_NUMBERS,
  LUCK,
  attributeBonusOf,
  attributeSourceText,
  basePower,
  baseAttributes,
  combatPower,
  enemyPower,
  playerAttributes,
  powerComparisonText,
  realmFloorPower,
  winChanceByPower,
  type RealmState,
} from '.'

const at = (realmId: string, stage = 0, daoSteps?: number): RealmState => ({
  realmId,
  stage,
  cultivation: 0,
  ...(daoSteps ? { daoSteps } : {}),
})

const attrItem = (effect: Item['effect'], grade: string, id = 'x'): Item => ({
  id,
  name: '属性宝物',
  kind: '法宝',
  description: '加属性',
  category: 'artifact',
  effect,
  grade,
  obtainedYear: 0,
})

const withItems = (items: Item[], realm: RealmState = at('lianti')): GameState => ({
  ...newGame('attr'),
  realm,
  inventory: items,
})

describe('basePower 境界基础值', () => {
  it('第一个大境界第一个小境界是 100；同一大境界里最后一个是第一个的 2 倍', () => {
    expect(basePower(at('lianti', 0))).toBe(100)
    expect(basePower(at('lianti', 8))).toBeCloseTo(200)
    expect(basePower(at('xingchen', 0))).toBe(400)
    expect(basePower(at('xingchen', 4))).toBeCloseTo(800)
  })

  it('小境界之间按 2^(i/(n-1)) 递增', () => {
    expect(basePower(at('lianti', 4))).toBeCloseTo(100 * 2 ** (4 / 8))
    expect(basePower(at('xingchen', 2))).toBeCloseTo(400 * 2 ** (2 / 4))
    expect(basePower(at('riyue', 1))).toBeCloseTo(1600 * 2) // 日月只有两个小境界
  })

  it('跨大境界有断层：下一个大境界第一个小境界是上一个大境界第一个的 4 倍，且高于上一个大境界的圆满', () => {
    expect(basePower(at('xingchen', 0)) / basePower(at('lianti', 0))).toBe(4)
    expect(basePower(at('riyue', 0)) / basePower(at('xingchen', 0))).toBe(4)
    expect(basePower(at('xingchen', 0))).toBeGreaterThan(basePower(at('lianti', 8)) * 1.9)
    expect(realmFloorPower('tianren')).toBe(100 * 4 ** 3)
  })

  it('道境用 daoSteps 算小境界数', () => {
    const floor = realmFloorPower('dao')
    expect(basePower(at('dao', 0, 9))).toBe(floor)
    expect(basePower(at('dao', 8, 9))).toBeCloseTo(floor * 2)
    expect(basePower(at('dao', 3, 7))).toBeCloseTo(floor * 2 ** (3 / 6))
  })
})

describe('基础属性与战力', () => {
  it('基础属性四项都等于当前位置的境界基础值', () => {
    expect(baseAttributes(at('xingchen', 2))).toEqual({ atk: basePower(at('xingchen', 2)), def: basePower(at('xingchen', 2)), agi: basePower(at('xingchen', 2)), spi: basePower(at('xingchen', 2)) })
  })

  it('战力 = 攻击 × 0.35 + 防御 × 0.25 + 身法 × 0.2 + 神识 × 0.2', () => {
    expect(combatPower({ atk: 100, def: 200, agi: 300, spi: 400 })).toBeCloseTo(35 + 50 + 60 + 80)
    // 四项相等时战力 = 基础值
    expect(combatPower(baseAttributes(at('lianti', 0)))).toBeCloseTo(100)
    const w = ATTRIBUTE_NUMBERS.powerWeights
    expect(w.atk + w.def + w.agi + w.spi).toBeCloseTo(1)
  })

  it('没有宝物时 playerAttributes 的加成为 0', () => {
    const a = playerAttributes(withItems([]))
    expect(a.bonus).toEqual({ atk: 0, def: 0, agi: 0, spi: 0 })
    expect(a.total).toEqual(a.base)
  })
})

describe('属性实物', () => {
  it('归属常驻模块，不需要触发（触发概率 0，rollArtifacts 不掷它）', () => {
    for (const e of ['attrAtk', 'attrDef', 'attrAgi', 'attrSpi'] as const) expect(ARTIFACT_MODULES[e]).toBe('passive')
    const item = attrItem('attrAtk', 'xingchen')
    expect(artifactTriggerChance(item, 'lianti')).toBe(0)
    const g = withItems([item])
    for (const m of ['combat', 'meditation', 'social'] as const) {
      const r = rollArtifacts(g, m)
      expect(r.triggered).toEqual([])
      expect(r.game.rng).toBe(g.rng)
    }
  })

  it('加成 = 品级大境界第一个小境界的基础值 × 0.15，加在对应属性上', () => {
    const g = withItems([attrItem('attrAtk', 'xingchen'), attrItem('attrDef', 'riyue', 'b'), attrItem('attrAgi', 'lianti', 'c'), attrItem('attrSpi', 'tianren', 'd')])
    const a = playerAttributes(g)
    expect(a.bonus.atk).toBeCloseTo(400 * 0.15)
    expect(a.bonus.def).toBeCloseTo(1600 * 0.15)
    expect(a.bonus.agi).toBeCloseTo(100 * 0.15)
    expect(a.bonus.spi).toBeCloseTo(6400 * 0.15)
    expect(a.total.atk).toBeCloseTo(100 + 60)
  })

  it('品级越高加成越多：相对主角当前大境界第一个小境界，高 1 个约 +60%、高 2 个 +240%、高 3 个 +960%', () => {
    const floor = realmFloorPower('lianti')
    const bonus = (grade: string) => attributeBonusOf(attrItem('attrAtk', grade), 'lianti')!.value / floor
    expect(bonus('lianti')).toBeCloseTo(0.15)
    expect(bonus('xingchen')).toBeCloseTo(0.6)
    expect(bonus('riyue')).toBeCloseTo(2.4)
    expect(bonus('tianren')).toBeCloseTo(9.6)
  })

  it('同一属性多件叠加；非属性实物、消耗品不加成', () => {
    const g = withItems([
      attrItem('attrAtk', 'xingchen', 'a'),
      attrItem('attrAtk', 'xingchen', 'b'),
      attrItem('combatWin', 'tianren', 'c'),
      { ...attrItem('attrAtk', 'tianren', 'd'), category: 'consumable' },
      attrItem(null, 'tianren', 'e'),
    ])
    expect(playerAttributes(g).bonus.atk).toBeCloseTo(120)
  })

  it('低于主角大境界的失效', () => {
    const g = withItems([attrItem('attrAtk', 'lianti')], at('xingchen'))
    expect(attributeBonusOf(attrItem('attrAtk', 'lianti'), 'xingchen')).toBeNull()
    expect(playerAttributes(g).bonus.atk).toBe(0)
    // 主角突破后，原来有效的同品级物品仍有效、更低的才失效
    expect(attributeBonusOf(attrItem('attrAtk', 'xingchen'), 'xingchen')).not.toBeNull()
  })
})

describe('胜率曲线', () => {
  it('关键点：相当约 64%；对方高 1 / 2 / 3 个小境界约 47% / 31% / 18%；对方低 1 个小境界约 78%（五段大境界，每段 ×2^(1/4)）', () => {
    const step = 2 ** (1 / 4)
    expect(winChanceByPower(1)).toBeCloseTo(0.64, 2)
    expect(winChanceByPower(1 / step)).toBeCloseTo(0.47, 2)
    expect(Math.abs(winChanceByPower(1 / step ** 2) - 0.31)).toBeLessThan(0.01)
    expect(winChanceByPower(1 / step ** 3)).toBeCloseTo(0.18, 2)
    expect(winChanceByPower(step)).toBeCloseTo(0.78, 2)
  })

  it('公式：1 / (1 + (1 / (r × 1.15))^4)，并限制在 [0.05, 0.95]', () => {
    for (const r of [0.8, 1, 1.3]) {
      expect(winChanceByPower(r)).toBeCloseTo(1 / (1 + (1 / (r * 1.15)) ** 4), 10)
    }
    expect(winChanceByPower(0.01)).toBe(COMBAT.minWinChance)
    expect(winChanceByPower(100)).toBe(0.95)
    expect(winChanceByPower(0)).toBe(COMBAT.minWinChance)
    expect(winChanceByPower(Number.NaN)).toBe(COMBAT.minWinChance)
  })

  it('r 越大胜率越高（单调）', () => {
    let prev = 0
    for (let r = 0.1; r < 3; r += 0.1) {
      const w = winChanceByPower(r)
      expect(w).toBeGreaterThanOrEqual(prev)
      prev = w
    }
  })
})

describe('敌人战力', () => {
  it('= 敌人位置的境界基础值 × 随机(0.9–1.1)，同一随机数状态结果相同，并推进随机数状态', () => {
    const pos = at('xingchen', 2)
    let rng = 123
    let lo = Infinity
    let hi = 0
    for (let i = 0; i < 2000; i++) {
      const [p, next] = enemyPower(pos, rng)
      rng = next
      lo = Math.min(lo, p / basePower(pos))
      hi = Math.max(hi, p / basePower(pos))
    }
    expect(lo).toBeGreaterThanOrEqual(0.9)
    expect(hi).toBeLessThanOrEqual(1.1)
    expect(lo).toBeLessThan(0.91)
    expect(hi).toBeGreaterThan(1.09)
    expect(enemyPower(pos, 7)).toEqual(enemyPower(pos, 7))
    expect(enemyPower(pos, 7)[1]).not.toBe(7)
  })
})

describe('power 变量：实力对比的描述', () => {
  it('按 r 分档', () => {
    expect(powerComparisonText(1.25, false)).toBe('你的实力明显占优')
    expect(powerComparisonText(1.05, false)).toBe('你的实力稍占上风')
    expect(powerComparisonText(1.0, false)).toBe('双方势均力敌')
    expect(powerComparisonText(0.95, false)).toBe('双方势均力敌')
    expect(powerComparisonText(0.9, false)).toBe('对方实力更强')
    expect(powerComparisonText(0.75, false)).toBe('对方实力更强')
    expect(powerComparisonText(0.74, false)).toBe('对方远强于你')
  })

  it('靠宝物时补一句「（你有宝物加持）」', () => {
    expect(powerComparisonText(1.1, true)).toBe('你的实力稍占上风（你有宝物加持）')
  })
})

describe('越阶战斗：属性实物的效果', () => {
  /** 主角炼体一境，对下一个大境界第一个小境界（星辰境初期）的敌人，战力取基础值 */
  const player = (items: Item[]) => withItems(items, at('lianti', 0))
  const enemyPlan = (): BattlePlan => {
    const enemyRealm = at('xingchen', 0)
    return {
      offset: 9, // 跨了整个大境界，只用于标记
      tier: 'muchStronger',
      enemyRealm,
      enemyPower: basePower(enemyRealm), // 400
      kind: '妖兽',
      terrain: '山林',
      element: '火',
      choices: [],
      hasLoot: false,
    }
  }
  const winRate = (g: GameState) => {
    let s = g
    let wins = 0
    const n = 6000
    for (let i = 0; i < n; i++) {
      const r = resolveBattle(enemyPlan(), [], s)
      s = r.game
      if (r.outcome === 'win') wins++
    }
    return wins / n
  }

  it('没有宝物、或只有同品级的实物：打不过下一个大境界（胜率触底）', () => {
    expect(winRate(player([]))).toBeLessThan(0.08)
    // 同品级：攻击 +15，战力 +5
    expect(winRate(player([attrItem('attrAtk', 'lianti')]))).toBeLessThan(0.08)
  })

  it('有高 3 个大境界的属性实物：胜率明显提高', () => {
    // 攻击 +960：战力 100 + 960×0.35 = 436，对 400 的敌人 r ≈ 1.09
    const g = player([attrItem('attrAtk', 'tianren')])
    const expected = winChanceByPower(436 / 400)
    expect(winRate(g)).toBeCloseTo(expected, 1)
    expect(winRate(g)).toBeGreaterThan(0.5)
  })

  it('多件不同属性的高品级实物叠加，战力更高、胜率更高', () => {
    const one = winRate(player([attrItem('attrAtk', 'tianren')]))
    const two = winRate(player([attrItem('attrAtk', 'tianren'), attrItem('attrDef', 'tianren', 'b')]))
    expect(two).toBeGreaterThan(one)
  })

  it('敌人境界用 enemyRealmFor 算出，和上面手写的位置一致', () => {
    expect(enemyRealmFor(at('lianti', 8), 1)).toMatchObject({ realmId: 'xingchen', stage: 0 })
  })
})

describe('统一属性表 ATTRIBUTES', () => {
  const g = newGame('attr-table')

  it('每项写明 id、名称、是否计入战力、说明：四项战斗属性计入战力，运不计入', () => {
    expect(ATTRIBUTES.map((a) => a.id)).toEqual(['atk', 'def', 'agi', 'spi', 'luck'])
    for (const a of ATTRIBUTES) {
      expect(a.name.length).toBeGreaterThan(0)
      expect(a.desc.length).toBeGreaterThan(0)
      expect(a.inPower).toBe(a.id !== 'luck')
    }
    expect(ATTRIBUTES.find((a) => a.id === 'luck')).toEqual({ id: 'luck', name: '运', inPower: false, desc: '游历中遇小机缘会消耗' })
    expect(new Set(ATTRIBUTES.map((a) => a.id)).size).toBe(ATTRIBUTES.length)
  })

  it('ATTRIBUTES 里每一项都能在 playerAttributes 的结果里找到（按表的顺序，一一对应）', () => {
    const r = playerAttributes(g)
    expect(r.entries.map((e) => e.id)).toEqual(ATTRIBUTES.map((a) => a.id))
    for (const def of ATTRIBUTES) {
      const e = r.entries.find((x) => x.id === def.id)
      expect(e, def.id).toBeDefined()
      expect(e).toMatchObject({ name: def.name, inPower: def.inPower, desc: def.desc })
      expect(e!.sources.length).toBeGreaterThan(0)
    }
  })

  it('运的范围和初始值在表里；运不计入战力', () => {
    expect(LUCK).toEqual({ min: 0, max: 100, startRange: [40, 60], neutral: 50 })
    expect(g.luck).toBeGreaterThanOrEqual(LUCK.startRange[0])
    expect(g.luck).toBeLessThanOrEqual(LUCK.startRange[1])
    expect(playerAttributes({ ...g, luck: 0 }).total).toEqual(playerAttributes({ ...g, luck: 100 }).total)
    expect(playerAttributes({ realm: g.realm, inventory: [] }).luck).toBe(50)
    // 战力只看四项属性
    const p = playerAttributes(g)
    expect(combatPower(p.total)).toBeCloseTo(p.entries.filter((e) => e.inPower).reduce((s, e) => s + e.total * ATTRIBUTE_NUMBERS.powerWeights[e.id as 'atk'], 0), 6)
  })

  it('来源明细：境界基础、属性实物、功法分开列出，加起来等于总值', () => {
    const item: Item = { id: 'i1', name: '护身符', kind: '法宝', description: '', category: 'artifact', effect: 'attrDef', grade: 'lianti', obtainedYear: 0 }
    const tech = {
      id: 't1', name: '金钟罩', kind: '体修', description: '', grade: 'lianti', type: 'attribute' as const, effect: 'attrDef' as const,
      compatibility: 1, level: 1 as const, exp: 0, mounted: false, obtainedYear: 0,
    }
    const r = playerAttributes({ ...g, inventory: [item], techniques: [tech] })
    const def = r.entries.find((e) => e.id === 'def')!
    expect(def.sources.map((s) => s.kind)).toEqual(['realm', 'item', 'technique'])
    expect(def.sources[0]!.value).toBe(100)
    expect(def.sources[1]!.value).toBeCloseTo(15, 6) // 100 × 0.15
    expect(def.sources[2]!.value).toBeCloseTo(15, 6) // 100 × 0.3 × 0.5（入门的系数）
    expect(def.sources.reduce((s, x) => s + x.value, 0)).toBeCloseTo(def.total, 6)
    expect(def.bonus).toBeCloseTo(30, 6)
    expect(attributeSourceText(def)).toBe('境界 100 · 实物 +15 · 功法 +15')
    // 没有加成的只有境界一项
    const atk = r.entries.find((e) => e.id === 'atk')!
    expect(atk.sources.map((s) => s.kind)).toEqual(['realm'])
    expect(attributeSourceText(atk)).toBe('境界 100')
    // 运只有「本身」
    expect(attributeSourceText(r.entries.find((e) => e.id === 'luck')!)).toBe(`本身 ${g.luck}`)
    // 老字段照旧
    expect(r.total.def).toBeCloseTo(def.total, 6)
  })
})
