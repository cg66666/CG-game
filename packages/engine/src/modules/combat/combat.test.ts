import { describe, expect, it } from 'vitest'
import { basePower, newGame, realmGap, winChanceByPower, type GameState } from '../../game'
import { nextRandom } from '../../random'
import { ageOf } from '../time'
import { REALMS, getRealm, stageCount, type RealmState } from '../realm'
import { modules } from '..'
import { ModuleRegistry } from '../../registry'
import {
  COMBAT,
  ELEMENTS,
  TERRAINS,
  enemyKindText,
  enemyRealmVars,
  applyBattleResult,
  bestOption,
  choiceSchema,
  choiceSchemaFor,
  combatModule,
  enemyRealmFor,
  enemySchema,
  enemySchemaFor,
  injuryYears,
  planBattle,
  ESCAPE_CHOICE_TEXT,
  OUTCOME_LABELS,
  activeEscapeChance,
  autoEscapeChance,
  resolveBattle,
  rollActiveEscape,
  rewardRatioFor,
  rollLootGrade,
  tierOfOffset,
  winChanceWithAnswers,
  timeoutAnswer,
  type BattlePlan,
} from '.'
import { parsePrompt } from '../../prompts'
import { socialPromptFingerprint } from '../social/sync'
import enemyMd from './prompts/enemy.md?raw'

const realmAt = (realmId: string, stage: number, cultivation = 0): RealmState => ({ realmId, stage, cultivation })

const withRealm = (g: GameState, realm: RealmState): GameState => ({ ...g, realm })

/** 默认：敌人和主角同在炼体一境，战力恰好等于主角的基础战力 100 */
const plan = (over: Partial<BattlePlan> = {}): BattlePlan => ({
  offset: 0,
  tier: 'equal',
  enemyRealm: realmAt('lianti', 0),
  enemyPower: 100,
  kind: '妖兽',
  terrain: '山林',
  element: '火',
  choices: [],
  hasLoot: false,
  ...over,
})

const timedChoice = { timed: true, timeLimitSeconds: 30 }
const freeChoice = { timed: false, timeLimitSeconds: null }

describe('词库与配置', () => {
  it('词库数量够用', () => {
    expect(TERRAINS.length).toBeGreaterThanOrEqual(10)
    expect(ELEMENTS).toHaveLength(10)
  })

  it('概率配置合法', () => {
    expect(COMBAT.choiceCountWeights).toHaveLength(3)
    expect(COMBAT.choiceCountWeights.reduce((a, b) => a + b, 0)).toBeCloseTo(1)
    expect(COMBAT.offsetWeights.reduce((a, w) => a + w.weight, 0)).toBeCloseTo(1)
    expect(COMBAT.offsetWeights.map((w) => w.offset)).toEqual([-1, 0, 1, 2, 3])
  })

  it('偏移分档：小于 0 弱于，0 相当于，1 强于，2 及以上远强于', () => {
    expect(tierOfOffset(-1)).toBe('weaker')
    expect(tierOfOffset(0)).toBe('equal')
    expect(tierOfOffset(1)).toBe('stronger')
    expect(tierOfOffset(2)).toBe('muchStronger')
    expect(tierOfOffset(3)).toBe('muchStronger')
  })

  it('胜利经验比例按偏移：0.1 / 0.2 / 0.35 / 0.5 / 0.7，超出取最近一档', () => {
    expect([-1, 0, 1, 2, 3].map(rewardRatioFor)).toEqual([0.1, 0.2, 0.35, 0.5, 0.7])
    expect(rewardRatioFor(-5)).toBe(0.1)
    expect(rewardRatioFor(9)).toBe(0.7)
  })
})

describe('enemyRealmFor 敌人境界（按小境界偏移）', () => {
  it('偏移 0 = 同一位置，修为记 0', () => {
    expect(enemyRealmFor(realmAt('lianti', 3, 50), 0)).toEqual(realmAt('lianti', 3, 0))
  })

  it('负偏移：低一个小境界；第一个小境界落到上一大境界的最后一个；炼体一境不变', () => {
    expect(enemyRealmFor(realmAt('xingchen', 2), -1)).toEqual(realmAt('xingchen', 1))
    expect(enemyRealmFor(realmAt('xingchen', 0), -1)).toEqual(realmAt('lianti', 8))
    expect(enemyRealmFor(realmAt('riyue', 0), -1)).toEqual(realmAt('xingchen', 4))
    expect(enemyRealmFor(realmAt('lianti', 0), -1)).toEqual(realmAt('lianti', 0))
    expect(enemyRealmFor(realmAt('xingchen', 1), -3)).toEqual(realmAt('lianti', 7))
  })

  it('正偏移：高 1–3 个小境界；最后一个小境界进入下一大境界的第一个', () => {
    expect(enemyRealmFor(realmAt('lianti', 3), 1)).toEqual(realmAt('lianti', 4))
    expect(enemyRealmFor(realmAt('lianti', 3), 3)).toEqual(realmAt('lianti', 6))
    expect(enemyRealmFor(realmAt('lianti', 8), 1)).toEqual(realmAt('xingchen', 0))
    expect(enemyRealmFor(realmAt('lianti', 8), 2)).toEqual(realmAt('xingchen', 1))
    expect(enemyRealmFor(realmAt('lianti', 7), 3)).toEqual(realmAt('xingchen', 1))
    expect(enemyRealmFor(realmAt('xingchen', 4), 2)).toEqual(realmAt('riyue', 1))
    expect(enemyRealmFor(realmAt('riyue', 1), 1)).toEqual(realmAt('tianren', 0))
  })

  it('到顶就停住：创世圆满不变，接近顶端只走到顶', () => {
    expect(enemyRealmFor(realmAt('chuangshi', 4), 1)).toEqual(realmAt('chuangshi', 4))
    expect(enemyRealmFor(realmAt('chuangshi', 3), 3)).toEqual(realmAt('chuangshi', 4))
  })

  it('道境沿用主角的步数；越过道境边界时补步数', () => {
    const dao: RealmState = { realmId: 'dao', stage: 3, cultivation: 10, daoSteps: 7 }
    expect(enemyRealmFor(dao, 0)).toEqual({ realmId: 'dao', stage: 3, cultivation: 0, daoSteps: 7 })
    expect(enemyRealmFor(dao, 1)).toEqual({ realmId: 'dao', stage: 4, cultivation: 0, daoSteps: 7 })
    expect(enemyRealmFor(dao, 3)).toEqual({ realmId: 'dao', stage: 6, cultivation: 0, daoSteps: 7 })
    expect(enemyRealmFor({ ...dao, stage: 0 }, -1)).toEqual(realmAt('shen', 4))
    expect(enemyRealmFor({ ...dao, stage: 6 }, 1).realmId).toBe('daowuya')
    const intoDao = enemyRealmFor(realmAt('shen', 4), 1)
    expect(intoDao.realmId).toBe('dao')
    expect(() => stageCount(intoDao)).not.toThrow()
    const fromDao = enemyRealmFor(realmAt('daowuya', 0), -1)
    expect(fromDao.realmId).toBe('dao')
    expect(fromDao.stage).toBe(stageCount(fromDao) - 1)
  })

  it('所有境界所有位置、所有偏移都能算出有效的敌人境界', () => {
    for (const r of REALMS) {
      const n = r.flags.dynamicSteps ? 9 : Math.max(1, r.stages.length)
      for (let s = 0; s < n; s++) {
        const p: RealmState = { realmId: r.id, stage: s, cultivation: 0 }
        if (r.flags.dynamicSteps) p.daoSteps = 9
        for (const offset of [-1, 0, 1, 2, 3]) {
          const e = enemyRealmFor(p, offset)
          expect(getRealm(e.realmId)).toBeDefined()
          expect(e.stage).toBeLessThan(stageCount(e))
          expect(() => basePower(e)).not.toThrow()
        }
      }
    }
  })
})

