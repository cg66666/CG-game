// 物品 / 功法的小境界（用户 2026-12-08 定，数值草稿）：强度位置、效果、修炼难度、掉落、价格、展示、旧数据兼容
import { describe, expect, it } from 'vitest'
import {
  ITEMS,
  TECHNIQUES,
  artifactTriggerChance,
  clampStage,
  describePendingItem,
  effectiveDelta,
  expToNextLevel,
  gradeBasePower,
  gradeDelta,
  gradeLabel,
  gradeStageCount,
  grantItem,
  itemPowerBonus,
  learnTechnique,
  newGame,
  realmFloorPower,
  rollItemStage,
  rollLootTraits,
  stageFraction,
  techniquePowerBonus,
  techniqueSuccessRate,
  techniqueTriggerChance,
  upgradeSavedGame,
  type GameState,
  type Item,
  type LegacyItem,
  type Technique,
} from '.'
import { lootPromptText, planBattle, type BattlePlan } from '../modules/combat'
import { ATTRIBUTE_NUMBERS, basePower } from '../modules/realm'
import { itemValue, rollGoodsItem, rollItemValue } from '../modules/trade'
import { hashSeed, nextRandom } from '../random'

const artifact = (over: Partial<Item> = {}): Item => ({
  id: 'a1',
  name: '测试宝物',
  kind: '玉佩',
  description: '用于测试',
  category: 'artifact',
  effect: 'combatWin',
  grade: 'xingchen',
  obtainedYear: 0,
  ...over,
})

const tech = (over: Partial<Technique> = {}): Technique => ({
  id: 't1',
  name: '青木诀',
  kind: '心法',
  description: '吐纳之法',
  grade: 'xingchen',
  type: 'passive',
  effect: 'combatWin',
  compatibility: 0.8,
  level: 1,
  exp: 0,
  mounted: false,
  obtainedYear: 0,
  ...over,
})

const xingchenGame = (): GameState => ({ ...newGame('stage'), realm: { realmId: 'xingchen', stage: 0, cultivation: 0 } })

describe('stageFraction / effectiveDelta', () => {
  it('小境界在大境界内的位置：stage /（小境界数 − 1），小境界数为 1 取 0，缺省按 0，越界截断', () => {
    expect(gradeStageCount('xingchen')).toBe(5)
    expect(gradeStageCount('riyue')).toBe(2)
    expect(gradeStageCount('lianti')).toBe(9)
    expect(gradeStageCount('dao')).toBe(1)
    expect(stageFraction('xingchen', 0)).toBe(0)
    expect(stageFraction('xingchen', 2)).toBe(0.5)
    expect(stageFraction('xingchen', 4)).toBe(1)
    expect(stageFraction('riyue', 1)).toBe(1)
    expect(stageFraction('lianti', 4)).toBe(0.5)
    expect(stageFraction('lianti', 8)).toBe(1)
    expect(stageFraction('dao', 3)).toBe(0)
    expect(stageFraction('xingchen')).toBe(0)
    expect(stageFraction('xingchen', 99)).toBe(1)
    expect(clampStage('xingchen', -3)).toBe(0)
    expect(clampStage('riyue', 7)).toBe(1)
  })

  it('有效品级差 = 大境界差 + stageWeight × stageFraction（只看物品自己的小境界）；缺 stage 等于 gradeDelta', () => {
    expect(ITEMS.stageWeight).toBe(0.5)
    expect(effectiveDelta('xingchen', 4, 'lianti')).toBe(1.5)
    expect(effectiveDelta('xingchen', 2, 'xingchen')).toBe(0.25)
    expect(effectiveDelta('lianti', 8, 'xingchen')).toBe(-0.5)
    expect(effectiveDelta('tianren', undefined, 'xingchen')).toBe(gradeDelta('tianren', 'xingchen'))
    expect(effectiveDelta('xingchen', 0, 'riyue')).toBe(-1)
  })
})

