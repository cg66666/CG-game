// 功法系统数据【草稿】：由 Claude 拟定，作者可改。改 TECHNIQUES 里的数字和权重即可，不用动其他文件。
//
// 规则：
// - 功法是实物里掉率较低的一种（category = 'artifact'，effect = 'technique'，具体效果在 techniqueEffect），品级就是境界。拿到后要「参悟」（learnTechnique），收进功法列表才能修炼。
// - 适合度（compatibility）：每部功法拿到时用随机数在 compatibilityRange 里均匀掷定，表示是否适合主角，之后不变。
//   它就是同品级时每年修炼的成功率；品级高于主角大境界时，每高一个大境界成功率 × higherGradeRateFactor。
// - 挂载：打坐和游历时最多挂载 maxMounted 部。每过一年，每部挂载的功法按成功率掷骰，成功就涨 1 点功法经验。
//   挂载不影响修为增长。战斗、养伤、突破的时间不修炼。
// - 四层：入门 → 小成 → 大成 → 圆满（level 1–4，0 是未入门）。每层攒 expPerLevel 的经验，品级高于主角时所需经验 × 2^高出数，
//   低于主角时 × 0.5^低出数（至少 1）。层数越高效果系数越大，入门就开始生效；生效不需要挂载。圆满后不能再挂载。
// - 两种类型：
//   * 被动型：和实物一样挂在模块上（实战 / 打坐），按概率触发，概率 = 实物的触发概率 × 层系数。
//     主角大境界序号 − 功法品级序号 ≥ passiveInvalidGap 就失效。
//   * 属性型：常驻加战力，加成 = 品级位置（大境界 + 小境界）的基础值 × attrRatio × 层系数，永不失效。
// - 小境界（用户 2026-12-08 定，数值草稿，作者可改）：功法带 stage（参悟时从物品复制，缺省 0）。触发概率、修炼成功率、升层经验里的
//   「品级高出数」都换成有效品级差 effectiveDelta = 大境界差 + ITEMS.stageWeight × stageFraction；被动型失效仍只看大境界。
import { POWER_EFFECT, gradeBasePower } from './attributes'
import type { ActionResult, GameEvent, GameState } from './index'
import type { Item } from './item'
import { ARTIFACT_MODULES, ITEMS, effectiveDelta, rollArtifacts, type ArtifactEffect, type ArtifactModule } from './items'
import { getRealm } from '../modules/realm'
import { nextRandom } from '../random'

export type TechniqueType = 'passive' | 'attribute'
/** 0 未入门，1 入门，2 小成，3 大成，4 圆满 */
export type TechniqueLevel = 0 | 1 | 2 | 3 | 4

/** 功法列表里的一部功法 */
export interface Technique {
  /** 沿用物品的 id */
  id: string
  name: string
  /** 种类名，AI 写，如「心法」「剑诀」 */
  kind: string
  description: string
  /** 品级：大境界的 realmId */
  grade: string
  /**
   * 小境界下标（0 起），参悟时从物品复制（物品缺省按 0），存档迁移时补 0（用户 2026-12-08 定）。
   * 类型上可缺省，计算时缺的按 0，兼容手写的旧数据和测试数据。
   */
  stage?: number
  type: TechniqueType
  /** 效果：被动型是 combatWin / combatExp / combatGuard / meditationExp，属性型是 attrAtk 等 */
  effect: ArtifactEffect
  /** 适合度（基础成功率），拿到时定下 */
  compatibility: number
  level: TechniqueLevel
  /** 当前层已攒的经验 */
  exp: number
  mounted: boolean
  obtainedYear: number
}