describe('planBattle', () => {
  it('同一个种子结果相同，且更新 rng', () => {
    const a = planBattle(newGame('seed-x'))
    const b = planBattle(newGame('seed-x'))
    expect(a.plan).toEqual(b.plan)
    expect(a.game.rng).toBe(b.game.rng)
    expect(a.game.rng).not.toBe(newGame('seed-x').rng)
  })

  it('不修改传入状态，灵感词都来自词库，敌人境界和战力与偏移一致', () => {
    const g = newGame('seed-y')
    const snap = JSON.stringify(g)
    for (let i = 0; i < 200; i++) {
      const { plan: p } = planBattle({ ...g, rng: i * 7919 + 1 })
      expect(p.kind).toBe(p.human ? '修士' : '异类')
      expect(TERRAINS).toContain(p.terrain)
      expect(ELEMENTS).toContain(p.element)
      expect(p.choices.length).toBeLessThanOrEqual(2)
      for (const c of p.choices) {
        expect(c.timeLimitSeconds).toBe(c.timed ? COMBAT.timeLimitSeconds : null)
      }
      expect([-1, 0, 1, 2, 3]).toContain(p.offset)
      expect(p.tier).toBe(tierOfOffset(p.offset))
      expect(p.enemyRealm).toEqual(enemyRealmFor(g.realm, p.offset))
      const base = basePower(p.enemyRealm)
      expect(p.enemyPower).toBeGreaterThanOrEqual(base * 0.9)
      expect(p.enemyPower).toBeLessThanOrEqual(base * 1.1)
    }
    expect(JSON.stringify(g)).toBe(snap)
  })

  it('偏移的分布大致符合权重：-1 约 25%，0 约 40%，1 约 20%，2 约 10%，3 约 5%', () => {
    // 用星辰境初期的主角：前后都有空间，-1 和 +3 不会被截断
    let g = withRealm(newGame('dist'), realmAt('xingchen', 1))
    const n = 8000
    const counts: Record<number, number> = { [-1]: 0, 0: 0, 1: 0, 2: 0, 3: 0 }
    for (let i = 0; i < n; i++) {
      const r = planBattle(g)
      g = r.game
      counts[r.plan.offset]!++
    }
    for (const { offset, weight } of COMBAT.offsetWeights) {
      expect(Math.abs(counts[offset]! / n - weight)).toBeLessThan(0.025)
    }
    expect(counts[3]!).toBeLessThan(counts[2]!)
    expect(counts[2]!).toBeLessThan(counts[1]!)
  })

  it('修士的比例约等于 humanChance；指定 kind 就是人，随机数消耗不变', () => {
    let g = newGame('human')
    const n = 4000
    let humans = 0
    for (let i = 0; i < n; i++) {
      const r = planBattle(g)
      if (r.plan.human) humans++
      const known = planBattle(g, { kind: '行商' })
      expect(known.plan).toMatchObject({ kind: '行商', human: true })
      expect(known.game.rng).toBe(r.game.rng)
      g = r.game
    }
    expect(Math.abs(humans / n - COMBAT.humanChance)).toBeLessThan(0.025)
  })

  it('提示词的大类说明与敌人境界变量', () => {
    expect(enemyKindText(plan({ kind: '修士', human: true }))).toContain('修士（人）')
    expect(enemyKindText(plan({ kind: '异类', human: false }))).toContain('异类（不是人）')
    expect(enemyKindText(plan({ kind: '散修', human: true }))).toBe('散修')
    for (const realm of REALMS) {
      const vars = enemyRealmVars(plan({ enemyRealm: realmAt(realm.id, 0) }))
      expect(vars.enemyRealmDescription).toBe(realm.description)
      expect(vars.mapLayer).toBeTruthy()
      expect(vars.mapSpan).toBeTruthy()
    }
  })

  it('enemy.md 的指纹与境界、地图层级数据一致', () => {
    const now = socialPromptFingerprint()
    expect(
      parsePrompt(enemyMd).meta.synced,
      `境界或地图层级数据改过了：请重读并按需改写 modules/combat/prompts/enemy.md，再把它的 synced 改成 "${now}"`,
    ).toBe(now)
  })

  it('死亡后不能再出战', () => {
    expect(() => planBattle({ ...newGame('a'), status: 'dead' })).toThrow()
  })
})