describe('gradeLabel', () => {
  it('有 stage 显示小境界全名，没有显示大境界名', () => {
    expect(gradeLabel('xingchen', 1)).toBe('星辰境中期')
    expect(gradeLabel('xingchen', 4)).toBe('星辰境圆满')
    expect(gradeLabel('lianti', 2)).toBe('炼体三境')
    expect(gradeLabel('riyue', 0)).toBe('月境')
    expect(gradeLabel('riyue', 1)).toBe('日境')
    expect(gradeLabel('xingchen')).toBe('星辰境')
    expect(gradeLabel('dao', 0)).toBe('道境')
    expect(gradeLabel('xingchen', 9)).toBe('星辰境圆满')
    expect(gradeLabel('nowhere', 1)).toBe('nowhere')
  })
})

describe('属性加成按小境界', () => {
  it('属性实物：basePower(品级位置) × attrItemRatio，同大境界圆满是初期的 2 倍；缺 stage 与原来一致；大境界低于主角仍失效', () => {
    const at = (stage?: number) => itemPowerBonus(artifact({ effect: 'attrPower', stage }), 'xingchen')
    expect(at(0)).toBeCloseTo(realmFloorPower('xingchen') * ATTRIBUTE_NUMBERS.attrItemRatio)
    expect(at(4)).toBeCloseTo(at(0) * 2)
    expect(at(2)).toBeCloseTo(basePower({ realmId: 'xingchen', stage: 2, cultivation: 0 }) * ATTRIBUTE_NUMBERS.attrItemRatio)
    expect(at(undefined)).toBe(at(0))
    expect(itemPowerBonus(artifact({ effect: 'attrPower', stage: 4 }), 'riyue')).toBe(0)
    expect(gradeBasePower('riyue', 1)).toBeCloseTo(realmFloorPower('riyue') * 2)
    expect(gradeBasePower('dao', 2)).toBe(realmFloorPower('dao'))
  })

  it('属性型功法：basePower(品级位置) × attrRatio × 层系数，圆满段是初期的 2 倍，永不失效；缺 stage 与原来一致', () => {
    const t = (stage?: number) => tech({ type: 'attribute', effect: 'attrPower', level: 4, grade: 'lianti', stage })
    const full = TECHNIQUES.attrRatio * TECHNIQUES.levelFactor[4]!
    expect(techniquePowerBonus(t(0))).toBeCloseTo(realmFloorPower('lianti') * full)
    expect(techniquePowerBonus(t(8))).toBeCloseTo(techniquePowerBonus(t(0)) * 2)
    expect(techniquePowerBonus(t(undefined))).toBe(techniquePowerBonus(t(0)))
  })
})

