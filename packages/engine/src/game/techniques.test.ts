import { describe, expect, it } from 'vitest'
import {
  ITEMS,
  TECHNIQUES,
  artifactTriggerChance,
  isArtifactExpired,
  artifactEvent,
  expToNextLevel,
  isTechniqueExpired,
  learnTechnique,
  meditateYears,
  newGame,
  playerAttributes,
  rollPassives,
  rollTechniquePassives,
  rollTechniqueTraits,
  setTechniqueMounted,
  techniqueAttributeBonus,
  techniqueSuccessRate,
  techniqueTriggerChance,
  trainTechniques,
  upgradeSavedGame,
  useItem,
  type GameState,
  type Item,
  type Technique,
} from '.'
import { applyBattleResult, type BattlePlan } from '../modules/combat'
import { vergeLine } from '../modules/realm'
import { hashSeed } from '../random'

const tech = (over: Partial<Technique> = {}): Technique => ({
  id: 't1',
  name: '青木诀',
  kind: '心法',
  description: '吐纳之法',
  grade: 'lianti',
  type: 'passive',
  effect: 'combatWin',
  compatibility: 1, // 成功率 100%，逐年必成
  level: 0,
  exp: 0,
  mounted: true,
  obtainedYear: 0,
  ...over,
})

const withTech = (techs: Technique[], g: GameState = newGame('tech')): GameState => ({ ...g, techniques: techs })
const techOf = (g: GameState, id = 't1') => g.techniques.find((t) => t.id === id)!

/** 已攒的总经验（含已升过的层） */
const totalExp = (t: Technique, realmId = 'lianti'): number => {
  let sum = t.exp
  for (let l = 0; l < t.level; l++) sum += expToNextLevel({ level: l as Technique['level'], grade: t.grade }, realmId)
  return sum
}

const techItem = (over: Partial<Item> = {}): Item => ({
  id: 'ti1',
  name: '烈阳诀',
  kind: '心法',
  description: '至阳至刚',
  category: 'artifact',
  effect: 'technique',
  techniqueEffect: 'combatWin',
  grade: 'lianti',
  obtainedYear: 3,
  compatibility: 0.65,
  ...over,
})

// 主角在星辰境时用的游戏状态
const atRealm = (realmId: string, g: GameState = newGame('tech')): GameState => ({ ...g, realm: { realmId, stage: 0, cultivation: 0 } })

describe('适合度与掉落', () => {
  it('rollTechniqueTraits：适合度在范围内，同一个状态结果相同', () => {
    const seed = hashSeed('same')
    const a = rollTechniqueTraits(seed)
    const b = rollTechniqueTraits(seed)
    expect(a).toEqual(b)
    let rng = seed
    for (let i = 0; i < 500; i++) {
      const [t, next] = rollTechniqueTraits(rng)
      rng = next
      expect(t.compatibility).toBeGreaterThanOrEqual(TECHNIQUES.compatibilityRange[0])
      expect(t.compatibility).toBeLessThanOrEqual(TECHNIQUES.compatibilityRange[1])
    }
  })

  it('掉出功法时类型各约一半，效果按权重分布，类型与效果匹配', () => {
    let rng = hashSeed('dist')
    const n = 8000
    const effects: Record<string, number> = {}
    let passive = 0
    for (let i = 0; i < n; i++) {
      const [t, next] = rollTechniqueTraits(rng)
      rng = next
      effects[t.effect] = (effects[t.effect] ?? 0) + 1
      if (t.type === 'passive') {
        passive++
        expect(['combatWin', 'combatExp', 'combatGuard', 'meditationExp']).toContain(t.effect)
      } else {
        expect(['attrAtk', 'attrDef', 'attrAgi', 'attrSpi']).toContain(t.effect)
      }
    }
    expect(passive / n).toBeGreaterThan(0.47)
    expect(passive / n).toBeLessThan(0.53)
    // 被动型 0.5 × {0.3, 0.3, 0.2, 0.2}；属性型 0.5 × 0.25
    const frac = (k: string) => (effects[k] ?? 0) / n
    expect(frac('combatWin')).toBeGreaterThan(0.13)
    expect(frac('combatWin')).toBeLessThan(0.17)
    expect(frac('meditationExp')).toBeGreaterThan(0.08)
    expect(frac('meditationExp')).toBeLessThan(0.12)
    expect(frac('attrAtk')).toBeGreaterThan(0.105)
    expect(frac('attrAtk')).toBeLessThan(0.145)
  })

  it('消耗品权重不变；实物权重里功法占 0.15，合计仍为 1（功法约占战利品的 6%）', () => {
    const c = ITEMS.consumableEffectWeights
    expect(c).toEqual({ exp: 0.5, breakthrough: 0.3, heal: 0.2 })
    const a = ITEMS.artifactEffectWeights
    expect(a.technique).toBe(0.15)
    expect(Object.values(a).reduce((x, y) => x + y, 0)).toBeCloseTo(1, 10)
    expect(ITEMS.categoryWeights).toEqual({ consumable: 0.6, artifact: 0.4 })
  })
})