describe('resolveBattle（按战力）', () => {
  // 主角：炼体一境，基础属性四项都是 100，战力 100
  const g = newGame('resolve')
  const base = winChanceByPower(1) // 战力相当、同大境界：正好 0.5

  const winRate = (p: BattlePlan, answers: Parameters<typeof resolveBattle>[1], state: GameState = g) => {
    let s = state
    let wins = 0
    const n = 6000
    for (let i = 0; i < n; i++) {
      const r = resolveBattle(p, answers, s)
      s = r.game
      if (r.outcome === 'win') wins++
      else expect(['defeat', 'escape']).toContain(r.outcome) // 没赢就是落败，或输了以后自动逃掉
    }
    return wins / n
  }

  it('没有抉择：按战力胜率掷骰，输了落败；同一随机数状态结果相同', () => {
    expect(base).toBeCloseTo(0.5, 10)
    expect(winRate(plan({ enemyPower: 100 }), [])).toBeCloseTo(base, 1)
    expect(winRate(plan({ enemyPower: 60 }), [])).toBeCloseTo(0.5 * (100 / 60), 1) // 对方战力 0.6 倍：83%
    expect(winRate(plan({ enemyPower: 50 }), [])).toBe(1) // 对方战力一半：战力对比胜率正好 100%，直接胜利
    expect(winRate(plan({ enemyPower: 400 }), [])).toBeCloseTo(0.125, 1) // 对方战力 4 倍：基础 12.5%
    const p = plan()
    expect(resolveBattle(p, [], g)).toEqual(resolveBattle(p, [], g))
    expect(resolveBattle(p, [], g).game.rng).not.toBe(g.rng)
  })

  it('抉择加成和大境界除法：对方高 n 个大境界时，正向评级加成也除以 3^n，负向不除；宝物加成不除；你高大境界、同大境界都不除', () => {
    // 评级加成：上策 +0.15、中策 +0.05、下策 −0.10、败招 −0.25
    const p = 0.5 / 3 // 战力相同、对方高一个大境界
    expect(winChanceWithAnswers(p, [4, 3], 0, -1)).toBeCloseTo(p + 0.2 / 3, 12) // 正向除以 3
    expect(winChanceWithAnswers(p, [4, 3], 0, -2)).toBeCloseTo(p + 0.2 / 9, 12) // 对方高两个：除以 9
    expect(winChanceWithAnswers(0.5, [2, 1], 0, -1)).toBeCloseTo(0.5 - 0.35, 12) // 负向不除
    expect(winChanceWithAnswers(0.3, [2, 1], 0, -1)).toBe(COMBAT.minWinChance) // 减过头触底
    expect(winChanceWithAnswers(0.5, [4, 1], 0, -1)).toBeCloseTo(0.5 + 0.15 / 3 - 0.25, 12) // 混合：正向 0.15 除以 3，负向 −0.25 不除
    expect(winChanceWithAnswers(p, [], 0.15, -1)).toBeCloseTo(p + 0.15, 12) // 宝物 / 功法加成照加，不除
    expect(winChanceWithAnswers(p, [4, 3], 0.15, -1)).toBeCloseTo(p + 0.2 / 3 + 0.15, 12)
    // 你高大境界（d > 0）、同大境界（d = 0）：不除
    expect(winChanceWithAnswers(0.4, [4, 3], 0, 1)).toBeCloseTo(0.6, 12)
    expect(winChanceWithAnswers(0.4, [4, 3], 0, 0)).toBeCloseTo(0.6, 12)
    expect(winChanceWithAnswers(0.4, [4, 3])).toBeCloseTo(0.6, 12)
  })

  it('计算顺序：战力对比胜率（含大境界除法）→ 加抉择评级和宝物加成（正向的也除）→ 最后截断到 [0.05, 1]', () => {
    const xingchen = { realmId: 'xingchen', stage: 0, cultivation: 0 }
    const stronger: GameState = { ...g, realm: xingchen } // 主角星辰境，战力 400
    // 主角高一个大境界、战力相同（400 对 400）：基础 50% → 对方的 50% 除以 3 → 83.3%，再加评级加成 0.2（不除），截断到 1：必胜
    const strongP = plan({ enemyRealm: g.realm, enemyPower: 400, choices: [freeChoice, freeChoice] })
    expect(winChanceWithAnswers(winChanceByPower(1, 1), [4, 3], 0, 1)).toBe(1)
    expect(winRate(strongP, [4, 3], stronger)).toBe(1)
    // 对方高一个大境界、战力相同（主角炼体 100 对星辰 100）：基础 50% ÷ 3 = 16.7%，正向加成 0.2 也除以 3 → 23.3%；
    // 如果加成不除会是 36.7%，差得很明显
    const weaker = plan({ enemyRealm: xingchen, enemyPower: 100, choices: [freeChoice, freeChoice] })
    const right = winChanceWithAnswers(winChanceByPower(1, -1), [4, 3], 0, -1)
    expect(right).toBeCloseTo(0.5 / 3 + 0.2 / 3, 12)
    expect(winRate(weaker, [4, 3])).toBeCloseTo(right, 1)
    expect(Math.abs(winRate(weaker, [4, 3]) - (0.5 / 3 + 0.2))).toBeGreaterThan(0.08)
    // 负向的评级加成不除：下策 −0.1 → 16.7% − 10% = 6.7%
    const oneChoice = plan({ enemyRealm: xingchen, enemyPower: 100, choices: [freeChoice] })
    expect(winChanceWithAnswers(winChanceByPower(1, -1), [2], 0, -1)).toBeCloseTo(0.5 / 3 - 0.1, 12)
    expect(winRate(oneChoice, [2])).toBeCloseTo(0.5 / 3 - 0.1, 1)
    // 全对也不保证：战力相同、对方高一个大境界，全是上策也只有 16.7% + 15% ÷ 3 ≈ 21.7%，会输
    const equalPower = plan({ enemyRealm: xingchen, enemyPower: 100, choices: [freeChoice] })
    expect(winRate(equalPower, [4])).toBeCloseTo(0.5 / 3 + 0.15 / 3, 1)
  })

  it('每场战斗至少 1 次抉择（用户 2026-12-04 定）：0 次的权重为 0，只有 1 次、2 次', () => {
    expect(COMBAT.choiceCountWeights).toEqual([0, 0.7, 0.3])
    const counts = [0, 0, 0]
    for (let i = 0; i < 1000; i++) counts[planBattle({ ...newGame('c'), rng: (i * 2654435761 + 7) >>> 0 }).plan.choices.length]!++
    expect(counts[0]).toBe(0)
    expect(Math.abs(counts[1]! / 1000 - 0.7)).toBeLessThan(0.05)
    expect(Math.abs(counts[2]! / 1000 - 0.3)).toBeLessThan(0.05)
  })

  it('战力对比胜率 ≥ 1：也照常安排抉择，但结果必胜、不消耗胜负随机数；< 1 的照常安排抉择', () => {
    // 主角星辰境初期（400），敌人偏移 −1（炼体九境，约 200）：战力比约 2，主角高一个大境界，基础胜率 ≥ 1 时 p = 基础胜率
    const strong: GameState = { ...newGame('autowin'), realm: { realmId: 'xingchen', stage: 0, cultivation: 0 } }
    let auto = 0
    let normal = 0
    for (let i = 0; i < 600; i++) {
      const { plan: pl, game: after } = planBattle({ ...strong, rng: (i * 2654435761 + 3) >>> 0 })
      const p = winChanceByPower(400 / pl.enemyPower, realmGap(strong.realm, pl.enemyRealm))
      if (p >= 1) {
        auto++
        expect(pl.autoWin).toBe(true)
        expect(pl.choices.length).toBeGreaterThanOrEqual(1) // 也安排抉择
        // resolveBattle 仍直接判胜利，不掷骰：随机数状态不变；哪怕选的全是败招
        const r = resolveBattle(pl, pl.choices.map(() => 1), after)
        expect(r.outcome).toBe('win')
        expect(r.game.rng).toBe(after.rng)
        expect(r.game).toBe(after)
      } else {
        normal++
        expect(pl.autoWin).toBeUndefined()
        expect(pl.choices.length).toBeGreaterThanOrEqual(1)
      }
    }
    expect(auto).toBeGreaterThan(30)
    expect(normal).toBeGreaterThan(30)
    // 同样的状态结果相同（可复现），autoWin 的计划抉择次数的随机数照掷，所以后面的随机数序列和有抉择时一样长
    const a = planBattle({ ...strong, rng: 12345 })
    expect(planBattle({ ...strong, rng: 12345 })).toEqual(a)
  })

  it('没有标记 autoWin 的计划，只要战力对比胜率 ≥ 1 也直接胜利（战力碾压，不掷骰）', () => {
    const p = plan({ enemyPower: 50, choices: [freeChoice, freeChoice] }) // r = 2，基础 100%
    const r = resolveBattle(p, [1, 1], g) // 哪怕选的全是败招
    expect(r.outcome).toBe('win')
    expect(r.game.rng).toBe(g.rng)
  })

  it('一上策一败招：战力胜率 + 0.15 − 0.25，可能胜利也可能落败', () => {
    const p = plan({ choices: [freeChoice, freeChoice] })
    const expected = base + COMBAT.ratingBonus[4]! + COMBAT.ratingBonus[1]!
    expect(winRate(p, [4, 1])).toBeCloseTo(expected, 1)
    expect(winRate(p, [1, 4])).toBeCloseTo(expected, 1)
    const r = resolveBattle(p, [4, 1], g)
    expect(r.game.rng).not.toBe(g.rng)
    expect(resolveBattle(p, [4, 1], g)).toEqual(r)
  })

  it('全是败招：胜率按公式大幅降低，触底 0.05', () => {
    const p = plan({ choices: [freeChoice, freeChoice] })
    expect(winRate(p, [1, 1])).toBeCloseTo(base + 2 * COMBAT.ratingBonus[1]!, 1)
    expect(winRate(plan({ enemyPower: 400, choices: [timedChoice] }), [1])).toBeLessThan(0.1)
  })

  it('winChanceWithAnswers：叠加与上下限 [0.05, 1]', () => {
    expect(winChanceWithAnswers(0.6, [4, 1])).toBeCloseTo(0.5)
    expect(winChanceWithAnswers(0.6, [4, 4, 4, 4], 0)).toBe(1)
    expect(winChanceWithAnswers(0.1, [1, 1])).toBe(COMBAT.minWinChance)
    // 评级加成：上策 +0.15、中策 +0.05、下策 −0.10、败招 −0.25
    expect(winChanceWithAnswers(0.6, [3])).toBeCloseTo(0.65)
    expect(winChanceWithAnswers(0.6, [2])).toBeCloseTo(0.5)
    expect(winChanceWithAnswers(0.6, [3, 2, 1])).toBeCloseTo(0.6 + 0.05 - 0.1 - 0.25)
    expect(() => winChanceWithAnswers(0.6, [5])).toThrow('未知评级')
    expect(winChanceWithAnswers(0.6, [], 0.15)).toBeCloseTo(0.75)
  })

  it('按评级算胜率：一上策一中策 +0.20，一下策 −0.10', () => {
    const p = plan({ choices: [freeChoice, freeChoice] })
    expect(winRate(p, [4, 3])).toBeCloseTo(base + 0.2, 1)
    expect(winRate(p, [3, 3])).toBeCloseTo(base + 0.1, 1)
    expect(winRate(plan({ choices: [freeChoice] }), [2])).toBeCloseTo(base - 0.1, 1)
    // 敌人更弱（战力对比胜率 62.5%）时全是上策也只是 +0.30 → 92.5%，不是必胜
    const weak = plan({ enemyPower: 80, choices: [freeChoice, freeChoice] })
    expect(winRate(weak, [4, 4])).toBeCloseTo(0.925, 1)
    expect(winRate(weak, [4, 4])).toBeLessThan(1)
    expect(resolveBattle(weak, [4, 4], g).game.rng).not.toBe(g.rng)
  })

  it('全对不保证胜利：全是上策也只是不断加胜率，最后统一按概率算胜负', () => {
    const p = plan({ enemyPower: 100, choices: [freeChoice, timedChoice] }) // 战力相同，p = 50%
    const rate = winRate(p, [4, 4])
    expect(rate).toBeCloseTo(base + 2 * COMBAT.ratingBonus[4]!, 1) // 0.8
    expect(rate).toBeLessThan(0.9)
    expect(resolveBattle(p, [4, 4], g).game.rng).not.toBe(g.rng) // 掷了一次骰
    // 最高评级只有中策、选了中策：也只加中策的 0.05，没有「全对」特殊规则
    expect(winRate(p, [{ rating: 3, best: 3 }, { rating: 3, best: 3 }])).toBeCloseTo(base + 0.1, 1)
    // {rating, best} 写法和数字写法结果一致
    expect(resolveBattle(p, [{ rating: 4, best: 4 }, { rating: 4, best: 4 }], g)).toEqual(resolveBattle(p, [4, 4], g))
    // 敌人更强时全是上策也只是 0.5 × 100/101 + 0.15 ≈ 0.65，会输
    const stronger = plan({ enemyPower: 101, offset: 1, tier: 'stronger', choices: [timedChoice] })
    expect(winRate(stronger, [4])).toBeCloseTo(0.5 * (100 / 101) + 0.15, 1)
  })

  it('战斗结果只有胜利、成功逃遁、落败三种', () => {
    expect(OUTCOME_LABELS).toEqual({ win: '胜利', escape: '成功逃遁', defeat: '落败' })
    const seen = new Set<string>()
    let s = g
    for (const enemyPower of [30, 60, 100, 101, 400, 1000]) {
      for (const answers of [[4], [3], [2], [1]]) {
        const p = plan({ enemyPower, choices: [freeChoice] })
        for (let i = 0; i < 100; i++) {
          const r = resolveBattle(p, answers, s)
          s = r.game
          seen.add(r.outcome)
        }
      }
    }
    expect(seen).toEqual(new Set(['win', 'escape', 'defeat']))
  })

  it('战力对比胜率 ≥ 100%（autoWin）仍然直接胜利，不掷骰', () => {
    const p = plan({ enemyPower: 50, choices: [], autoWin: true })
    const r = resolveBattle(p, [], g)
    expect(r.outcome).toBe('win')
    expect(r.game.rng).toBe(g.rng)
  })

  it('属性高到压过敌人，全是上策的胜率也随之提高（全对不保证必胜）', () => {
    // 星辰境初期主角（基础战力 ≈ 476）对高 2 个小境界的敌人（星辰境后期，战力 ≈ 673）：基础战力不够
    const player = withRealm(newGame('p'), realmAt('xingchen', 1))
    const enemyRealm = enemyRealmFor(player.realm, 2)
    const enemy = plan({ offset: 2, tier: 'muchStronger', enemyRealm, enemyPower: basePower(enemyRealm), choices: [freeChoice] })
    const plain = winRate(enemy, [4], player)
    expect(plain).toBeGreaterThan(0.4) // 约 0.35 + 0.15
    expect(plain).toBeLessThan(0.6)
    // 同品级的属性实物战力只 +7.5，仍不够；高 2 个大境界（天人境）的属性实物战力 +240（→ 716 > 673）才压过敌人
    const boosted: GameState = {
      ...player,
      inventory: [
        {
          id: 'x',
          name: '重剑',
          kind: '法宝',
          description: '重剑',
          category: 'artifact',
          effect: 'attrPower',
          grade: 'tianren',
          obtainedYear: 0,
        },
      ],
    }
    const withItem = winRate(enemy, [4], boosted)
    expect(withItem).toBeGreaterThan(plain + 0.1) // 战力 716 对 673：基础约 0.53 + 0.15
    expect(withItem).toBeLessThan(0.9)
  })

  it('答案数量与抉择数不一致时抛错（包括选了败招后提前结束）', () => {
    const p = plan({ choices: [freeChoice, freeChoice] })
    expect(() => resolveBattle(p, [4], g)).toThrow()
    expect(() => resolveBattle(p, [1], g)).toThrow()
    expect(() => resolveBattle(p, [4, 4, 4], g)).toThrow()
  })
})