describe('触发概率与修炼难度随小境界单调变化', () => {
  it('实物触发概率：小境界越高越大（不超过上限）；同大境界初期 = 基础值；失效只看大境界', () => {
    const chances = [0, 1, 2, 3, 4].map((s) => artifactTriggerChance(artifact({ stage: s }), 'xingchen'))
    expect(chances[0]).toBeCloseTo(ITEMS.artifactBaseChance)
    for (let i = 1; i < chances.length; i++) expect(chances[i]!).toBeGreaterThan(chances[i - 1]!)
    expect(chances[4]).toBeCloseTo(ITEMS.artifactBaseChance + ITEMS.artifactChancePerRealm * 0.5)
    // 高出很多：全部封顶
    for (const s of [0, 2, 4]) expect(artifactTriggerChance(artifact({ grade: 'cangqiong', stage: s }), 'lianti')).toBe(ITEMS.artifactMaxChance)
    // 大境界低于主角：小境界再高也失效
    expect(artifactTriggerChance(artifact({ grade: 'lianti', stage: 8 }), 'xingchen')).toBe(0)
    // 缺 stage = 初期
    expect(artifactTriggerChance(artifact(), 'xingchen')).toBe(chances[0])
  })

  it('被动型功法触发概率：同样单调、不超过上限 × 层系数；大境界差 ≥ 2 仍失效', () => {
    const c = [0, 2, 4].map((s) => techniqueTriggerChance(tech({ stage: s, level: 4 }), 'xingchen'))
    expect(c[0]!).toBeLessThan(c[1]!)
    expect(c[1]!).toBeLessThan(c[2]!)
    expect(techniqueTriggerChance(tech({ grade: 'cangqiong', stage: 4, level: 4 }), 'lianti')).toBe(ITEMS.artifactMaxChance)
    expect(techniqueTriggerChance(tech({ grade: 'lianti', stage: 8, level: 4 }), 'riyue')).toBe(0)
    expect(techniqueTriggerChance(tech({ level: 4 }), 'xingchen')).toBe(c[0])
  })

  it('修炼成功率随小境界递减、升层经验递增；有效品级差不为正时就是适合度', () => {
    const rate = [0, 1, 2, 3, 4].map((s) => techniqueSuccessRate(tech({ stage: s }), 'xingchen'))
    expect(rate[0]).toBeCloseTo(0.8)
    for (let i = 1; i < rate.length; i++) expect(rate[i]!).toBeLessThan(rate[i - 1]!)
    expect(rate[4]).toBeCloseTo(0.8 * 0.5 ** 0.5)
    // 品级低一个大境界：小境界再高（−1 + 0.5 = −0.5）也是适合度
    expect(techniqueSuccessRate(tech({ grade: 'lianti', stage: 8 }), 'xingchen')).toBe(0.8)
    const need = [0, 1, 2, 3, 4].map((s) => expToNextLevel(tech({ stage: s, level: 3 }), 'xingchen'))
    expect(need[0]).toBe(TECHNIQUES.expPerLevel[3])
    for (let i = 1; i < need.length; i++) expect(need[i]!).toBeGreaterThanOrEqual(need[i - 1]!)
    expect(need[4]).toBe(Math.round(TECHNIQUES.expPerLevel[3]! * 2 ** 0.5))
    // 有效品级差为负：× 2^d，至少 1
    expect(expToNextLevel(tech({ grade: 'lianti', stage: 8, level: 3 }), 'xingchen')).toBe(Math.round(TECHNIQUES.expPerLevel[3]! * 2 ** -0.5))
    expect(expToNextLevel(tech({ grade: 'lianti', stage: 0, level: 0 }), 'shen')).toBe(1)
  })

  it('旧数据缺 stage 时数值与加小境界之前一致', () => {
    // 原公式：成功率 × 0.5^max(0,d)，经验 × 2^d，概率 min(0.2 + 0.1 × d, 0.8)
    expect(techniqueSuccessRate(tech({ grade: 'tianren' }), 'xingchen')).toBeCloseTo(0.8 * 0.25)
    expect(expToNextLevel(tech({ grade: 'tianren', level: 0 }), 'xingchen')).toBe(TECHNIQUES.expPerLevel[0]! * 4)
    expect(expToNextLevel(tech({ grade: 'lianti', level: 2 }), 'xingchen')).toBe(TECHNIQUES.expPerLevel[2]! / 2)
    expect(artifactTriggerChance(artifact({ grade: 'riyue' }), 'xingchen')).toBeCloseTo(0.3)
    expect(itemPowerBonus(artifact({ effect: 'attrPower', grade: 'riyue' }), 'xingchen')).toBe(realmFloorPower('riyue') * ATTRIBUTE_NUMBERS.attrItemRatio)
  })
})