export const TECHNIQUES = {
  /** 适合度（基础成功率），拿到时用 rng 均匀掷出 */
  compatibilityRange: [0.2, 0.9] as const,
  /** 品级每比主角高一个大境界，成功率 × 此值 */
  higherGradeRateFactor: 0.5,
  levelNames: ['未入门', '入门', '小成', '大成', '圆满'] as const,
  /** 同品级时，从第 i 层升到第 i+1 层需要的经验（每次成功 +1） */
  expPerLevel: [10, 20, 40, 80],
  /** 品级每高一个大境界，所需经验 × 此值；低于主角时 × 0.5^低的数，至少 1 */
  higherGradeExpFactor: 2,
  /** 各层的效果系数 */
  levelFactor: [0, 0.5, 0.7, 0.85, 1],
  maxMounted: 2,
  /** 被动型：主角大境界序号 − 品级序号 ≥ 此值就失效 */
  passiveInvalidGap: 2,
  /** 属性型满层加成 = 品级位置（大境界 + 小境界）的基础值 × 此比例 × 层系数（属性实物是 0.0375；原来四项属性各 0.3，按平均权重 0.25 折算成战力：0.3 × 0.25） */
  attrRatio: 0.075,
  typeWeights: { passive: 0.5, attribute: 0.5 } satisfies Record<TechniqueType, number>,
  passiveEffectWeights: { combatWin: 0.3, combatExp: 0.3, combatGuard: 0.2, meditationExp: 0.2 } as Partial<Record<ArtifactEffect, number>>,
  attributeEffectWeights: { attrPower: 1 } as Partial<Record<ArtifactEffect, number>>,
  /**
   * 逐年掷骰的年数上限：年数不超过它就每年各掷一次骰（精确）；
   * 超过则用二项分布 Binomial(年数, 成功率) 的正态近似（期望值加随机）一次掷出总成功次数，避免上万次循环。
   */
  exactYearsCap: 200,
}

export const TECHNIQUE_TYPE_LABELS: Record<TechniqueType, string> = { passive: '被动型', attribute: '属性型' }

/** 功法效果的说明（掉落提示词和界面用）；和实物的 EFFECT_LABELS 只在属性型的措辞上不同 */
export const TECHNIQUE_EFFECT_LABELS: Partial<Record<ArtifactEffect, string>> = {
  combatWin: '战斗中有几率提高胜率',
  combatExp: '战斗胜利时有几率获得更多修为',
  combatGuard: '战斗落败时有几率护住修为不失',
  meditationExp: '打坐时有几率获得更多修为',
  attrPower: '常驻提升战力',
}

/** 功法效果是被动型还是属性型：属性效果（attr*）是属性型，其余是被动型 */
export function techniqueTypeOf(effect: ArtifactEffect | string): TechniqueType {
  return effect === POWER_EFFECT ? 'attribute' : 'passive'
}

/** 按权重表抽一个键，返回 [键, 新随机数状态] */
function pickByWeights(weights: Partial<Record<string, number>>, rng: number): [string, number] {
  const keys = Object.keys(weights)
  const [v, next] = nextRandom(rng)
  const total = keys.reduce((a, k) => a + (weights[k] ?? 0), 0)
  let acc = 0
  for (const k of keys) {
    acc += weights[k] ?? 0
    if (v * total < acc) return [k, next]
  }
  return [keys[keys.length - 1]!, next]
}

/**
 * 掉出功法时掷出它的类型、具体效果和适合度。按顺序消耗 3 个随机数。
 * 返回 [结果, 新随机数状态]。
 */
export function rollTechniqueTraits(rng: number): [{ type: TechniqueType; effect: ArtifactEffect; compatibility: number }, number] {
  const [type, r1] = pickByWeights(TECHNIQUES.typeWeights, rng)
  const table = type === 'passive' ? TECHNIQUES.passiveEffectWeights : TECHNIQUES.attributeEffectWeights
  const [effect, r2] = pickByWeights(table, r1)
  const [v, r3] = nextRandom(r2)
  const [lo, hi] = TECHNIQUES.compatibilityRange
  return [{ type: type as TechniqueType, effect: effect as ArtifactEffect, compatibility: lo + (hi - lo) * v }, r3]
}

const orderOf = (realmId: string): number => {
  const r = getRealm(realmId)
  if (!r) throw new Error(`未知境界：${realmId}`)
  return r.order
}

/** 这一层的名字 */
export function techniqueLevelName(tech: Pick<Technique, 'level'>): string {
  return TECHNIQUES.levelNames[tech.level]!
}

/** 功法的小境界位置（缺 stage 的旧数据按 0） */
type GradePos = Pick<Technique, 'grade' | 'stage'>

/** 本次修炼的成功率 = 适合度 × 0.5^max(0, 有效品级差)（含小境界，见 effectiveDelta）；有效品级差不为正时就是适合度 */
export function techniqueSuccessRate(tech: Pick<Technique, 'compatibility'> & GradePos, playerRealmId: string): number {
  const d = Math.max(0, effectiveDelta(tech.grade, tech.stage, playerRealmId))
  return tech.compatibility * TECHNIQUES.higherGradeRateFactor ** d
}

/**
 * 从当前层升到下一层所需的经验：基础值（expPerLevel[当前层]）× 品级系数（有效品级差 d ≥ 0 时 × 2^d，为负时 × 0.5^-d），至少 1。
 * d 是含小境界的有效品级差（effectiveDelta），可以是小数。已圆满返回 0。
 */