describe('schema 与 timeoutAnswer', () => {
  const opts = (ratings: number[]) => ratings.map((rating, i) => ({ text: `选项${i + 1}`, rating: rating as 1 | 2 | 3 | 4, reason: `理由${i + 1}` }))
  const ok = { prompt: '眼下该怎么办', clue: '它出招前总先抬左爪', options: opts([2, 4, 1, 3]) }

  it('enemySchema：能力 1–3 项、字段非空', () => {
    const e = { name: '灰烬', title: '山中老魅', appearance: '佝偻', abilities: ['喷火'], scene: '五谷庙殿角', mood: '香灰未冷' }
    expect(enemySchema.safeParse(e).success).toBe(true)
    expect(enemySchema.safeParse({ ...e, abilities: [] }).success).toBe(false)
    expect(enemySchema.safeParse({ ...e, abilities: ['a', 'b', 'c', 'd'] }).success).toBe(false)
    expect(enemySchema.safeParse({ ...e, name: ' ' }).success).toBe(false)
  })

  it('choiceSchema：clue 非空、3–4 个选项、评级可重复，但要有正向（≥3）和负向（≤2）选项', () => {
    expect(choiceSchema.safeParse(ok).success).toBe(true)
    // 3 个选项
    expect(choiceSchema.safeParse({ ...ok, options: opts([4, 2, 1]) }).success).toBe(true)
    expect(choiceSchema.safeParse({ ...ok, options: opts([3, 2, 2]) }).success).toBe(true)
    // 评级重复
    expect(choiceSchema.safeParse({ ...ok, options: opts([4, 4, 2, 1]) }).success).toBe(true)
    expect(choiceSchema.safeParse({ ...ok, options: opts([3, 3, 1, 1]) }).success).toBe(true)
    // 缺少正向或负向选项
    expect(choiceSchema.safeParse({ ...ok, options: opts([4, 3, 3, 4]) }).success).toBe(false)
    expect(choiceSchema.safeParse({ ...ok, options: opts([2, 2, 1]) }).success).toBe(false)
    expect(choiceSchema.safeParse({ ...ok, options: opts([1, 1, 1, 1]) }).success).toBe(false)
    // 评级越界、缺评级 / reason / clue
    expect(choiceSchema.safeParse({ ...ok, options: opts([4, 3, 2, 5]) }).success).toBe(false)
    expect(choiceSchema.safeParse({ ...ok, options: opts([4, 3, 2, 0]) }).success).toBe(false)
    expect(choiceSchema.safeParse({ ...ok, options: [{ text: 'a', reason: 'r' }, ...opts([4, 1, 2])] }).success).toBe(false)
    expect(choiceSchema.safeParse({ ...ok, options: [{ text: 'a', rating: 1 }, ...opts([4, 3, 2])] }).success).toBe(false)
    const { clue: _c, ...noClue } = ok
    expect(choiceSchema.safeParse(noClue).success).toBe(false)
    expect(choiceSchema.safeParse({ ...ok, clue: ' ' }).success).toBe(false)
    // 选项数不是 3–4
    expect(choiceSchema.safeParse({ ...ok, options: opts([4, 1]) }).success).toBe(false)
    expect(choiceSchema.safeParse({ ...ok, options: opts([4, 3, 2, 1, 1]) }).success).toBe(false)
    expect(choiceSchema.safeParse({ ...ok, options: [] }).success).toBe(false)
  })

  it('choiceSchemaFor：限时与否同一个规则', () => {
    for (const timed of [true, false]) {
      expect(choiceSchemaFor(timed).safeParse(ok).success).toBe(true)
      expect(choiceSchemaFor(timed).safeParse({ ...ok, options: opts([4, 3, 3, 4]) }).success).toBe(false)
    }
  })

  it('timeoutAnswer 返回评级最低的选项下标，有多个最低的取第一个', () => {
    expect(timeoutAnswer(ok)).toBe(2)
    expect(timeoutAnswer({ ...ok, options: opts([1, 2, 3, 4]) })).toBe(0)
    expect(timeoutAnswer({ ...ok, options: opts([4, 3, 2, 1]) })).toBe(3)
    expect(timeoutAnswer({ ...ok, options: opts([4, 2, 3]) })).toBe(1) // 最低是下策
    expect(timeoutAnswer({ ...ok, options: opts([4, 2, 3, 2]) })).toBe(1) // 并列取第一个
    expect(timeoutAnswer({ ...ok, options: opts([3, 1, 1, 4]) })).toBe(1)
  })

  it('bestOption 返回评级最高的选项，并列取第一个', () => {
    expect(bestOption(ok).text).toBe('选项2')
    expect(bestOption({ ...ok, options: opts([3, 2, 3]) }).text).toBe('选项1')
    expect(bestOption({ ...ok, options: opts([2, 3, 1]) }).rating).toBe(3)
  })
})

