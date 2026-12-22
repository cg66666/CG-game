import { describe, expect, it } from 'vitest'
import { newGame, winChanceByPower, type GameState, type Item } from '../../game'
import { ageOf } from '../time'
import {
  activeArtifacts,
  applyBattleResult,
  artifactsPromptText,
  lootPromptText,
  planBattle,
  resolveBattle,
  type BattlePlan,
} from '.'

const art = (effect: Item['effect'], over: Partial<Item> = {}): Item => ({
  id: `a-${effect}`,
  name: '玄龟甲',
  kind: '甲胄',
  description: '龟甲所制',
  category: 'artifact',
  effect,
  grade: 'lianti',
  obtainedYear: 0,
  ...over,
})

const plan = (over: Partial<BattlePlan> = {}): BattlePlan => ({
  offset: 0,
  tier: 'equal',
  enemyRealm: { realmId: 'lianti', stage: 0, cultivation: 0 },
  enemyPower: 100,
  kind: '妖兽',
  terrain: '山林',
  element: '火',
  choices: [],
  hasLoot: false,
  ...over,
})

const freeChoice = { timed: false, timeLimitSeconds: null }
const timedChoice = { timed: true, timeLimitSeconds: 30 }
const mid = (): GameState => ({ ...newGame('art'), realm: { realmId: 'lianti', stage: 2, cultivation: 200 } })
const text = (events: { text: string }[]) => events.map((e) => e.text)

describe('战利品的类别与效果', () => {
  it('炼体品级的战利品只有消耗品（炼体境没有实物和功法）', () => {
    let g = newGame('lt')
    let lianti = 0
    for (let i = 0; i < 3000; i++) {
      const r = planBattle(g)
      g = r.game
      if (r.plan.lootGrade !== 'lianti') continue
      lianti++
      expect(r.plan.lootCategory).toBe('consumable')
    }
    expect(lianti).toBeGreaterThan(100)
  })

  it('planBattle 有战利品时掷出类别和效果，二者匹配；没有则都不存在', () => {
    // 用星辰境主角：战利品品级不低于主角，统计里不会混进只出消耗品的炼体品级
    let g: GameState = { ...newGame('cat'), realm: { realmId: 'xingchen', stage: 0, cultivation: 0 } }
    let consumable = 0
    let technique = 0
    let withLoot = 0
    const effects = new Set<string>()
    for (let i = 0; i < 6000; i++) {
      const r = planBattle(g)
      g = r.game
      const p = r.plan
      if (!p.lootGrade) {
        expect(p.lootCategory).toBeUndefined()
        expect(p.lootEffect).toBeUndefined()
        continue
      }
      withLoot++
      effects.add(p.lootEffect!)
      if (p.lootCategory === 'consumable') {
        consumable++
        expect(['exp', 'breakthrough', 'heal']).toContain(p.lootEffect)
      } else if (p.lootEffect === 'technique') {
        // 功法是实物里的一种：category 仍是 artifact，具体效果和适合度另外存
        technique++
        expect(p.lootCategory).toBe('artifact')
        expect(['combatWin', 'combatExp', 'combatGuard', 'meditationExp', 'attrPower']).toContain(p.lootTechniqueEffect)
        expect(p.lootCompatibility).toBeGreaterThanOrEqual(0.2)
        expect(p.lootCompatibility).toBeLessThanOrEqual(0.9)
      } else {
        expect(p.lootTechniqueEffect).toBeUndefined()
        expect(p.lootCompatibility).toBeUndefined()
        expect(['combatWin', 'combatExp', 'combatGuard', 'meditationExp', 'attrPower']).toContain(p.lootEffect)
      }
    }
    expect(effects.has('socialFavor')).toBe(false) // 交际模块接入前不掉
    expect(effects.size).toBe(9) // 3 种消耗品效果 + 4 种触发实物 + 1 种战力实物 + 功法
    // 消耗品 0.6；功法 0.4 × 0.15 = 0.06
    expect(consumable / withLoot).toBeGreaterThan(0.55)
    expect(consumable / withLoot).toBeLessThan(0.65)
    expect(technique / withLoot).toBeGreaterThan(0.04)
    expect(technique / withLoot).toBeLessThan(0.08)
  })

  it('lootPromptText：没有战利品是「无」，有则写明品级、类别、效果', () => {
    expect(lootPromptText(plan())).toBe('无')
    expect(lootPromptText(plan({ hasLoot: true, lootGrade: 'xingchen', lootCategory: 'artifact', lootEffect: 'combatWin' }))).toBe(
      '有，品级：星辰境，类别：实物，效果：战斗中有几率提高胜率',
    )
    expect(
      lootPromptText(plan({ hasLoot: true, lootGrade: 'xingchen', lootCategory: 'artifact', lootEffect: 'technique', lootTechniqueEffect: 'combatWin', lootCompatibility: 0.6 })),
    ).toBe('有，品级：星辰境，类别：实物·功法（被动型），效果：战斗中有几率提高胜率')
    expect(
      lootPromptText(plan({ hasLoot: true, lootGrade: 'xingchen', lootCategory: 'artifact', lootEffect: 'technique', lootTechniqueEffect: 'attrPower', lootCompatibility: 0.6 })),
    ).toBe('有，品级：星辰境，类别：实物·功法（属性型），效果：常驻提升战力')
    expect(lootPromptText(plan({ hasLoot: true, lootGrade: 'lianti', lootCategory: 'consumable', lootEffect: 'heal' }))).toBe(
      '有，品级：炼体境，类别：消耗品，效果：服用后下一次落败不必养伤',
    )
  })

  it('胜利时战利品带上类别和效果；逃遁和落败仍拿不到', () => {
    const loot = { name: '赤焰内丹', kind: '内丹', description: '隐隐发烫' }
    const p = plan({ hasLoot: true, lootGrade: 'xingchen', lootCategory: 'consumable', lootEffect: 'breakthrough' })
    const won = applyBattleResult(mid(), p, 'win', loot)
    expect(won.game.inventory[0]).toMatchObject({ ...loot, grade: 'xingchen', category: 'consumable', effect: 'breakthrough' })
    // 掉出功法：带上具体效果和适合度
    const tp = plan({ hasLoot: true, lootGrade: 'xingchen', lootCategory: 'artifact', lootEffect: 'technique', lootTechniqueEffect: 'attrPower', lootCompatibility: 0.7 })
    expect(applyBattleResult(mid(), tp, 'win', loot).game.inventory[0]).toMatchObject({
      category: 'artifact',
      effect: 'technique',
      techniqueEffect: 'attrPower',
      compatibility: 0.7,
    })
    expect(applyBattleResult(mid(), p, 'defeat', loot).game.inventory).toEqual([])
    expect(applyBattleResult(mid(), p, 'escape', loot).game.inventory).toEqual([])
  })
})

