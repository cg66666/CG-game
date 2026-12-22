// 物品系统数据【草稿】：由 Claude 拟定，作者可改。改这里的数字和文字即可，不用动其他文件。
//
// 物品分两类：
// - 消耗品：用一次就消失。效果三种：加修为（exp）、加下一次突破的成功率（breakthrough）、疗伤（heal，下一次落败不必养伤）。
// - 实物：被动生效，挂在具体的模块上（战斗 / 打坐 / 交际）。当前在哪个模块里，和这个模块相关的所有实物同时生效，
//   各自独立掷骰，不需要装备。实物品级（境界）低于主角当前大境界就失效；高于则触发概率增加，高得越多越大。
// - 小境界（用户 2026-12-08 定，数值草稿，作者可改）：除消耗品外的实物和功法在大境界之外还带小境界（Item.stage / Technique.stage，下标 0 起），
//   区分同一大境界内的强弱。强度位置 = 大境界差 + stageWeight × stageFraction（只看物品自己的小境界）：
//   影响属性加成（basePower 曲线）、被动触发概率、功法修炼难度和估值；实物失效、被动功法失效仍只看大境界。掉落时按 rollItemStage 掷。
// 效果的数值全由代码定，AI 只写外观和来历。
import { getRealm, requiredCultivation, type RealmState } from '../modules/realm'
import { nextRandom } from '../random'
import type { GameState } from './index'
import type { Item } from './item'

export type ItemCategory = 'consumable' | 'artifact'
export type ConsumableEffect = 'exp' | 'breakthrough' | 'heal'
export type ArtifactEffect =
  | 'combatWin'
  | 'combatExp'
  | 'combatGuard'
  | 'meditationExp'
  | 'socialFavor'
  | 'attrPower'
/** 功法是实物里的一种（effect = 'technique'）：具体的类型、效果、适合度见 Item.techniqueEffect / compatibility 和 techniques.ts */
export type ItemEffect = ConsumableEffect | ArtifactEffect | 'technique'
/** 实物挂在哪个模块上；passive 是常驻（属性实物），不需要触发 */
export type ArtifactModule = 'combat' | 'meditation' | 'social' | 'passive'

export const CATEGORY_LABELS: Record<ItemCategory, string> = { consumable: '消耗品', artifact: '实物' }

/** 每种实物效果属于哪个模块 */
export const ARTIFACT_MODULES: Record<ArtifactEffect, ArtifactModule> = {
  combatWin: 'combat',
  combatExp: 'combat',
  combatGuard: 'combat',
  meditationExp: 'meditation',
  socialFavor: 'social',
  attrPower: 'passive',
}

/** 模块的显示名 */
export const ARTIFACT_MODULE_LABELS: Record<ArtifactModule, string> = { combat: '实战', meditation: '打坐', social: '交际', passive: '常驻' }

export const EFFECT_LABELS: Record<ItemEffect, string> = {
  technique: '功法，参悟后挂载修炼',
  exp: '服用后增加修为',
  breakthrough: '服用后提高下一次突破的成功率',
  heal: '服用后下一次落败不必养伤',
  combatWin: '战斗中有几率提高胜率',
  combatExp: '战斗胜利时有几率获得更多修为',
  combatGuard: '战斗落败时有几率护住修为不失',
  meditationExp: '打坐时有几率获得更多修为',
  socialFavor: '交际时有几率更易结交',
  attrPower: '常驻提升战力',
}

/** 实物发动时的文字：event 用在事件「X发动：…」，story 用在结局叙事的「这一战中发动的宝物」 */
export const ARTIFACT_NOTES: Record<ArtifactEffect, { event: string; story: string }> = {
  combatWin: { event: '提高胜算', story: '助你扭转战局' },
  combatExp: { event: '多得修为', story: '胜利时让你所得更丰' },
  combatGuard: { event: '护住修为', story: '落败时护住修为' },
  meditationExp: { event: '修为精进更快', story: '打坐时让修为精进更快' },
  socialFavor: { event: '更易结交', story: '让人更愿与你结交' },
  // 属性实物常驻生效，不会「发动」，这里只是占位
  attrPower: { event: '战力常驻', story: '增添实力' },
}