describe('resolveBattle：{ rating, best } 写法只用于复盘，不影响结果', () => {
  const g = newGame('best')
  const p = plan({ enemyPower: 400, offset: 2, tier: 'muchStronger', choices: [freeChoice, freeChoice] }) // 敌人比主角强很多

  it('每次都选了最高评级的选项（哪怕最高只有中策）：也只是加胜率，可能胜利也可能落败', () => {
    const seen = new Set<string>()
    let s = g
    for (let i = 0; i < 300; i++) {
      const r = resolveBattle(p, [{ rating: 3, best: 3 }, { rating: 4, best: 4 }], s)
      s = r.game
      seen.add(r.outcome)
    }
    expect(seen).toEqual(new Set(['win', 'escape', 'defeat']))
  })

  it('有一次没选最高评级的：按评级加成掷骰，可能落败', () => {
    // 这次最高是 4，选了 3 → 不算全对
    let defeats = 0
    let s = g
    for (let i = 0; i < 300; i++) {
      const r = resolveBattle(p, [{ rating: 4, best: 4 }, { rating: 3, best: 4 }], s)
      s = r.game
      if (r.outcome !== 'win') defeats++ // 没赢（落败或输了以后自动逃掉）
    }
    expect(defeats).toBeGreaterThan(150) // 战力差距大，胜率只有约 0.125 + 0.2
  })

  it('数字写法与 {rating, best} 写法结果一致', () => {
    const p1 = plan({ choices: [freeChoice] })
    expect(resolveBattle(p1, [3], g)).toEqual(resolveBattle(p1, [{ rating: 3, best: 4 }], g))
    // best 不影响结果：最高评级是 3 时选 3 也只按中策的 +0.05 算，照样掷骰
    const weak = plan({ enemyPower: 80, choices: [freeChoice] })
    expect(resolveBattle(weak, [{ rating: 3, best: 3 }], g)).toEqual(resolveBattle(weak, [3], g))
    expect(resolveBattle(weak, [{ rating: 3, best: 3 }], g).game.rng).not.toBe(g.rng)
  })
})

