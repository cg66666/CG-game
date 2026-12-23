import { describe, expect, it } from 'vitest'
import { ARTIFACT_MODULES, artifactTriggerChance, newGame, rollArtifacts, upgradeSavedGame, type GameState, type Item } from '../../game'
import { COMBAT, enemyRealmFor, resolveBattle, type BattlePlan } from '../combat'
import {
  ATTRIBUTES,
  ATTRIBUTE_NUMBERS,
  LUCK,
  attributeSourceText,
  basePower,
  baseWinChance,
  enemyPower,
  itemPowerBonus,
  playerAttributes,
  playerPower,
  powerComparisonText,
  realmFloorPower,
  realmGap,
  winChanceByPower,
  type RealmState,
} from '.'

const at = (realmId: string, stage = 0, daoSteps?: number): RealmState => ({
  realmId,
  stage,
  cultivation: 0,
  ...(daoSteps ? { daoSteps } : {}),
})

const powerItem = (grade: string, id = 'x'): Item => ({
  id,
  name: '属性宝物',
  kind: '法宝',
  description: '加战力',
  category: 'artifact',
  effect: 'attrPower',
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

describe('战力 = 境界基础值 + 各来源加成', () => {
  it('没有任何加成时战力就是当前位置的境界基础值', () => {
    const a = playerAttributes(withItems([], at('xingchen', 2)))
    expect(a.base).toBe(basePower(at('xingchen', 2)))
    expect(a.bonus).toBe(0)
    expect(a.total).toBe(a.base)
    expect(playerPower(withItems([]))).toBe(100)
  })

  it('系数：属性实物 0.0375（原来 0.15 × 平均权重 0.25）', () => {
    expect(ATTRIBUTE_NUMBERS.attrItemRatio).toBeCloseTo(0.15 * 0.25, 10)
    expect('powerWeights' in ATTRIBUTE_NUMBERS).toBe(false)
  })
})

describe('属性实物（effect = attrPower，常驻提升战力）', () => {
  it('归属常驻模块，不需要触发（触发概率 0，rollArtifacts 不掷它）', () => {
    expect(ARTIFACT_MODULES.attrPower).toBe('passive')
    const item = powerItem('xingchen')
    expect(artifactTriggerChance(item, 'lianti')).toBe(0)
    const g = withItems([item])
    for (const m of ['combat', 'meditation', 'social'] as const) {
      const r = rollArtifacts(g, m)
      expect(r.triggered).toEqual([])
      expect(r.game.rng).toBe(g.rng)
    }
  })

  it('加成 = 品级大境界第一个小境界的基础值 × 0.0375，直接加在战力上', () => {
    const g = withItems([powerItem('xingchen'), powerItem('riyue', 'b'), powerItem('lianti', 'c'), powerItem('tianren', 'd')])
    const a = playerAttributes(g)
    expect(a.bonus).toBeCloseTo((400 + 1600 + 100 + 6400) * 0.0375, 9)
    expect(a.total).toBeCloseTo(100 + a.bonus, 9)
  })

  it('品级越高加成越多：相对主角当前大境界第一个小境界，同品级 +3.75%、高 1 个 +15%、高 2 个 +60%、高 3 个 +240%', () => {
    const floor = realmFloorPower('lianti')
    const bonus = (grade: string) => itemPowerBonus(powerItem(grade), 'lianti') / floor
    expect(bonus('lianti')).toBeCloseTo(0.0375)
    expect(bonus('xingchen')).toBeCloseTo(0.15)
    expect(bonus('riyue')).toBeCloseTo(0.6)
    expect(bonus('tianren')).toBeCloseTo(2.4)
  })

  it('多件叠加；非属性实物、消耗品、没有效果的物品不加成', () => {
    const g = withItems([
      powerItem('xingchen', 'a'),
      powerItem('xingchen', 'b'),
      { ...powerItem('tianren', 'c'), effect: 'combatWin' },
      { ...powerItem('tianren', 'd'), category: 'consumable' },
      { ...powerItem('tianren', 'e'), effect: null },
    ])
    expect(playerAttributes(g).bonus).toBeCloseTo(30)
  })

  it('低于主角大境界的失效', () => {
    const g = withItems([powerItem('lianti')], at('xingchen'))
    expect(itemPowerBonus(powerItem('lianti'), 'xingchen')).toBe(0)
    expect(playerAttributes(g).bonus).toBe(0)
    // 主角突破后，原来有效的同品级物品仍有效、更低的才失效
    expect(itemPowerBonus(powerItem('xingchen'), 'xingchen')).toBeGreaterThan(0)
  })
})

describe('胜率：和战力直接挂钩（基础胜率线性、可以超过 100%），只有大境界不同才有压制', () => {
  const r5 = (a: number, b: number) => basePower(at('xingchen', a)) / basePower(at('xingchen', b)) // 五段小境界，每段 ×2^(1/4)

  it('基础胜率 = 0.5 × r（k = 1）：战力相同 50%，战力翻倍正好 100%，可以超过 100%，不封顶；没有主场偏向', () => {
    expect(baseWinChance(1)).toBe(0.5)
    expect(baseWinChance(2)).toBe(1)
    expect(baseWinChance(3)).toBe(1.5)
    for (const r of [0.1, 0.5, 0.8, 1.3, 7]) {
      expect(baseWinChance(r)).toBeCloseTo(0.5 * r, 12)
      expect(winChanceByPower(r)).toBeCloseTo(0.5 * r, 12) // 同大境界（d = 0）没有压制
    }
    expect('homeBias' in ATTRIBUTE_NUMBERS).toBe(false)
    expect(ATTRIBUTE_NUMBERS.winCurveK).toBe(1)
    expect(ATTRIBUTE_NUMBERS.realmSuppression).toBe(3)
  })

  it('这里不截断：下限 minWinChance 和上限 1 在加上抉择评级、宝物加成之后统一截断（见 winChanceWithAnswers）', () => {
    expect(winChanceByPower(0.01)).toBeLessThan(COMBAT.minWinChance)
    expect(winChanceByPower(100)).toBe(50)
    expect(COMBAT.maxWinChance).toBe(1)
    expect(winChanceByPower(0)).toBe(0)
    expect(winChanceByPower(Number.NaN)).toBe(0)
    expect(winChanceByPower(-1)).toBe(0)
  })

  it('同一大境界里（五段小境界）：高 1 / 2 / 3 个小境界约 42% / 35% / 30%；低 1 / 2 / 3 个约 59% / 71% / 84%；低 4 个（初期对圆满）正好 100%，开始直接胜利', () => {
    expect(winChanceByPower(r5(0, 1))).toBeCloseTo(0.5 / 2 ** (1 / 4), 10) // 0.4204
    expect(winChanceByPower(r5(0, 2))).toBeCloseTo(0.5 / 2 ** (2 / 4), 10) // 0.3536
    expect(winChanceByPower(r5(0, 3))).toBeCloseTo(0.5 / 2 ** (3 / 4), 10) // 0.2973
    expect(winChanceByPower(r5(1, 0))).toBeCloseTo(0.5 * 2 ** (1 / 4), 10) // 0.5946
    expect(winChanceByPower(r5(2, 0))).toBeCloseTo(0.5 * 2 ** (2 / 4), 10) // 0.7071
    expect(winChanceByPower(r5(3, 0))).toBeCloseTo(0.5 * 2 ** (3 / 4), 10) // 0.8409
    expect(winChanceByPower(r5(4, 0))).toBeGreaterThanOrEqual(1)
    expect(winChanceByPower(r5(4, 0))).toBeCloseTo(1, 12)
    // 炼体九段：一境对九境（低 8 个小境界）正好 100%，低 7 个约 92%
    const r9 = (a: number, b: number) => basePower(at('lianti', a)) / basePower(at('lianti', b))
    expect(winChanceByPower(r9(8, 0))).toBeCloseTo(1, 12)
    expect(winChanceByPower(r9(7, 0))).toBeCloseTo(0.5 * 2 ** (7 / 8), 10)
  })

  it('大境界压制：先按战力算基础胜率，再做除法；战力相同时对方高 1 个大境界约 16.7%、高 2 个约 5.6%，你高 1 个约 83.3%、高 2 个约 94.4%', () => {
    expect(winChanceByPower(1, -1)).toBeCloseTo(0.5 / 3, 12)
    expect(winChanceByPower(1, -2)).toBeCloseTo(0.5 / 9, 12)
    expect(winChanceByPower(1, 1)).toBeCloseTo(1 - 0.5 / 3, 12)
    expect(winChanceByPower(1, 2)).toBeCloseTo(1 - 0.5 / 9, 12)
    expect(winChanceByPower(1, -1)).toBeCloseTo(0.1667, 4)
    expect(winChanceByPower(1, -2)).toBeCloseTo(0.0556, 4)
    expect(winChanceByPower(1, 1)).toBeCloseTo(0.8333, 4)
    expect(winChanceByPower(1, 2)).toBeCloseTo(0.9444, 4)
    // 战力不同：先算 base = 0.5 r，再除以 3^|d|（对方高）；你高时 base < 1 让对方的胜率除以 3^d
    for (const r of [0.25, 0.85, 1.45, 1.9]) {
      const base = 0.5 * r
      expect(winChanceByPower(r, -1)).toBeCloseTo(base / 3, 12)
      expect(winChanceByPower(r, -2)).toBeCloseTo(base / 9, 12)
      expect(winChanceByPower(r, 1)).toBeCloseTo(1 - (1 - base) / 3, 12)
      expect(winChanceByPower(r, 3)).toBeCloseTo(1 - (1 - base) / 27, 12)
    }
    // 你高大境界且 base ≥ 1：不再改变（不会因为除法变小）
    expect(winChanceByPower(2, 1)).toBe(1)
    expect(winChanceByPower(3, 1)).toBe(1.5)
    expect(winChanceByPower(4, 2)).toBe(2)
    // 对方高大境界时 base ≥ 1 也照样除：r = 4 → 2 ÷ 3 = 66.7%；r = 8 → 4 ÷ 3 仍 ≥ 1
    expect(winChanceByPower(4, -1)).toBeCloseTo(2 / 3, 12)
    expect(winChanceByPower(8, -1)).toBeGreaterThanOrEqual(1)
    // 同一大境界 d = 0，没有任何压制，只看战力
    expect(winChanceByPower(0.7, 0)).toBe(baseWinChance(0.7))
    // base < 1 时在 d 变化的交界处连续：base 刚到 1 时你高大境界的 p 也是 1
    expect(winChanceByPower(1.999999, 1)).toBeCloseTo(1, 5)
  })

  it('realmGap = 主角大境界序号 − 敌人大境界序号；道境按大境界序号算', () => {
    expect(realmGap(at('lianti'), at('lianti', 8))).toBe(0)
    expect(realmGap(at('lianti'), at('xingchen'))).toBe(-1)
    expect(realmGap(at('tianren'), at('lianti'))).toBe(3)
    expect(realmGap(at('dao', 0, 9), at('shen'))).toBe(1)
    expect(() => realmGap(at('lianti'), at('nope'))).toThrow()
  })

  it('r 越大胜率越高（单调，不递减），除法不改变单调性', () => {
    for (const d of [-2, -1, 0, 1, 2]) {
      let prev = 0
      for (let r = 0.1; r < 6; r += 0.1) {
        const w = winChanceByPower(r, d)
        expect(w).toBeGreaterThanOrEqual(prev)
        prev = w
      }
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
    let st = g
    let wins = 0
    const n = 6000
    for (let i = 0; i < n; i++) {
      const r = resolveBattle(enemyPlan(), [], st)
      st = r.game
      if (r.outcome === 'win') wins++
    }
    return wins / n
  }

  it('典型胜率：战力相同、同大境界 50%；没有宝物打下一个大境界（r = 0.25，对方高一个大境界）约 4%，被下限截断到 5%', () => {
    expect(winChanceByPower(1)).toBe(0.5)
    expect(winChanceByPower(100 / 400, -1)).toBeCloseTo(0.125 / 3, 12)
    expect(winRate(player([]))).toBeLessThan(0.08)
  })

  it('同品级的属性实物撑不起越阶：战力只 +3.75，打下一个大境界胜率仍触底', () => {
    expect(winChanceByPower(103.75 / 400, -1)).toBeLessThan(COMBAT.minWinChance)
    expect(winRate(player([powerItem('lianti')]))).toBeLessThan(0.08)
  })

  it('有高 3 个大境界的属性实物（+240% 战力）：战力追到 340（r = 0.85，基础 42.5%），对方高一个大境界要除以 3，胜率约 14%', () => {
    const g = player([powerItem('tianren')])
    expect(playerPower(g)).toBeCloseTo(340, 9)
    const expected = winChanceByPower(340 / 400, -1)
    expect(expected).toBeCloseTo(0.425 / 3, 12)
    expect(expected).toBeGreaterThan(0.14)
    expect(expected).toBeLessThan(0.15)
    expect(winChanceByPower(340 / 400)).toBeCloseTo(0.425, 12) // 没有压制时是 42.5%
    expect(winRate(g)).toBeCloseTo(expected, 1)
    expect(winRate(g)).toBeGreaterThan(winRate(player([powerItem('lianti')])) + 0.04)
  })

  it('两件高 3 个大境界的实物（战力 580，r = 1.45）：基础 72.5%，除以 3 后约 24%', () => {
    const g = player([powerItem('tianren'), powerItem('tianren', 'b')])
    expect(playerPower(g)).toBeCloseTo(580, 9)
    expect(winChanceByPower(580 / 400, -1)).toBeCloseTo(0.725 / 3, 12)
    expect(winRate(g)).toBeCloseTo(winChanceByPower(580 / 400, -1), 1)
  })

  it('多件高品级实物叠加，战力更高、胜率更高', () => {
    const one = winRate(player([powerItem('tianren')]))
    const two = winRate(player([powerItem('tianren'), powerItem('tianren', 'b')]))
    expect(two).toBeGreaterThan(one)
  })

  it('敌人境界用 enemyRealmFor 算出，和上面手写的位置一致', () => {
    expect(enemyRealmFor(at('lianti', 8), 1)).toMatchObject({ realmId: 'xingchen', stage: 0 })
  })
})

describe('统一属性表 ATTRIBUTES', () => {
  const g = newGame('attr-table')

  it('只剩战力和运两项：每项写明 id、名称、是否计入战力、说明；战力计入，运不计入', () => {
    expect(ATTRIBUTES.map((a) => a.id)).toEqual(['power', 'luck'])
    for (const a of ATTRIBUTES) {
      expect(a.name.length).toBeGreaterThan(0)
      expect(a.desc.length).toBeGreaterThan(0)
      expect(a.inPower).toBe(a.id !== 'luck')
    }
    expect(ATTRIBUTES.find((a) => a.id === 'power')).toMatchObject({ name: '战力', inPower: true })
    expect(ATTRIBUTES.find((a) => a.id === 'luck')).toEqual({ id: 'luck', name: '运', inPower: false, desc: '遇机缘消耗，晋升、转运可增' })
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
    expect(LUCK).toEqual({ min: 0, max: 100, startRange: [40, 60], neutral: 50, stageGain: 3, realmGain: 10 })
    expect(g.luck).toBeGreaterThanOrEqual(LUCK.startRange[0])
    expect(g.luck).toBeLessThanOrEqual(LUCK.startRange[1])
    expect(playerAttributes({ ...g, luck: 0 }).total).toBe(playerAttributes({ ...g, luck: 100 }).total)
    expect(playerAttributes({ realm: g.realm, inventory: [] }).luck).toBe(50)
    const p = playerAttributes(g)
    expect(p.entries.find((e) => e.id === 'power')!.total).toBe(p.total)
  })

  it('来源明细：境界基础、机缘、属性实物、功法分开列出，加起来等于战力', () => {
    const tech = {
      id: 't1', name: '金钟罩', kind: '体修', description: '', grade: 'lianti', type: 'attribute' as const, effect: 'attrPower' as const,
      compatibility: 1, level: 4 as const, exp: 0, mounted: false, obtainedYear: 0,
    }
    const r = playerAttributes({ ...g, inventory: [powerItem('xingchen')], techniques: [tech], powerBonus: 1 })
    const power = r.entries.find((e) => e.id === 'power')!
    expect(power.sources.map((s) => s.kind)).toEqual(['realm', 'chance', 'item', 'technique'])
    expect(power.sources[0]!.value).toBe(100)
    expect(power.sources[1]!.value).toBe(1)
    expect(power.sources[2]!.value).toBeCloseTo(15, 9) // 400 × 0.0375
    expect(power.sources[3]!.value).toBeCloseTo(7.5, 9) // 100 × 0.075 × 圆满系数 1
    expect(power.sources.reduce((s, x) => s + x.value, 0)).toBeCloseTo(power.total, 9)
    expect(power.bonus).toBeCloseTo(23.5, 9)
    expect(attributeSourceText(power)).toBe('境界 100 · 机缘 +1 · 实物 +15 · 功法 +8')
    // 没有加成的只有境界一项
    const plain = playerAttributes(g).entries.find((e) => e.id === 'power')!
    expect(plain.sources.map((s) => s.kind)).toEqual(['realm'])
    expect(attributeSourceText(plain)).toBe('境界 100')
    // 运只有「本身」
    expect(attributeSourceText(r.entries.find((e) => e.id === 'luck')!)).toBe(`本身 ${g.luck}`)
  })
})

describe('迁移：四项属性合并成战力', () => {
  const old = (over: Record<string, unknown>) => ({ ...newGame('mig-power'), ...over }) as never

  it('旧物品和旧功法里的 attrAtk / attrDef / attrAgi / attrSpi 都改成 attrPower', () => {
    const items = (['attrAtk', 'attrDef', 'attrAgi', 'attrSpi'] as const).map((e, i) => ({ ...powerItem('lianti', `i${i}`), effect: e }))
    const techItem = { ...powerItem('lianti', 'ti'), effect: 'technique', techniqueEffect: 'attrDef' }
    const tech = { id: 't', name: '旧功法', kind: '心法', description: '', grade: 'lianti', type: 'attribute', effect: 'attrSpi', compatibility: 1, level: 2, exp: 0, mounted: false, obtainedYear: 0 }
    const up = upgradeSavedGame(old({ inventory: [...items, techItem, { ...powerItem('lianti', 'keep'), effect: 'combatWin' }], techniques: [tech] }))
    expect(up.inventory.slice(0, 4).map((i) => i.effect)).toEqual(['attrPower', 'attrPower', 'attrPower', 'attrPower'])
    expect(up.inventory[4]).toMatchObject({ effect: 'technique', techniqueEffect: 'attrPower' })
    expect(up.inventory[5]!.effect).toBe('combatWin')
    expect(up.techniques[0]!.effect).toBe('attrPower')
    // 旧属性实物的战力加成按新系数算
    expect(playerAttributes(up).bonus).toBeGreaterThan(0)
  })

  it('旧的 attrBonus 按原权重折算成 powerBonus（攻击 0.35 / 防御 0.25 / 身法 0.2 / 神识 0.2），四舍五入；旧字段去掉', () => {
    const up = upgradeSavedGame(old({ attrBonus: { atk: 3, def: 6, agi: 0, spi: 0 } }))
    expect(up.powerBonus).toBe(Math.round(3 * 0.35 + 6 * 0.25)) // 3
    expect('attrBonus' in up).toBe(false)
    expect(upgradeSavedGame(old({ attrBonus: { atk: 10, def: 10, agi: 10, spi: 10 } })).powerBonus).toBe(10)
    expect(upgradeSavedGame(old({ attrBonus: { atk: -4, def: Number.NaN } })).powerBonus).toBe(0)
  })

  it('没有旧字段补 0，已有 powerBonus 保留；新游戏为 0', () => {
    expect(newGame('x').powerBonus).toBe(0)
    expect(upgradeSavedGame(old({ powerBonus: undefined })).powerBonus).toBe(0)
    expect(upgradeSavedGame(old({ powerBonus: 7 })).powerBonus).toBe(7)
  })
})