describe('rollItemStage', () => {
  const sample = (grade: string, ref: { realmId: string; stage: number }, n = 20000): number[] => {
    const counts = new Array(gradeStageCount(grade)).fill(0) as number[]
    let rng = hashSeed(`stage|${grade}|${ref.realmId}|${ref.stage}`)
    for (let i = 0; i < n; i++) {
      const [s, next] = rollItemStage(rng, grade, ref)
      rng = next
      counts[s]!++
    }
    return counts.map((c) => c / n)
  }

  it('固定消耗一个随机数；结果在 [0, 小境界数 − 1]', () => {
    const rng = hashSeed('x')
    const [, next] = rollItemStage(rng, 'xingchen', { realmId: 'xingchen', stage: 2 })
    expect(next).toBe(nextRandom(rng)[1])
    const [s] = rollItemStage(rng, 'dao', { realmId: 'shen', stage: 0 })
    expect(s).toBe(0)
  })

  it('同大境界以参照的小境界为基准，按偏移权重分布', () => {
    const p = sample('xingchen', { realmId: 'xingchen', stage: 1 })
    const want = [0.2, 0.5, 0.2, 0.08, 0.02]
    want.forEach((w, i) => expect(Math.abs(p[i]! - w)).toBeLessThan(0.015))
  })

  it('品级更高以 0 为基准（−1 截断到 0）；品级更低以最高小境界为基准（向上截断）', () => {
    const higher = sample('xingchen', { realmId: 'lianti', stage: 8 })
    expect(Math.abs(higher[0]! - 0.7)).toBeLessThan(0.015)
    expect(Math.abs(higher[1]! - 0.2)).toBeLessThan(0.015)
    expect(Math.abs(higher[3]! - 0.02)).toBeLessThan(0.01)
    expect(higher[4]).toBe(0)
    const lower = sample('xingchen', { realmId: 'riyue', stage: 0 })
    expect(Math.abs(lower[4]! - 0.8)).toBeLessThan(0.015)
    expect(Math.abs(lower[3]! - 0.2)).toBeLessThan(0.015)
    expect(lower[0]! + lower[1]! + lower[2]!).toBe(0)
    // 只有两个小境界的日月境：更高品级时 0 占 0.7，1 占 0.3
    const riyue = sample('riyue', { realmId: 'xingchen', stage: 4 })
    expect(Math.abs(riyue[0]! - 0.7)).toBeLessThan(0.015)
    expect(Math.abs(riyue[1]! - 0.3)).toBeLessThan(0.015)
    // 同大境界参照在最高小境界：上偏移截断
    const top = sample('xingchen', { realmId: 'xingchen', stage: 4 })
    expect(Math.abs(top[4]! - 0.8)).toBeLessThan(0.015)
  })
})

describe('掉落、发放与展示', () => {
  it('rollLootTraits 给了参照时实物 / 功法带小境界，消耗品没有；grantItem 写进物品，参悟时复制到功法', () => {
    let sawArtifact = false
    let sawConsumable = false
    for (let seed = 1; seed < 200; seed++) {
      const [t] = rollLootTraits(hashSeed(`loot${seed}`), 'xingchen', { realmId: 'xingchen', stage: 2 })
      if (t.category === 'consumable') {
        sawConsumable = true
        expect(t.stage).toBeUndefined()
      } else {
        sawArtifact = true
        expect(t.stage).toBeGreaterThanOrEqual(0)
        expect(t.stage).toBeLessThanOrEqual(4)
      }
    }
    expect(sawArtifact && sawConsumable).toBe(true)
    // 不给参照：不掷小境界，随机数消耗和原来一样
    const [noRef] = rollLootTraits(hashSeed('loot1'), 'xingchen')
    expect(noRef.stage).toBeUndefined()

    const g = xingchenGame()
    const granted = grantItem(g, { grade: 'xingchen', stage: 3, category: 'artifact', effect: 'technique', techniqueEffect: 'combatWin', compatibility: 0.5 }, { name: '星诀', kind: '心法', description: '测试' })
    expect(granted.item.stage).toBe(3)
    const learned = learnTechnique(granted.game, granted.item.id)
    expect(learned.game.techniques[0]!.stage).toBe(3)
    const pill = grantItem(g, { grade: 'xingchen', stage: 3, category: 'consumable', effect: 'exp' }, { name: '丹', kind: '丹药', description: '测试' })
    expect(pill.item.stage).toBeUndefined()
  })

  it('提示词变量的品级写全名（消耗品只写大境界）', () => {
    expect(describePendingItem({ grade: 'xingchen', stage: 1, category: 'artifact', effect: 'combatWin' }).grade).toBe('星辰境中期')
    expect(describePendingItem({ grade: 'xingchen', category: 'consumable', effect: 'exp' }).grade).toBe('星辰境')
    const plan = { lootGrade: 'riyue', lootStage: 1, lootCategory: 'artifact', lootEffect: 'combatWin', hasLoot: true } as BattlePlan
    expect(lootPromptText(plan)).toContain('品级：日境')
  })

  it('战斗战利品：非消耗品的小境界存进 plan.lootStage（以敌人位置为参照），消耗品没有', () => {
    let saw = false
    for (let seed = 1; seed < 300 && !saw; seed++) {
      const g = { ...xingchenGame(), rng: hashSeed(`battle${seed}`) }
      const { plan } = planBattle(g)
      if (!plan.lootGrade) continue
      if (plan.lootCategory === 'consumable') expect(plan.lootStage).toBeUndefined()
      else {
        saw = true
        expect(plan.lootStage).toBeGreaterThanOrEqual(0)
        expect(plan.lootStage).toBeLessThan(gradeStageCount(plan.lootGrade))
      }
    }
    expect(saw).toBe(true)
  })
})