export const ITEMS = {
  /** 只出消耗品的品级：作者定，炼体境没有实物和功法（这些品级的物品掷到实物时改成消耗品） */
  consumableOnlyGrades: ['lianti'] as readonly string[],
  /** 功法的最高品级：作者定，苍穹境以上（轮回境起）没有功法，以后由其他模块替代；品级更高的实物掷到功法时改掷其他实物效果 */
  techniqueMaxGrade: 'cangqiong',
  /** 战利品是消耗品还是实物的权重 */
  categoryWeights: { consumable: 0.6, artifact: 0.4 } satisfies Record<'consumable' | 'artifact', number>,
  consumableEffectWeights: { exp: 0.5, breakthrough: 0.3, heal: 0.2 } satisfies Record<ConsumableEffect, number>,
  // socialFavor 暂时不掉（权重 0，等交际二期再给）；原来四种属性实物各 0.085，合并成一种战力实物 attrPower 0.34，其余不变（合计 1）
  artifactEffectWeights: {
    combatWin: 0.1275,
    combatExp: 0.1275,
    combatGuard: 0.102,
    meditationExp: 0.153,
    socialFavor: 0,
    attrPower: 0.34,
    // 功法（草稿）：实物里掉率较低的一种，约占战利品的 6%；掉出后再按 techniques.ts 的 TECHNIQUES 掷类型、效果和适合度
    technique: 0.15,
  } satisfies Record<ArtifactEffect | 'technique', number>,
  /** 修为丹：当前小境界所需修为 × 此比例 ×（1 + 品级高出的大境界数）；品级低于主角时 × 0.5^低的境界数 */
  expRatio: 0.15,
  /** 破境丹：+此值 ×（1 + 高出数）；低于时 × 0.5^低的数；可叠加，下一次突破时全部用掉（最终仍受 maxRate 上限） */
  breakthroughBonus: 0.05,
  /** 实物同境界的触发概率 */
  artifactBaseChance: 0.2,
  /** 每高一个大境界增加的触发概率 */
  artifactChancePerRealm: 0.1,
  artifactMaxChance: 0.8,
  /** 触发后这一战所有胜负掷骰的胜率增加（多件叠加） */
  combatWinBonus: 0.15,
  /** 触发后胜利经验 ×（1 + 此值 × 触发件数） */
  combatExpBonus: 0.5,
  /** 触发后这次打坐速度 ×（1 + 此值 × 触发件数），仍然最多到临破线 */
  meditationExpBonus: 0.5,
  /**
   * 小境界的权重（用户 2026-12-08 定，数值草稿，作者可改）：最高小境界相当于高 stageWeight 个大境界。
   * 0.5 与 basePower「同大境界内翻一倍、跨大境界 ×4」的曲线一致（2 = 4^0.5）。
   */
  stageWeight: 0.5,
  /**
   * 掉落时小境界在基准上的偏移及权重（用户 2026-12-08 定，数值草稿，作者可改）：
   * 基准见 rollItemStage（同大境界取参照的小境界，品级更高取 0，更低取最高）；结果截断到该大境界的小境界范围。
   */
  stageOffsetWeights: [
    [-1, 0.2],
    [0, 0.5],
    [1, 0.2],
    [2, 0.08],
    [3, 0.02],
  ] as ReadonlyArray<readonly [offset: number, weight: number]>,
}

const orderOf = (realmId: string): number => {
  const r = getRealm(realmId)
  if (!r) throw new Error(`未知境界：${realmId}`)
  return r.order
}

/** 物品品级比主角当前大境界高几个大境界（负数表示低） */
export function gradeDelta(itemGrade: string, playerRealmId: string): number {
  return orderOf(itemGrade) - orderOf(playerRealmId)
}

/** 品级对效果强度的倍率：同境界 1，每高一个大境界 +1；低于主角时每低一个大境界减半 */
export function gradePower(itemGrade: string, playerRealmId: string): number {
  const d = gradeDelta(itemGrade, playerRealmId)
  return d >= 0 ? 1 + d : 0.5 ** -d
}

/** 品级（大境界）里有几个小境界；没有划分、道境（步数不定）或未知境界算 1 */
export function gradeStageCount(grade: string): number {
  const r = getRealm(grade)
  if (!r || r.flags.dynamicSteps) return 1
  return Math.max(1, r.stages.length)
}

/** 把小境界下标截断到这个品级的范围 [0, 小境界数 − 1]；缺省、非数字按 0 */
export function clampStage(grade: string, stage: number | undefined): number {
  const n = gradeStageCount(grade)
  const s = typeof stage === 'number' && Number.isFinite(stage) ? Math.floor(stage) : 0
  return Math.min(n - 1, Math.max(0, s))
}

/** 小境界在大境界内的位置：stage /（小境界数 − 1），0 到 1；小境界数为 1 时取 0。缺 stage（旧物品）按 0 */
export function stageFraction(grade: string, stage?: number): number {
  const n = gradeStageCount(grade)
  if (n <= 1) return 0
  return clampStage(grade, stage) / (n - 1)
}

/**
 * 有效品级差：大境界差 + ITEMS.stageWeight × stageFraction（只看物品自己的小境界，不看主角的小境界）。
 * 缺 stage 时等于 gradeDelta，数值和加小境界之前一样。
 */