describe('战斗实物：combatWin', () => {
  const g = newGame('win') // 主角战力 100
  const base = winChanceByPower(1) // 战力相当、同大境界：正好 0.5
  const rate = (p: BattlePlan, answers: number[], triggered: Item[]) => {
    let state = g
    let wins = 0
    const n = 6000
    for (let i = 0; i < n; i++) {
      const r = resolveBattle(p, answers, state, triggered)
      state = r.game
      if (r.outcome === 'win') wins++
    }
    return wins / n
  }

  it('没有抉择：战力胜率 + 0.15 每件，叠加，上限 1', () => {
    const p = plan() // 战力相当
    expect(rate(p, [], [])).toBeCloseTo(base, 1)
    expect(rate(p, [], [art('combatWin')])).toBeCloseTo(base + 0.15, 1)
    expect(rate(p, [], [art('combatWin'), art('combatWin', { id: 'x' })])).toBeCloseTo(base + 0.3, 1)
    const many = Array.from({ length: 10 }, (_, i) => art('combatWin', { id: `m${i}` }))
    expect(rate(p, [], many)).toBe(1)
  })

  it('有选错：加成算进公式，仍受 [0.05, 1] 约束', () => {
    const p = plan({ choices: [freeChoice, freeChoice] })
    expect(rate(p, [4, 1], [])).toBeCloseTo(base - 0.1, 1)
    expect(rate(p, [4, 1], [art('combatWin')])).toBeCloseTo(base + 0.05, 1)
    const many = Array.from({ length: 10 }, (_, i) => art('combatWin', { id: `m${i}` }))
    expect(rate(p, [4, 1], many)).toBe(1)
  })

  it('对手战力更高且全对：也只是加胜率（0.125 + 0.15 + 0.15），会落败', () => {
    const p = plan({ enemyPower: 400, offset: 2, tier: 'muchStronger', choices: [timedChoice] })
    expect(rate(p, [4], [art('combatWin')])).toBeCloseTo(0.425, 1)
    let defeats = 0
    for (let i = 0; i < 200; i++) if (resolveBattle(p, [4], g, [art('combatWin')]).outcome === 'defeat') defeats++
    expect(defeats).toBeGreaterThan(50)
  })

  it('其他效果的实物不影响胜率', () => {
    expect(rate(plan(), [], [art('combatExp'), art('combatGuard')])).toBeCloseTo(base, 1)
  })
})