describe('逃跑', () => {
  const at = (luck: number): GameState => ({ ...newGame('escape'), luck })
  const hopeless = plan({ enemyPower: 1000, choices: [] }) // 战力比 0.1，胜率触底 5%

  it('主动逃跑成功率 = clamp(0.4 + 运 / 250, 0.2, 0.9)：运 50 时 60%，运 0 时 40%，运 100 时 80%，上下限正确', () => {
    expect(activeEscapeChance(50)).toBeCloseTo(0.6, 12)
    expect(activeEscapeChance(0)).toBeCloseTo(0.4, 12)
    expect(activeEscapeChance(100)).toBeCloseTo(0.8, 12)
    expect(activeEscapeChance(-1000)).toBe(COMBAT.escape.activeMin)
    expect(activeEscapeChance(1000)).toBe(COMBAT.escape.activeMax)
    expect(activeEscapeChance(Number.NaN)).toBeCloseTo(0.4, 12)
    expect(activeEscapeChance(80)).toBeGreaterThan(activeEscapeChance(20))
  })

  it('输了自动逃掉的几率 = clamp(运 / 200, 0, 0.5)：运 50 时 25%，运 0 时没有，运 100 及以上封顶 50%', () => {
    expect(autoEscapeChance(50)).toBeCloseTo(0.25, 12)
    expect(autoEscapeChance(20)).toBeCloseTo(0.1, 12)
    expect(autoEscapeChance(0)).toBe(0)
    expect(autoEscapeChance(-30)).toBe(0)
    expect(autoEscapeChance(100)).toBe(0.5)
    expect(autoEscapeChance(200)).toBe(COMBAT.escape.autoOnLossMax)
    expect(COMBAT.escape.luckCost).toBe(5)
  })

  it('rollActiveEscape：按成功率掷一次骰，只推进随机数，不改运；同一状态结果相同', () => {
    for (const [luck, chance] of [[50, 0.6], [0, 0.4], [100, 0.8]] as const) {
      let s = at(luck)
      let ok = 0
      const n = 6000
      for (let i = 0; i < n; i++) {
        const r = rollActiveEscape(s)
        expect(r.game.rng).not.toBe(s.rng)
        expect(r.game.luck).toBe(luck)
        if (r.success) ok++
        s = r.game
      }
      expect(ok / n).toBeCloseTo(chance, 1)
    }
    const a = rollActiveEscape(at(50))
    expect(rollActiveEscape(at(50))).toEqual(a)
  })

  it('输了以后自动逃脱：几率随运变化（运 50 约 25%，运 0 从不逃，运 100 约 50%），不影响胜负本身', () => {
    const stat = (luck: number) => {
      let s = at(luck)
      const c = { win: 0, escape: 0, defeat: 0 }
      const n = 8000
      for (let i = 0; i < n; i++) {
        const r = resolveBattle(hopeless, [], s)
        s = r.game
        c[r.outcome]++
      }
      return { winRate: c.win / n, escapeOfLoss: c.escape / (c.escape + c.defeat), c }
    }
    const l0 = stat(0)
    const l50 = stat(50)
    const l100 = stat(100)
    expect(l0.c.escape).toBe(0)
    expect(l50.escapeOfLoss).toBeCloseTo(0.25, 1)
    expect(l100.escapeOfLoss).toBeCloseTo(0.5, 1)
    expect(l100.escapeOfLoss).toBeGreaterThan(l50.escapeOfLoss)
    // 赢的概率只看战力和加成，和运无关
    for (const r of [l0, l50, l100]) expect(r.winRate).toBeCloseTo(COMBAT.minWinChance, 1)
  })

  it('赢了不会逃跑；输了才再掷一次骰（赢的时候只消耗一个随机数）', () => {
    const sure = plan({ enemyPower: 100, choices: [freeChoice] })
    const g50 = at(50)
    let wins = 0
    let losses = 0
    for (let i = 0; i < 400; i++) {
      const start = { ...g50, rng: i * 7919 + 1 }
      const r = resolveBattle(sure, [4], start)
      const [, one] = nextRandom(start.rng)
      if (r.outcome === 'win') {
        wins++
        expect(r.game.rng).toBe(one) // 赢了只掷胜负一次
      } else {
        losses++
        expect(r.game.rng).toBe(nextRandom(one)[1]) // 输了再掷一次自动逃脱
      }
    }
    expect(wins).toBeGreaterThan(100)
    expect(losses).toBeGreaterThan(50)
  })

  it('直接胜利（autoWin）结果必胜，所以不会输也不会自动逃脱，不掷骰', () => {
    for (const luck of [0, 50, 100]) {
      const s = at(luck)
      const r = resolveBattle(plan({ enemyPower: 50, choices: [freeChoice], autoWin: true }), [1], s)
      expect(r.outcome).toBe('win')
      expect(r.game).toBe(s)
    }
  })

  it('主动逃跑失败：这次抉择按选了评级最低的选项处理（用 timeoutAnswer 取那个选项），战斗继续', () => {
    const choice = { prompt: '眼下该怎么办', clue: '线索', options: [{ text: 'a', rating: 2, reason: 'r' }, { text: 'b', rating: 4, reason: 'r' }, { text: 'c', rating: 1, reason: 'r' }, { text: 'd', rating: 3, reason: 'r' }] } as Parameters<typeof timeoutAnswer>[0]
    const lowest = choice.options[timeoutAnswer(choice)]!.rating
    expect(lowest).toBe(1)
    const p = plan({ choices: [freeChoice] })
    const s = at(50)
    let wins = 0
    let t = s
    const n = 6000
    for (let i = 0; i < n; i++) {
      const r = resolveBattle(p, [lowest], t)
      t = r.game
      if (r.outcome === 'win') wins++
    }
    expect(wins / n).toBeCloseTo(winChanceByPower(1) + COMBAT.ratingBonus[1]!, 1) // 0.5 − 0.25
    expect(ESCAPE_CHOICE_TEXT).toBe('设法脱身')
  })

  describe('逃跑成功的结算（不论主动还是自动）', () => {
    const mid = (luck: number): GameState => ({ ...withRealm(newGame('esc-apply'), realmAt('lianti', 2, 200)), luck })

    it('运 −5，最低到 0；没有修为、没有战利品、不扣修为、不养伤，战斗本身不耗时', () => {
      const loot = { name: '赤焰内丹', kind: '内丹', description: '隐隐发烫' }
      const p = plan({ hasLoot: true, lootGrade: 'lianti', offset: 1, tier: 'stronger' })
      for (const [luck, left, cost] of [[50, 45, 5], [5, 0, 5], [3, 0, 3], [0, 0, 0]] as const) {
        const before = mid(luck)
        const { game, events } = applyBattleResult(before, p, 'escape', loot)
        expect(game.luck).toBe(left)
        expect(game.realm).toEqual(before.realm) // 修为不变
        expect(game.inventory).toEqual([]) // 没有战利品
        expect(game.time).toEqual(before.time) // 不推进时间
        expect(game.status).toBe(before.status)
        expect(game.rng).toBe(before.rng) // 没有额外的随机数
        expect(events.map((e) => e.text)).toEqual([`成功脱身，运 −${cost}`])
      }
    })

    it('不消耗疗伤次数，也不触发护身类宝物', () => {
      const healed: GameState = { ...mid(50), buffs: { ...mid(50).buffs, healCharges: 2 } }
      const { game } = applyBattleResult(healed, plan(), 'escape')
      expect(game.buffs.healCharges).toBe(2)
    })
  })
})