describe('成功率与所需经验', () => {
  it('同品级成功率就是适合度；品级每高一个大境界 × 0.5；低于主角不变', () => {
    const t = tech({ compatibility: 0.64, grade: 'lianti' })
    expect(techniqueSuccessRate(t, 'lianti')).toBeCloseTo(0.64)
    expect(techniqueSuccessRate({ ...t, grade: 'xingchen' }, 'lianti')).toBeCloseTo(0.32)
    expect(techniqueSuccessRate({ ...t, grade: 'riyue' }, 'lianti')).toBeCloseTo(0.16)
    expect(techniqueSuccessRate(t, 'xingchen')).toBeCloseTo(0.64)
  })

  it('所需经验：同品级 10/20/40/80；高一个大境界 × 2；低于主角 × 0.5，至少 1；圆满为 0', () => {
    const at = (level: Technique['level'], grade: string, realm: string) => expToNextLevel({ level, grade }, realm)
    expect([0, 1, 2, 3].map((l) => at(l as Technique['level'], 'lianti', 'lianti'))).toEqual([10, 20, 40, 80])
    expect(at(0, 'xingchen', 'lianti')).toBe(20)
    expect(at(1, 'riyue', 'lianti')).toBe(80)
    expect(at(0, 'lianti', 'xingchen')).toBe(5)
    expect(at(0, 'lianti', 'riyue')).toBe(3) // 10 × 0.25 = 2.5 → 3
    expect(at(0, 'lianti', 'rongtian')).toBe(1) // 至少 1
    expect(at(4, 'lianti', 'lianti')).toBe(0)
  })
})

describe('参悟与挂载', () => {
  it('learnTechnique：功法物品移进功法列表，未入门、经验 0、不挂载，适合度沿用物品', () => {
    const g: GameState = { ...newGame('learn'), inventory: [techItem()] }
    const r = learnTechnique(g, 'ti1')
    expect(r.game.inventory).toHaveLength(0)
    expect(r.game.techniques).toEqual([
      {
        id: 'ti1',
        name: '烈阳诀',
        kind: '心法',
        description: '至阳至刚',
        grade: 'lianti',
        type: 'passive',
        effect: 'combatWin',
        compatibility: 0.65,
        level: 0,
        exp: 0,
        mounted: false,
        obtainedYear: 3,
      },
    ])
    expect(r.events[0]!.text).toContain('《烈阳诀》')
    // 属性效果的功法是属性型
    const attr = learnTechnique({ ...g, inventory: [techItem({ techniqueEffect: 'attrDef' })] }, 'ti1')
    expect(attr.game.techniques[0]!.type).toBe('attribute')
  })

  it('不是功法或不在行囊里不能参悟；功法物品不能当消耗品使用', () => {
    const g: GameState = { ...newGame('x'), inventory: [techItem(), techItem({ id: 'c1', category: 'consumable', effect: 'exp' }), techItem({ id: 'a1', effect: 'combatWin' })] }
    expect(() => learnTechnique(g, 'nope')).toThrow('没有这件物品')
    expect(() => learnTechnique(g, 'c1')).toThrow('不是功法')
    expect(() => learnTechnique(g, 'a1')).toThrow('不是功法')
    expect(() => useItem(g, 'ti1')).toThrow('参悟')
  })

  it('最多挂载两部，满了再挂报错；卸下后可以换', () => {
    let g = withTech([tech({ id: 'a', mounted: false }), tech({ id: 'b', mounted: false }), tech({ id: 'c', mounted: false })])
    g = setTechniqueMounted(g, 'a', true).game
    g = setTechniqueMounted(g, 'b', true).game
    expect(() => setTechniqueMounted(g, 'c', true)).toThrow('最多')
    g = setTechniqueMounted(g, 'a', false).game
    g = setTechniqueMounted(g, 'c', true).game
    expect(g.techniques.filter((t) => t.mounted).map((t) => t.id)).toEqual(['b', 'c'])
    expect(() => setTechniqueMounted(g, 'zzz', true)).toThrow('没有这部功法')
  })

  it('圆满的功法不能挂载', () => {
    const g = withTech([tech({ level: 4, mounted: false })])
    expect(() => setTechniqueMounted(g, 't1', true)).toThrow('圆满')
  })
})