export function expToNextLevel(tech: Pick<Technique, 'level'> & GradePos, playerRealmId: string): number {
  if (tech.level >= 4) return 0
  const base = TECHNIQUES.expPerLevel[tech.level]!
  const d = effectiveDelta(tech.grade, tech.stage, playerRealmId)
  const factor = d >= 0 ? TECHNIQUES.higherGradeExpFactor ** d : 0.5 ** -d
  return Math.max(1, Math.round(base * factor))
}

/** 被动型功法是否已失效：主角大境界序号 − 品级序号 ≥ passiveInvalidGap。属性型永不失效。 */
export function isTechniqueExpired(tech: Pick<Technique, 'type' | 'grade'>, playerRealmId: string): boolean {
  return tech.type === 'passive' && orderOf(playerRealmId) - orderOf(tech.grade) >= TECHNIQUES.passiveInvalidGap
}

/** 被动型功法的触发概率：未入门、已失效、属性型返回 0；否则实物的触发概率算法（有效品级差为正时加概率，有上限，不为正按同品级算）× 层系数 */
export function techniqueTriggerChance(tech: Technique, playerRealmId: string): number {
  if (tech.type !== 'passive' || tech.level <= 0) return 0
  if (isTechniqueExpired(tech, playerRealmId)) return 0
  const d = Math.max(0, effectiveDelta(tech.grade, tech.stage, playerRealmId))
  const base = Math.min(ITEMS.artifactBaseChance + ITEMS.artifactChancePerRealm * d, ITEMS.artifactMaxChance)
  return base * TECHNIQUES.levelFactor[tech.level]!
}

/** 属性型功法加多少战力 = 品级位置（大境界 + 小境界）的基础值 × attrRatio × 层系数；未入门或不是属性型是 0，永不失效 */
export function techniquePowerBonus(tech: Technique): number {
  if (tech.type !== 'attribute' || tech.level <= 0 || tech.effect !== POWER_EFFECT) return 0
  return gradeBasePower(tech.grade, tech.stage) * TECHNIQUES.attrRatio * TECHNIQUES.levelFactor[tech.level]!
}

/** 已挂载的功法数 */
export function mountedCount(game: Pick<GameState, 'techniques'>): number {
  return (game.techniques ?? []).filter((t) => t.mounted).length
}

/** 参悟：行囊里的功法物品移进功法列表，未入门、经验 0、不挂载 */
export function learnTechnique(game: GameState, itemId: string): ActionResult {
  if (game.status === 'dead') throw new Error('主角已坐化，无法参悟')
  const item = game.inventory.find((i) => i.id === itemId)
  if (!item) throw new Error('行囊里没有这件物品')
  if (item.effect !== 'technique' || !item.techniqueEffect) throw new Error(`${item.name}不是功法，无法参悟`)
  const tech: Technique = {
    id: item.id,
    name: item.name,
    kind: item.kind,
    description: item.description,
    grade: item.grade,
    stage: item.stage ?? 0,
    type: techniqueTypeOf(item.techniqueEffect),
    effect: item.techniqueEffect,
    compatibility: item.compatibility ?? (TECHNIQUES.compatibilityRange[0] + TECHNIQUES.compatibilityRange[1]) / 2,
    level: 0,
    exp: 0,
    mounted: false,
    obtainedYear: item.obtainedYear,
  }
  const next: GameState = {
    ...game,
    inventory: game.inventory.filter((i) => i.id !== itemId),
    techniques: [...game.techniques, tech],
  }
  return { game: next, events: [{ kind: 'system', text: `参悟《${tech.name}》，收入功法（${TECHNIQUE_TYPE_LABELS[tech.type]}，适合度 ${Math.round(tech.compatibility * 100)}%）` }] }
}

/** 挂载 / 卸下：已满 maxMounted 部时挂载报错；圆满的功法不能挂载（已经没有可修的了） */
export function setTechniqueMounted(game: GameState, techId: string, mounted: boolean): ActionResult {
  const tech = game.techniques.find((t) => t.id === techId)
  if (!tech) throw new Error('没有这部功法')
  if (tech.mounted === mounted) return { game, events: [] }
  if (mounted) {
    if (tech.level >= 4) throw new Error(`《${tech.name}》已修至圆满，无需再挂载`)
    if (mountedCount(game) >= TECHNIQUES.maxMounted) throw new Error(`最多只能挂载 ${TECHNIQUES.maxMounted} 部功法，请先卸下一部`)
  }
  const next: GameState = { ...game, techniques: game.techniques.map((t) => (t.id === techId ? { ...t, mounted } : t)) }
  return { game: next, events: [{ kind: 'system', text: mounted ? `挂载《${tech.name}》，打坐与游历时修炼` : `卸下《${tech.name}》` }] }
}