describe('applyBattleResult', () => {
  // 炼体三境（需 260）：修为 200
  const mid = (): GameState => withRealm(newGame('apply'), realmAt('lianti', 2, 200))

  it('胜利：战斗不耗时，按比例给经验（0.8–1.2 倍浮动）', () => {
    const { game, events } = applyBattleResult(mid(), plan(), 'win')
    // 经验 = 260 × 0.2 × (0.8–1.2) = 41.6–62.4；200 + 经验可能晋升到下一小境界
    expect(game.time).toEqual(mid().time)
    expect(game.rng).not.toBe(mid().rng)
    expect(events[0]!.text).toMatch(/^战斗胜利，修为 \+\d+$/)
    const gained = Number(/\+(\d+)/.exec(events[0]!.text)![1])
    expect(gained).toBeGreaterThanOrEqual(42)
    expect(gained).toBeLessThanOrEqual(63)
    const total = game.realm.stage === 2 ? game.realm.cultivation : game.realm.cultivation + 260
    expect(total).toBe(200 + gained)
  })

  it('胜利经验随强弱变化，晋升小境界时追加事件', () => {
    const g = withRealm(newGame('apply'), realmAt('lianti', 2, 250))
    const { game, events } = applyBattleResult(g, plan({ offset: 1, tier: 'stronger' }), 'win')
    expect(game.realm.stage).toBe(3)
    expect(events.map((e) => e.text)).toContain('晋升 炼体四境')
  })

  it('落败：扣当前小境界 20% 的修为、不掉小境界，并养伤', () => {
    const { game, events } = applyBattleResult(mid(), plan(), 'defeat')
    // 260 × 0.2 = 52；寿元 150 × 0.02 = 3 年养伤；战斗本身不耗时，只有养伤的 3 年
    expect(game.realm).toEqual(realmAt('lianti', 2, 148))
    expect(game.time.year).toBe(3)
    expect(events[0]!.text).toBe('落败负伤，修为 -52，养伤 3 年')
    expect(game.status).toBe('alive')
  })

  it('落败：修为不够扣时最低到 0，仍在原小境界', () => {
    const g = withRealm(newGame('apply'), realmAt('lianti', 2, 10))
    const { game, events } = applyBattleResult(g, plan(), 'defeat')
    expect(game.realm).toEqual(realmAt('lianti', 2, 0))
    expect(events[0]!.text).toBe('落败负伤，修为 -10，养伤 3 年')
  })

  it('养伤把寿元耗尽：坐化，年龄停在寿元', () => {
    // 147 岁：战斗不耗时，养伤 3 年走到 150 岁，正好寿元耗尽
    const g: GameState = { ...mid(), time: { year: 131, birthYear: -16 } }
    const { game, events } = applyBattleResult(g, plan(), 'defeat')
    expect(game.status).toBe('dead')
    expect(game.deathReason).toBe('寿元耗尽，坐化')
    expect(ageOf(game.time)).toBe(150)
    expect(events[0]!.text).toBe('落败负伤，修为 -52，养伤 3 年')
    expect(events.some((e) => e.text.includes('寿元耗尽'))).toBe(true)
  })

  it('三种结果都不推进时间：胜利、逃遁都不动时间，落败只推进养伤年数；寿元只剩 1 年也不会因为战斗本身坐化', () => {
    expect(COMBAT.yearsPerBattle).toBe(0)
    const g: GameState = { ...mid(), time: { year: 133, birthYear: -16 } } // 149 岁，寿元 150
    for (const outcome of ['win', 'escape'] as const) {
      const r = applyBattleResult(g, plan(), outcome)
      expect(r.game.time).toEqual(g.time)
      expect(r.game.status).toBe('alive')
    }
    const lost = applyBattleResult({ ...g, time: { year: 70, birthYear: -16 } }, plan(), 'defeat') // 86 岁
    expect(lost.game.time.year).toBe(70 + injuryYears(g)) // 只有养伤的 3 年
    expect(lost.game.status).toBe('alive')
    expect(lost.events.some((e) => e.text.includes('战斗') && e.text.includes('年'))).toBe(false)
  })

  it('养伤年数：寿元 2%，至少 1 年；寿命无限的境界 1000 年', () => {
    expect(injuryYears(newGame('a'))).toBe(3)
    expect(injuryYears(withRealm(newGame('a'), realmAt('xingchen', 0)))).toBe(6)
    expect(injuryYears(withRealm(newGame('a'), realmAt('shen', 0)))).toBe(1000)
  })

  it('道境落败：养伤超过步时限时只走到时限，身死回档神境初期', () => {
    const g: GameState = {
      ...newGame('a'),
      time: { year: 100, birthYear: -16 },
      realm: { realmId: 'dao', stage: 0, cultivation: 1000, daoSteps: 9 },
      daoStepStartYear: 100 - 999_999 + 100,
    }
    // 这一步已经走了 999_899 年，只剩 100 年，战斗不耗时，养伤 1000 年只能走 100 年，随即回档
    const { game, events } = applyBattleResult(g, plan(), 'defeat')
    expect(game.realm).toEqual(realmAt('shen', 0, 0))
    expect(game.daoStepStartYear).toBeUndefined()
    expect(events.map((e) => e.text)).toContain('道境一步错，身死道消，回到神境初期')
  })

  it('死亡后不能结算', () => {
    expect(() => applyBattleResult({ ...mid(), status: 'dead' }, plan(), 'win')).toThrow()
  })

  it('不修改传入的状态', () => {
    const g = mid()
    const snap = JSON.stringify(g)
    applyBattleResult(g, plan(), 'defeat')
    expect(JSON.stringify(g)).toBe(snap)
  })
})