describe('trainTechniques 逐年修炼', () => {
  it('成功率 100% 时每年 +1 经验；够了升层，事件写经验与层名', () => {
    const r = trainTechniques(withTech([tech()]), 10)
    expect(techOf(r.game)).toMatchObject({ level: 1, exp: 0 })
    expect(r.events.map((e) => e.text)).toEqual(['《青木诀》参悟有得，经验 +10', '《青木诀》修炼至入门'])
  })

  it('没挂载、年数为 0 都不修炼，也不动随机数', () => {
    const g = withTech([tech({ mounted: false })])
    expect(trainTechniques(g, 50).game).toBe(g)
    const g2 = withTech([tech()])
    expect(trainTechniques(g2, 0).game).toBe(g2)
  })

  it('升层后剩余经验带入下一层；一次可连升多层', () => {
    // 入门（需 20）已攒 15，再修 10 年：25 → 小成，剩 5 带入
    let r = trainTechniques(withTech([tech({ level: 1, exp: 15 })]), 10)
    expect(techOf(r.game)).toMatchObject({ level: 2, exp: 5 })
    // 从未入门修 35 年：10 → 入门，20 → 小成，剩 5
    r = trainTechniques(withTech([tech()]), 35)
    expect(techOf(r.game)).toMatchObject({ level: 2, exp: 5 })
    expect(r.events.map((e) => e.text)).toContain('《青木诀》修炼至小成')
  })

  it('到圆满停止并自动卸下，多出来的经验作废', () => {
    const r = trainTechniques(withTech([tech()]), 500)
    expect(techOf(r.game)).toMatchObject({ level: 4, exp: 0, mounted: false })
    const texts = r.events.map((e) => e.text)
    expect(texts).toContain('《青木诀》修炼至圆满')
    expect(texts[texts.length - 1]).toContain('自动卸下')
    // 圆满后再修也不变
    expect(trainTechniques(r.game, 100).game).toBe(r.game)
  })

  it('品级压制后成功率变低：高品级的升层更慢', () => {
    // 星辰境功法、主角炼体境：成功率 0.5 × 0.5 = 0.25，入门需 20 点
    const g = withTech([tech({ grade: 'xingchen', compatibility: 0.5 })])
    let total = 0
    let seed = g
    const trials = 150
    for (let i = 0; i < trials; i++) {
      seed = { ...seed, rng: hashSeed(`s${i}`) }
      total += totalExp(techOf(trainTechniques(seed, 40).game))
    }
    expect(total / trials).toBeGreaterThan(8) // 期望 40 × 0.25 = 10
    expect(total / trials).toBeLessThan(12)
  })

  it('同一个种子结果相同；两部功法各自独立掷骰', () => {
    const g = withTech([tech({ id: 'a', compatibility: 0.5 }), tech({ id: 'b', compatibility: 0.5 })], { ...newGame('twin'), rng: 12345 })
    const r1 = trainTechniques(g, 60)
    const r2 = trainTechniques(g, 60)
    expect(r1.game).toEqual(r2.game)
    expect(r1.game.rng).not.toBe(g.rng)
  })

  it('年数超过上限时用二项分布的正态近似：期望值附近，不超过年数', () => {
    expect(TECHNIQUES.exactYearsCap).toBeLessThan(5000)
    // 成功率 0.5 × 0.5 = 25%，5000 年远超升到圆满所需的 300 点，近似也稳稳到圆满
    expect(totalExp(techOf(trainTechniques(withTech([tech({ grade: 'xingchen' })]), 5000).game))).toBe(0 + 300) // 圆满：20+40+80+160
    // 成功率 10%，1000 年：期望 100 点
    let sum = 0
    const trials = 100
    for (let i = 0; i < trials; i++) {
      const g = withTech([tech({ compatibility: 0.1 })], { ...newGame('big'), rng: hashSeed(`b${i}`) })
      const t = techOf(trainTechniques(g, 1000).game)
      sum += t.level >= 4 ? 150 : totalExp(t)
    }
    expect(sum / trials).toBeGreaterThan(90)
    expect(sum / trials).toBeLessThan(110)
  })
})