describe('战斗实物：combatExp 与 combatGuard', () => {
  const gained = (events: { text: string }[]) => Number(/修为 \+(\d+)/.exec(events.find((e) => e.text.startsWith('战斗胜利'))!.text)![1])

  it('combatExp 在胜利时经验 × (1 + 0.5 × 件数)，并有发动事件', () => {
    const base = gained(applyBattleResult(mid(), plan(), 'win').events)
    const one = applyBattleResult(mid(), plan(), 'win', undefined, [art('combatExp')])
    const two = applyBattleResult(mid(), plan(), 'win', undefined, [art('combatExp'), art('combatExp', { id: 'y' })])
    expect(Math.abs(gained(one.events) - base * 1.5)).toBeLessThanOrEqual(1)
    expect(Math.abs(gained(two.events) - base * 2)).toBeLessThanOrEqual(1)
    expect(text(one.events)).toContain('玄龟甲发动：多得修为')
  })

  it('combatGuard 在落败时不扣修为，有发动事件；胜利时不发动', () => {
    const d = applyBattleResult(mid(), plan(), 'defeat', undefined, [art('combatGuard')])
    expect(d.game.realm.cultivation).toBe(200)
    expect(text(d.events)).toContain('玄龟甲发动：护住修为')
    expect(text(d.events).some((t) => t.startsWith('落败负伤，修为未损，养伤'))).toBe(true)
    const w = applyBattleResult(mid(), plan(), 'win', undefined, [art('combatGuard')])
    expect(text(w.events).every((t) => !t.includes('发动'))).toBe(true)
    // 没有触发就照常扣修为
    expect(applyBattleResult(mid(), plan(), 'defeat').game.realm.cultivation).toBe(148)
  })

  it('combatExp 只在胜利时算数：落败不改变惩罚', () => {
    const d = applyBattleResult(mid(), plan(), 'defeat', undefined, [art('combatExp')])
    expect(d.game.realm.cultivation).toBe(148)
    expect(text(d.events).every((t) => !t.includes('发动'))).toBe(true)
  })

  it('activeArtifacts 与 artifactsPromptText：只列真正起作用的', () => {
    const all = [art('combatWin', { name: '赤焰符' }), art('combatExp', { name: '金丝囊' }), art('combatGuard')]
    expect(activeArtifacts(all, 'win').map((i) => i.name)).toEqual(['赤焰符', '金丝囊'])
    expect(activeArtifacts(all, 'defeat').map((i) => i.name)).toEqual(['赤焰符', '玄龟甲'])
    expect(activeArtifacts(all, 'escape').map((i) => i.name)).toEqual(['赤焰符'])
    expect(artifactsPromptText([], 'win')).toBe('（无）')
    expect(artifactsPromptText([art('combatGuard')], 'win')).toBe('（无）')
    expect(artifactsPromptText([art('combatGuard')], 'defeat')).toBe('玄龟甲：落败时护住修为')
    expect(artifactsPromptText(all, 'win').split('\n')).toHaveLength(2)
  })
})

describe('疗伤次数', () => {
  const healed = (n: number): GameState => ({ ...mid(), buffs: { breakthroughBonus: 0, healCharges: n } })

  it('落败时消耗一次，免于养伤：时间不动（战斗本身不耗时）', () => {
    const { game, events } = applyBattleResult(healed(2), plan(), 'defeat')
    expect(game.buffs.healCharges).toBe(1)
    expect(game.time).toEqual(healed(2).time)
    expect(game.realm.cultivation).toBe(148) // 修为照扣
    expect(text(events)).toContain('疗伤丹药生效，免于养伤')
    expect(text(events).some((t) => t.includes('养伤 '))).toBe(false)
  })

  it('没有落败就不消耗', () => {
    expect(applyBattleResult(healed(1), plan(), 'win').game.buffs.healCharges).toBe(1)
    expect(applyBattleResult(healed(1), plan(), 'escape').game.buffs.healCharges).toBe(1)
  })

  it('免于养伤能避免养伤导致的坐化', () => {
    const old: GameState = { ...healed(1), time: { year: 131, birthYear: -16 } } // 147 岁
    const r = applyBattleResult(old, plan(), 'defeat')
    expect(r.game.status).toBe('alive')
    expect(ageOf(r.game.time)).toBe(147) // 战斗不耗时，免于养伤后年龄不变
    expect(applyBattleResult({ ...old, buffs: { breakthroughBonus: 0, healCharges: 0 } }, plan(), 'defeat').game.status).toBe('dead')
  })

  it('和 combatGuard 同时：修为未损且免于养伤', () => {
    const r = applyBattleResult(healed(1), plan(), 'defeat', undefined, [art('combatGuard')])
    expect(r.game.realm.cultivation).toBe(200)
    expect(r.game.buffs.healCharges).toBe(0)
    expect(r.game.time).toEqual(healed(1).time)
  })
})