describe('战利品', () => {
  const loot = { name: '赤焰内丹', kind: '材料' as const, description: '妖兽体内凝成的内丹，隐隐发烫' }
  const mid = (): GameState => withRealm(newGame('loot'), realmAt('lianti', 2, 200))

  it('rollLootGrade：用注入的随机数按区间判定，先看最高一档', () => {
    // 累计阈值：高三 0.001，高二 0.011，高一 0.041，同境界 0.291
    expect(rollLootGrade(0, 'lianti')).toBe('tianren')
    expect(rollLootGrade(0.0009, 'lianti')).toBe('tianren')
    expect(rollLootGrade(0.001, 'lianti')).toBe('riyue')
    expect(rollLootGrade(0.0109, 'lianti')).toBe('riyue')
    expect(rollLootGrade(0.011, 'lianti')).toBe('xingchen')
    expect(rollLootGrade(0.0409, 'lianti')).toBe('xingchen')
    expect(rollLootGrade(0.041, 'lianti')).toBe('lianti')
    expect(rollLootGrade(0.2909, 'lianti')).toBe('lianti')
    expect(rollLootGrade(0.291, 'lianti')).toBeUndefined()
    expect(rollLootGrade(0.999, 'lianti')).toBeUndefined()
  })

  it('品级不会低于主角当前大境界，接近顶端时取创世', () => {
    const order = (id: string) => getRealm(id)!.order
    for (const r of REALMS) {
      for (const roll of [0, 0.005, 0.02, 0.1]) {
        const grade = rollLootGrade(roll, r.id)
        expect(grade).toBeDefined()
        expect(order(grade!)).toBeGreaterThanOrEqual(r.order)
        expect(order(grade!)).toBeLessThanOrEqual(16)
      }
    }
    // 创世境往上数仍是创世；越过创世的档位都封顶为创世
    expect(rollLootGrade(0, 'chuangshi')).toBe('chuangshi')
    expect(rollLootGrade(0.005, 'daozhu')).toBe('chuangshi')
    expect(rollLootGrade(0, 'daowuya')).toBe('chuangshi')
  })

  it('planBattle 按品级掉落：同境界约 25%，高一境界约 3%，同种子可复现', () => {
    expect(planBattle(newGame('x')).plan.lootGrade).toBe(planBattle(newGame('x')).plan.lootGrade)
    const n = 20000
    const counts: Record<string, number> = {}
    let withLoot = 0
    let g = newGame('loot-dist')
    for (let i = 0; i < n; i++) {
      const r = planBattle(g)
      g = r.game
      expect(r.plan.hasLoot).toBe(r.plan.lootGrade !== undefined)
      if (r.plan.lootGrade) {
        withLoot++
        counts[r.plan.lootGrade] = (counts[r.plan.lootGrade] ?? 0) + 1
        expect(getRealm(r.plan.lootGrade)!.order).toBeGreaterThanOrEqual(1)
      }
    }
    expect(counts['lianti']! / n).toBeGreaterThan(0.22)
    expect(counts['lianti']! / n).toBeLessThan(0.28)
    expect(counts['xingchen']! / n).toBeGreaterThan(0.02)
    expect(counts['xingchen']! / n).toBeLessThan(0.04)
    expect(withLoot / n).toBeGreaterThan(0.26)
    expect(withLoot / n).toBeLessThan(0.32)
  })

  it('enemySchemaFor(true) 缺少 loot 时校验失败；(false) 不要求', () => {
    const e = { name: '灰烬', title: '山中老魅', appearance: '佝偻', abilities: ['喷火'], scene: '五谷庙殿角', mood: '香灰未冷' }
    expect(enemySchemaFor(true).safeParse(e).success).toBe(false)
    expect(enemySchemaFor(true).safeParse({ ...e, loot }).success).toBe(true)
    expect(enemySchemaFor(false).safeParse(e).success).toBe(true)
    expect(enemySchema.safeParse({ ...e, loot }).success).toBe(true)
    expect(enemySchemaFor(true).safeParse({ ...e, loot: { ...loot, kind: '神' } }).success).toBe(false)
    expect(enemySchemaFor(true).safeParse({ ...e, loot: { ...loot, kind: '种类名太长了' } }).success).toBe(false)
    expect(enemySchemaFor(true).safeParse({ ...e, loot: { ...loot, kind: '玉佩' } }).success).toBe(true)
  })

  it('enemySchemaFor：敌人名、战利品名和去重缓存完全相同时校验不通过；场景和意象必填', () => {
    const e = { name: '灰烬', title: '山中老魅', appearance: '佝偻', abilities: ['喷火'], scene: '五谷庙殿角', mood: '香灰未冷' }
    expect(enemySchemaFor(false, { characters: ['灰烬'] }).safeParse(e).success).toBe(false)
    expect(enemySchemaFor(false, { characters: ['灰烬老魅'] }).safeParse(e).success).toBe(true)
    expect(enemySchemaFor(true, { items: [loot.name] }).safeParse({ ...e, loot }).success).toBe(false)
    expect(enemySchemaFor(true, { items: ['别的'] }).safeParse({ ...e, loot }).success).toBe(true)
    expect(enemySchemaFor(true, { characters: ['别人'] }).safeParse(e).success).toBe(false) // 缺 loot
    const { scene: _s, ...noScene } = e
    void _s
    expect(enemySchemaFor(false).safeParse(noScene).success).toBe(false)
  })

  it('新游戏行囊为空', () => {
    expect(newGame('a').inventory).toEqual([])
  })

  it('胜利且有战利品：进行囊，带编号和获得年份，并加事件', () => {
    const { game, events } = applyBattleResult(mid(), plan({ hasLoot: true, lootGrade: 'xingchen' }), 'win', loot)
    expect(game.inventory).toHaveLength(1)
    expect(game.inventory[0]).toMatchObject({ ...loot, obtainedYear: 0, grade: 'xingchen' })
    expect(game.inventory[0]!.id).toMatch(/^item-0-/) // 战斗不耗时，获得年份就是战斗时的年份
    expect(events.map((e) => e.text)).toContain('获得战利品：赤焰内丹（星辰境·材料）')
  })

  it('连续获得的物品编号不同，不修改传入状态', () => {
    const g = mid()
    const snap = JSON.stringify(g)
    const p = plan({ hasLoot: true, lootGrade: 'lianti' })
    const a = applyBattleResult(g, p, 'win', loot).game
    const b = applyBattleResult(a, p, 'win', loot).game
    expect(b.inventory.map((i) => i.id)).toHaveLength(2)
    expect(new Set(b.inventory.map((i) => i.id)).size).toBe(2)
    expect(JSON.stringify(g)).toBe(snap)
  })

  it('胜利但没有战利品：行囊不变', () => {
    expect(applyBattleResult(mid(), plan(), 'win').game.inventory).toEqual([])
  })

  it('落败拿不到战利品', () => {
    const { game, events } = applyBattleResult(mid(), plan({ hasLoot: true, lootGrade: 'lianti' }), 'defeat', loot)
    expect(game.inventory).toEqual([])
    expect(events.every((e) => !e.text.includes('战利品'))).toBe(true)
  })
})

describe('combatModule', () => {
  it('已注册，依赖 realm 和 time，提示词文件都存在于约定名', () => {
    expect(modules.map((m) => m.id)).toContain('combat')
    expect(combatModule.deps).toEqual(['realm', 'time'])
    expect(Object.values(combatModule.prompts ?? {}).sort()).toEqual([
      'choice.md',
      'enemy.md',
      'narrate-ending.md',
      'narrate-to-choice.md',
    ])
    const order = new ModuleRegistry(modules).resolveOrder().map((m) => m.id)
    expect(order.indexOf('combat')).toBeGreaterThan(order.indexOf('realm'))
    expect(order.indexOf('combat')).toBeGreaterThan(order.indexOf('time'))
  })
})