describe('打坐、游历、战斗中的修炼', () => {
  it('打坐会修炼挂载的功法；挂载前后修为增长完全一样', () => {
    // 星辰境（打坐每年 80，远不到临破线），炼体品级的功法入门只需 5 点、小成 10 点
    const base = atRealm('xingchen', newGame('med'))
    const bare = meditateYears(base, 10)
    const mounted = meditateYears(withTech([tech()], base), 10)
    expect(mounted.game.realm).toEqual(bare.game.realm)
    expect(mounted.game.time).toEqual(bare.game.time)
    expect(techOf(mounted.game)).toMatchObject({ level: 1, exp: 5 })
    expect(mounted.events.some((e) => e.text.includes('参悟有得'))).toBe(true)
    // 没挂载的不修炼
    const idle = meditateYears(withTech([tech({ mounted: false })], base), 10)
    expect(techOf(idle.game)).toMatchObject({ level: 0, exp: 0 })
  })

  it('打坐速度为 0、只过时间的境界也修炼', () => {
    const g = withTech([tech({ grade: 'lunhui' })], atRealm('lunhui'))
    const r = meditateYears(g, 5)
    expect(r.game.realm.cultivation).toBe(0)
    expect(techOf(r.game).exp).toBe(5)
  })

  it('临破线已到、打坐不花时间时不修炼', () => {
    const base = newGame('verge')
    const g = withTech([tech()], { ...base, realm: { realmId: 'lianti', stage: 0, cultivation: vergeLine({ realmId: 'lianti', stage: 0, cultivation: 0 }) } })
    const r = meditateYears(g, 10)
    expect(r.game.time).toEqual(g.time)
    expect(techOf(r.game)).toMatchObject({ level: 0, exp: 0 })
  })

  it('战斗结算（含养伤）不修炼', () => {
    const g = withTech([tech()], { ...newGame('fight'), realm: { realmId: 'lianti', stage: 2, cultivation: 200 } })
    for (const outcome of ['win', 'defeat', 'escape'] as const) {
      const plan: BattlePlan = { offset: 0, tier: 'equal', enemyRealm: g.realm, enemyPower: 100, kind: '妖兽', terrain: '山林', element: '火', choices: [], hasLoot: false }
      const r = applyBattleResult(g, plan, outcome)
      expect(techOf(r.game)).toMatchObject({ level: 0, exp: 0, mounted: true })
    }
  })
})

describe('属性型功法', () => {
  it('按层加成：基础值 × 0.3 × 层系数；未入门没有加成；与是否挂载无关', () => {
    const bonusAt = (level: Technique['level'], over: Partial<Technique> = {}) =>
      playerAttributes(withTech([tech({ type: 'attribute', effect: 'attrAtk', level, mounted: false, ...over })])).bonus
    expect(bonusAt(0).atk).toBe(0)
    // 炼体第一个小境界基础值 100：100 × 0.3 = 30
    expect(bonusAt(1).atk).toBeCloseTo(15)
    expect(bonusAt(2).atk).toBeCloseTo(21)
    expect(bonusAt(3).atk).toBeCloseTo(25.5)
    expect(bonusAt(4).atk).toBeCloseTo(30)
    expect(bonusAt(4).def).toBe(0)
    // 星辰境（400）的功法
    expect(bonusAt(4, { grade: 'xingchen' }).atk).toBeCloseTo(120)
    expect(bonusAt(4, { effect: 'attrSpi' }).spi).toBeCloseTo(30)
  })

  it('永不失效：主角远高于品级也照样有加成', () => {
    const t = tech({ type: 'attribute', effect: 'attrDef', level: 4, mounted: false })
    expect(isTechniqueExpired(t, 'tianren')).toBe(false)
    expect(techniqueAttributeBonus(t)?.value).toBeCloseTo(30)
    expect(playerAttributes(atRealm('tianren', withTech([t]))).bonus.def).toBeCloseTo(30)
  })
})