/** 掷出 years 年里的成功次数：不超过 exactYearsCap 年逐年掷骰；超过则用二项分布的正态近似。返回 [次数, 新随机数状态] */
function rollSuccesses(years: number, p: number, rng: number): [number, number] {
  if (years <= TECHNIQUES.exactYearsCap) {
    let n = 0
    let r = rng
    for (let i = 0; i < years; i++) {
      const [v, next] = nextRandom(r)
      r = next
      if (v < p) n++
    }
    return [n, r]
  }
  const [u1, r1] = nextRandom(rng)
  const [u2, r2] = nextRandom(r1)
  const z = Math.sqrt(-2 * Math.log(1 - u1)) * Math.cos(2 * Math.PI * u2)
  const mean = years * p
  const sd = Math.sqrt(years * p * (1 - p))
  return [Math.min(years, Math.max(0, Math.round(mean + sd * z))), r2]
}

/**
 * 逐年修炼已挂载的功法（打坐、游历时调用；years 是实际过去的年数）。
 * 每部功法每年按成功率掷一次骰，成功经验 +1；年数超过 exactYearsCap 时改用二项分布的正态近似（期望值加随机）。
 * 升层后剩余经验带入下一层；到圆满停止，多出来的经验作废，并自动卸下。成功率按调用时主角的境界算。
 */
export function trainTechniques(game: GameState, years: number): ActionResult {
  const events: GameEvent[] = []
  if (!(years > 0) || !game.techniques.some((t) => t.mounted && t.level < 4)) return { game, events }
  const realmId = game.realm.realmId
  let rng = game.rng
  const techniques = game.techniques.map((t) => {
    if (!t.mounted || t.level >= 4) return t
    const [successes, next] = rollSuccesses(years, techniqueSuccessRate(t, realmId), rng)
    rng = next
    let cur = { ...t }
    let left = successes
    let gained = 0
    const ups: string[] = []
    while (left > 0 && cur.level < 4) {
      const need = expToNextLevel(cur, realmId)
      const take = Math.min(left, need - cur.exp)
      cur.exp += take
      left -= take
      gained += take
      if (cur.exp >= need) {
        cur = { ...cur, level: (cur.level + 1) as TechniqueLevel, exp: 0 }
        ups.push(`《${cur.name}》修炼至${techniqueLevelName(cur)}`)
      }
    }
    if (gained > 0) events.push({ kind: 'system', text: `《${cur.name}》参悟有得，参悟 +${gained}` })
    for (const text of ups) events.push({ kind: 'system', text })
    if (cur.level >= 4) {
      cur.mounted = false
      events.push({ kind: 'system', text: `《${cur.name}》已臻圆满，自动卸下` })
    }
    return cur
  })
  return { game: { ...game, rng, techniques }, events }
}

/** 触发的被动效果：实物或功法。Item 满足这个结构（source 缺省按实物算） */
export interface Triggered {
  name: string
  effect: Item['effect']
  source?: 'artifact' | 'technique'
}

/**
 * 掷这个模块里所有有效的被动功法的触发：已入门、未失效的被动功法各自独立掷骰（不需要挂载）。
 * 返回触发的功法（source = 'technique'）和带着更新后 rng 的 game。
 */
export function rollTechniquePassives(game: GameState, module: ArtifactModule): { triggered: Triggered[]; game: GameState } {
  let rng = game.rng
  const triggered: Triggered[] = []
  for (const t of game.techniques) {
    if (t.type !== 'passive' || ARTIFACT_MODULES[t.effect] !== module) continue
    const chance = techniqueTriggerChance(t, game.realm.realmId)
    if (chance <= 0) continue
    const [v, next] = nextRandom(rng)
    rng = next
    if (v < chance) triggered.push({ name: t.name, effect: t.effect, source: 'technique' })
  }
  return { triggered, game: rng === game.rng ? game : { ...game, rng } }
}

/**
 * 统一掷某个模块里的被动触发：先掷实物（rollArtifacts），再掷功法（rollTechniquePassives），
 * 返回的列表里能用 source 区分来源。随机数状态依次写回。
 */
export function rollPassives(game: GameState, module: ArtifactModule): { triggered: Triggered[]; game: GameState } {
  const a = rollArtifacts(game, module)
  const t = rollTechniquePassives(a.game, module)
  return { triggered: [...a.triggered, ...t.triggered], game: t.game }
}