describe('价格', () => {
  it('非消耗品估值 × 2^stageFraction（圆满约是初期 2 倍），消耗品不变；缺 stage 与原来一致', () => {
    const rng = hashSeed('price')
    const art = { grade: 'xingchen', category: 'artifact', effect: 'combatWin' } as const
    const con = { grade: 'xingchen', category: 'consumable', effect: 'exp' } as const
    const v0 = Number(rollItemValue(rng, { ...art, stage: 0 })[0])
    const v4 = Number(rollItemValue(rng, { ...art, stage: 4 })[0])
    expect(v4 / v0).toBeGreaterThan(1.97)
    expect(v4 / v0).toBeLessThan(2.03)
    expect(rollItemValue(rng, art)[0]).toBe(rollItemValue(rng, { ...art, stage: 0 })[0])
    expect(rollItemValue(rng, { ...con, stage: 4 })[0]).toBe(rollItemValue(rng, con)[0])
    const old = artifact({ id: 'old' })
    expect(itemValue(old)).toBe(itemValue({ ...old, stage: 0 }))
  })

  it('交易货物给了参照时非消耗品带小境界，消耗品没有', () => {
    let saw = false
    for (let seed = 1; seed < 100; seed++) {
      const [p] = rollGoodsItem(hashSeed(`goods${seed}`), 'xingchen', { realmId: 'xingchen', stage: 0 })
      if (p.category === 'consumable') expect(p.stage).toBeUndefined()
      else {
        saw = true
        expect(p.stage).toBeGreaterThanOrEqual(0)
      }
    }
    expect(saw).toBe(true)
  })
})

describe('旧存档迁移', () => {
  it('缺 stage 的实物和功法补 0，消耗品不带', () => {
    const g = newGame('old')
    const old = {
      ...g,
      inventory: [
        { id: 'o1', name: '旧玉佩', kind: '玉佩', description: '旧', obtainedYear: 0, category: 'artifact', effect: 'combatWin', grade: 'xingchen' },
        { id: 'o2', name: '旧丹', kind: '丹药', description: '旧', obtainedYear: 0, category: 'consumable', effect: 'exp', grade: 'xingchen' },
        { id: 'o3', name: '新玉佩', kind: '玉佩', description: '新', obtainedYear: 0, category: 'artifact', effect: 'combatWin', grade: 'xingchen', stage: 3 },
      ] as LegacyItem[],
      techniques: [tech({ stage: undefined })],
    }
    delete (old.techniques[0] as { stage?: number }).stage
    const up = upgradeSavedGame(old)
    expect(up.inventory[0]!.stage).toBe(0)
    expect('stage' in up.inventory[1]!).toBe(false)
    expect(up.inventory[2]!.stage).toBe(3)
    expect(up.techniques[0]!.stage).toBe(0)
  })
})