describe('被动型功法', () => {
  it('触发概率 = 实物的触发概率 × 层系数；品级高出加概率，有上限', () => {
    const at = (level: Technique['level'], grade = 'lianti', realm = 'lianti') => techniqueTriggerChance(tech({ level, grade }), realm)
    expect(at(0)).toBe(0)
    expect(at(1)).toBeCloseTo(0.2 * 0.5)
    expect(at(2)).toBeCloseTo(0.2 * 0.7)
    expect(at(3)).toBeCloseTo(0.2 * 0.85)
    expect(at(4)).toBeCloseTo(0.2)
    expect(at(4, 'xingchen')).toBeCloseTo(0.3)
    expect(at(4, 'tianren')).toBeCloseTo(0.5) // 0.2 + 0.1 × 3
    expect(at(4, 'chuangshi')).toBeCloseTo(0.8) // 上限
    // 属性型不触发
    expect(techniqueTriggerChance(tech({ type: 'attribute', effect: 'attrAtk', level: 4 }), 'lianti')).toBe(0)
  })

  it('品级比主角低两个大境界及以上失效；差一个还有效（按同品级算）；与挂载无关', () => {
    const t = tech({ level: 4, mounted: false })
    expect(isTechniqueExpired(t, 'xingchen')).toBe(false)
    expect(techniqueTriggerChance(t, 'xingchen')).toBeCloseTo(0.2)
    expect(isTechniqueExpired(t, 'riyue')).toBe(true)
    expect(techniqueTriggerChance(t, 'riyue')).toBe(0)
    expect(isTechniqueExpired({ ...t, grade: 'riyue' }, 'tianren')).toBe(false) // 序号 4 − 3 = 1
    expect(isTechniqueExpired({ ...t, grade: 'xingchen' }, 'tianren')).toBe(true) // 4 − 2 = 2
  })

  it('rollTechniquePassives：只掷对应模块、已入门、未失效的功法；触发频率符合概率', () => {
    const g = withTech(
      [
        tech({ id: 'w', effect: 'combatWin', level: 4, mounted: false }),
        tech({ id: 'm', effect: 'meditationExp', level: 4, mounted: false }),
        tech({ id: 'z', effect: 'combatExp', level: 0 }),
      ],
      newGame('roll'),
    )
    let cur = g
    let wins = 0
    const n = 3000
    for (let i = 0; i < n; i++) {
      const r = rollTechniquePassives(cur, 'combat')
      cur = r.game
      expect(r.triggered.every((x) => x.source === 'technique' && x.effect === 'combatWin')).toBe(true)
      wins += r.triggered.length
    }
    expect(wins / n).toBeGreaterThan(0.17)
    expect(wins / n).toBeLessThan(0.23)
    // 失效的不掷骰、不动随机数
    const old = atRealm('riyue', g)
    expect(rollTechniquePassives(old, 'combat').game).toBe(old)
  })

  it('rollPassives 同时掷实物和功法，触发列表能区分来源；事件文字不同', () => {
    const art: Item = { id: 'a1', name: '玄龟甲', kind: '甲胄', description: '龟甲', category: 'artifact', effect: 'combatWin', grade: 'lianti', obtainedYear: 0 }
    // 把触发概率拉满：高品级
    const g: GameState = {
      ...withTech([tech({ id: 'w', grade: 'chuangshi', effect: 'combatWin', level: 4, mounted: false })]),
      inventory: [{ ...art, grade: 'chuangshi' }],
    }
    let seen: Set<string> = new Set()
    let cur = g
    for (let i = 0; i < 40; i++) {
      const r = rollPassives(cur, 'combat')
      cur = r.game
      for (const t of r.triggered) seen.add(t.source ?? 'artifact')
    }
    expect(seen).toEqual(new Set(['artifact', 'technique']))
    expect(artifactEvent({ name: '青木诀', effect: 'combatWin', source: 'technique' })).toBe('《青木诀》运转：提高胜算')
    expect(artifactEvent({ name: '玄龟甲', effect: 'combatWin' })).toBe('玄龟甲发动：提高胜算')
  })
})

describe('未参悟的功法物品', () => {
  it('留在行囊里不触发、不加属性、不算失效', () => {
    const g: GameState = { ...newGame('unlearned'), inventory: [techItem({ techniqueEffect: 'attrAtk' }), techItem({ id: 'ti2', techniqueEffect: 'combatWin', grade: 'chuangshi' })] }
    expect(playerAttributes(g).bonus).toEqual({ atk: 0, def: 0, agi: 0, spi: 0 })
    expect(rollPassives(g, 'combat').triggered).toEqual([])
    expect(rollPassives(g, 'combat').game).toBe(g)
    expect(artifactTriggerChance(g.inventory[1]!, 'lianti')).toBe(0)
    expect(isArtifactExpired(g.inventory[0]!, 'tianren')).toBe(false)
  })
})

describe('迁移', () => {
  it('新游戏没有功法；旧存档没有 techniques 补成空；已有的原样保留', () => {
    expect(newGame('n').techniques).toEqual([])
    const { techniques: _drop, ...old } = newGame('old')
    expect(upgradeSavedGame(old).techniques).toEqual([])
    const kept = upgradeSavedGame({ ...old, techniques: [tech()] })
    expect(kept.techniques).toEqual([tech()])
    // 坏结构当作没有
    expect(upgradeSavedGame({ ...old, techniques: 'oops' as unknown as Technique[] }).techniques).toEqual([])
  })
})