export function effectiveDelta(grade: string, stage: number | undefined, playerRealmId: string): number {
  return gradeDelta(grade, playerRealmId) + ITEMS.stageWeight * stageFraction(grade, stage)
}

/** 显示用的品级名：有 stage 时是该大境界的小境界全名（如「星辰境中期」「炼体三境」「月境」），没有时是大境界名 */
export function gradeLabel(grade: string, stage?: number): string {
  const r = getRealm(grade)
  if (!r) return grade
  if (stage === undefined || r.flags.dynamicSteps || r.stages.length === 0) return r.name
  return r.stages[clampStage(grade, stage)] ?? r.name
}

/**
 * 掷一件实物 / 功法的小境界（消耗品不要调用）。基准：品级与参照（ref）同大境界取 ref 的小境界，品级更高取 0，更低取最高小境界；
 * 再按 ITEMS.stageOffsetWeights 掷偏移，截断到 [0, 小境界数 − 1]。固定消耗一个随机数。返回 [小境界下标, 新随机数状态]。
 * ref：战利品用敌人的境界位置，机缘拾得和交易货物用主角当前境界。
 */
export function rollItemStage(rng: number, grade: string, ref: Pick<RealmState, 'realmId' | 'stage'>): [number, number] {
  const n = gradeStageCount(grade)
  const d = gradeDelta(grade, ref.realmId)
  const base = d === 0 ? ref.stage : d > 0 ? 0 : n - 1
  const [v, next] = nextRandom(rng)
  const weights = ITEMS.stageOffsetWeights
  const total = weights.reduce((a, [, w]) => a + w, 0)
  let acc = 0
  let offset = weights[weights.length - 1]![0]
  for (const [o, w] of weights) {
    acc += w
    if (v * total < acc) {
      offset = o
      break
    }
  }
  return [Math.min(n - 1, Math.max(0, base + offset)), next]
}

export function isConsumable(item: Item): boolean {
  return item.category === 'consumable'
}

/** 实物是否已失效：品级低于主角当前大境界。没有效果的实物也算无效（返回 false，由界面写「无效果」）。 */
export function isArtifactExpired(item: Item, playerRealmId: string): boolean {
  return item.category === 'artifact' && item.effect !== 'technique' && gradeDelta(item.grade, playerRealmId) < 0
}

/** 实物触发概率：低于主角大境界返回 0（失效，只看大境界）；否则 min(基础 + 每境 × max(0, 有效品级差), 上限)，有效品级差含小境界（effectiveDelta）。消耗品、无效果的实物和常驻的属性实物（不需要触发）返回 0。 */
export function artifactTriggerChance(item: Item, playerRealmId: string): number {
  if (item.category !== 'artifact' || item.effect === null || item.effect === 'technique') return 0
  if (ARTIFACT_MODULES[item.effect as ArtifactEffect] === 'passive') return 0
  const d = gradeDelta(item.grade, playerRealmId)
  if (d < 0) return 0
  const e = Math.max(0, effectiveDelta(item.grade, item.stage, playerRealmId))
  return Math.min(ITEMS.artifactBaseChance + ITEMS.artifactChancePerRealm * e, ITEMS.artifactMaxChance)
}

/** 消耗品效果的数值：exp 返回修为增量，breakthrough 返回成功率加成，heal 和非消耗品返回 null */
export function consumableValue(item: Item, realm: RealmState): number | null {
  if (item.category !== 'consumable') return null
  const power = gradePower(item.grade, realm.realmId)
  if (item.effect === 'exp') return Math.max(1, Math.round(requiredCultivation(realm) * ITEMS.expRatio * power))
  if (item.effect === 'breakthrough') return Math.round(ITEMS.breakthroughBonus * power * 10_000) / 10_000
  return null
}

/**
 * 掷实物的触发：这个模块里所有有效的实物各自独立掷骰（失效的不掷）。
 * 返回触发的实物，game 带着更新后的 rng。
 */
export function rollArtifacts(game: GameState, module: ArtifactModule): { triggered: Item[]; game: GameState } {
  let rng = game.rng
  const triggered: Item[] = []
  for (const item of game.inventory) {
    if (item.category !== 'artifact' || item.effect === null || item.effect === 'technique') continue
    if (ARTIFACT_MODULES[item.effect as ArtifactEffect] !== module) continue
    const chance = artifactTriggerChance(item, game.realm.realmId)
    if (chance <= 0) continue
    const [v, next] = nextRandom(rng)
    rng = next
    if (v < chance) triggered.push(item)
  }
  return { triggered, game: rng === game.rng ? game : { ...game, rng } }
}

/** 触发的实物里属于某种效果的有几件 */
export function countEffect(triggered: { effect: ItemEffect | null }[], effect: ArtifactEffect): number {
  return triggered.filter((i) => i.effect === effect).length
}
