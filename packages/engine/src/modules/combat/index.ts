import { defineModule } from '../../module'
import { COMBAT, ELEMENTS, TERRAINS, TIER_LABELS, rewardRatioFor, tierOfOffset, type Tier } from './data'
import {
  CATEGORY_LABELS,
  DEFAULT_DAO_STEPS,
  EFFECT_LABELS,
  ITEMS,
  TECHNIQUE_EFFECT_LABELS,
  TECHNIQUE_TYPE_LABELS,
  rollLootTraits,
  gradeLabel,
  techniqueTypeOf,
  ARTIFACT_NOTES,
  artifactEvent,
  clampYears,
  enemyPower,
  playerAttributes,
  ATTRIBUTE_NUMBERS,
  playerPower,
  powerComparisonText,
  realmGap,
  winChanceByPower,
  countEffect,
  elapse,
  gainExternalExperience,
  lifespanOf,
  spendTime,
  type ActionResult,
  type ArtifactEffect,
  type GameEvent,
  type GameState,
  type Item,
  type Triggered,
  type ItemCategory,
  type ItemData,
  type ItemEffect,
} from '../../game'
import { nextRandom } from '../../random'
import { MAP_SCALES, mapTierOf } from '../map'
import { REALMS, getRealm, requiredCultivation, stageCount, type RealmState } from '../realm'
import { companionAllies } from '../social/companions'

export * from './data'
export * from './schemas'

/** 一次抉择的安排（内容由 AI 现场生成，这里只定限时与否） */
export interface ChoicePlan {
  timed: boolean
  /** 限时抉择的秒数；不限时为 null */
  timeLimitSeconds: number | null
}

/** 一场战斗开打前由代码定好的安排 */
export interface BattlePlan {
  /** 敌人比主角高几个小境界（负数为低） */
  offset: number
  /** 由偏移得出的强弱档，用于提示词的「弱于 / 相当于 / 强于 / 远强于」 */
  tier: Tier
  enemyRealm: RealmState
  /** 敌人战力 = 敌人位置的境界基础值 × 随机(0.9–1.1)，开打前就定好 */
  enemyPower: number
  /** 「修士」/「异类」两大类，或已知对手的身份（如「散修」「行商」） */
  kind: string
  /** 敌人是不是人；旧存档里的安排没有这个字段，按不是处理 */
  human?: boolean
  terrain: string
  element: string
  choices: ChoicePlan[]
  /** 战力对比胜率（含大境界除法，不含抉择和宝物加成）≥ 1：战力碾压，resolveBattle 直接判为胜利、不掷骰；抉择照常安排，只影响叙事和复盘（用户 2026-12-04 定每场都有抉择） */
  autoWin?: boolean
  /** 战利品的品级（大境界的 realmId）；没有战利品时不存在。不对玩家透露，胜利后才拿得到 */
  lootGrade?: string
  /** 战利品的小境界下标（实物和功法有，消耗品没有），以敌人的境界位置为参照掷定（用户 2026-12-08 定，见 rollItemStage） */
  lootStage?: number
  /** 战利品的类别（消耗品 / 实物）和效果，掉落时由代码决定；AI 只写外观和来历 */
  lootCategory?: ItemCategory
  lootEffect?: ItemEffect
  /** 战利品是功法（lootEffect = 'technique'）时的具体效果和适合度（学习成功率），掉落时掷定 */
  lootTechniqueEffect?: ArtifactEffect
  lootCompatibility?: number
  /** 敌人是否带战利品（= lootGrade 有值） */
  hasLoot: boolean
  /** 并肩作战的人（交际的同行者和「相助」）：战力和主角相加，境界压制按己方对敌最有利的一人算 */
  allies?: BattleAlly[]
}

export interface BattleAlly {
  name: string
  realm: RealmState
  /** 他出的战力（已按比例打过折） */
  power: number
}

export type BattleOutcome = 'win' | 'escape' | 'defeat'

export const OUTCOME_LABELS: Record<BattleOutcome, string> = { win: '胜利', escape: '成功逃遁', defeat: '落败' }

/** 抉择时由代码固定加的逃跑选项的名字（不是 AI 选项，没有评级，不参与打乱顺序）；界面上显示成「设法脱身（逃跑）」 */
export const ESCAPE_CHOICE_TEXT = '设法脱身'

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** 主动逃跑的成功率：clamp(activeBase + 运 / 250, activeMin, activeMax) */
export function activeEscapeChance(luck: number): number {
  const e = COMBAT.escape
  return clamp(e.activeBase + (Number.isFinite(luck) ? luck : 0) / 250, e.activeMin, e.activeMax)
}

/** 最终掷骰输了以后自动逃掉的几率：clamp(运 / 200, 0, autoOnLossMax) */
export function autoEscapeChance(luck: number): number {
  const e = COMBAT.escape
  return clamp((Number.isFinite(luck) ? luck : 0) * e.autoOnLossPerLuck, 0, e.autoOnLossMax)
}

/**
 * 玩家在抉择时选了「设法脱身」：用 game.rng 掷一次主动逃跑成功率。
 * 成功：战斗立刻结束，调用方改用 applyBattleResult(…, 'escape') 结算，后面的抉择不再出现；
 * 失败：这次抉择按选了评级最低的选项处理（调用方用 timeoutAnswer 取那个选项），战斗继续。
 * 只返回新的随机数状态，不改运（运在结算时扣）。
 */
export function rollActiveEscape(game: GameState): { success: boolean; game: GameState } {
  const [v, rng] = nextRandom(game.rng)
  return { success: v < activeEscapeChance(game.luck), game: { ...game, rng } }
}

const fmt = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 0 })

function lastStage(realmId: string): number {
  const realm = getRealm(realmId)
  if (!realm) throw new Error(`未知境界：${realmId}`)
  return realm.flags.dynamicSteps ? DEFAULT_DAO_STEPS - 1 : Math.max(0, realm.stages.length - 1)
}

function makeState(realmId: string, stage: number): RealmState {
  const realm = getRealm(realmId)
  const s: RealmState = { realmId, stage, cultivation: 0 }
  if (realm?.flags.dynamicSteps) s.daoSteps = DEFAULT_DAO_STEPS
  return s
}

/** 往上走一个小境界：最后一个小境界则进入下一个大境界的第一个小境界；到顶返回 null */
function stepUp(s: RealmState): RealmState | null {
  if (s.stage + 1 < stageCount(s)) return { ...s, stage: s.stage + 1 }
  const here = getRealm(s.realmId)
  const next = here && REALMS.find((r) => r.order === here.order + 1)
  return next ? makeState(next.id, 0) : null
}

/** 往下走一个小境界：第一个小境界则落到上一个大境界的最后一个小境界；到底返回 null */
function stepDown(s: RealmState): RealmState | null {
  if (s.stage > 0) return { ...s, stage: s.stage - 1 }
  const here = getRealm(s.realmId)
  const prev = here && REALMS.find((r) => r.order === here.order - 1)
  return prev ? makeState(prev.id, lastStage(prev.id)) : null
}

/**
 * 按偏移算出敌人所在的境界位置（修为不重要，记 0）：offset 为正往上、为负往下，逐个小境界移动，
 * 可以跨进相邻的大境界，到顶（创世圆满）或到底（炼体一境）就停住。道境里沿用主角的步数。
 */
export function enemyRealmFor(player: RealmState, offset: number): RealmState {
  if (!getRealm(player.realmId)) throw new Error(`未知境界：${player.realmId}`)
  let cur: RealmState = { ...player, cultivation: 0 }
  for (let i = 0; i < Math.abs(offset); i++) {
    const next = offset > 0 ? stepUp(cur) : stepDown(cur)
    if (!next) break
    cur = next
  }
  return cur
}

/** 敌人比主角高几个小境界（负数为低）：enemyRealmFor 的反算，用于直接指定了对手境界的战斗 */
export function stageOffset(player: RealmState, enemy: RealmState): number {
  // 正数表示 s 还没走到（低于）敌人的位置
  const short = (s: RealmState) => getRealm(enemy.realmId)!.order - getRealm(s.realmId)!.order || enemy.stage - s.stage
  const dir = Math.sign(short(player))
  let cur = player
  let n = 0
  while (dir !== 0 && Math.sign(short(cur)) === dir) {
    const next = dir > 0 ? stepUp(cur) : stepDown(cur)
    if (!next) break
    cur = next
    n += dir
  }
  return n
}

/** 这一战我方的战力和大境界差（有并肩的人时：战力相加，境界差取己方对敌最有利的一人） */
function ourSide(game: GameState, enemyRealm: RealmState, allies: readonly BattleAlly[] = []): { power: number; gap: number } {
  let power = playerPower(game)
  let gap = realmGap(game.realm, enemyRealm)
  for (const ally of allies) {
    power += ally.power
    gap = Math.max(gap, realmGap(ally.realm, enemyRealm))
  }
  return { power, gap }
}

/**
 * 按一个 [0, 1) 的随机数判定战利品品级：从最高的一档往下累加概率，落入哪档就是哪档的品级，都没落入返回 undefined。
 * 品级 = 主角当前大境界往上数 offset 个大境界，超出最高境界取最高境界。
 */
export function rollLootGrade(roll: number, playerRealmId: string): string | undefined {
  const here = getRealm(playerRealmId)
  if (!here) throw new Error(`未知境界：${playerRealmId}`)
  const top = REALMS[REALMS.length - 1]!
  let acc = 0
  for (const { offset, chance } of [...COMBAT.lootGradeChances].sort((a, b) => b.offset - a.offset)) {
    acc += chance
    if (roll < acc) return (REALMS.find((r) => r.order === here.order + offset) ?? top).id
  }
  return undefined
}

/** 按权重表（键 → 权重）抽一个键 */
/** 填进 enemy.md 的 loot 变量：没有战利品是「无」，有则写明品级、类别和效果 */
export function lootPromptText(plan: BattlePlan): string {
  if (!plan.lootGrade) return '无'
  const parts = [`有，品级：${gradeLabel(plan.lootGrade, plan.lootStage)}`]
  if (plan.lootEffect === 'technique' && plan.lootTechniqueEffect) {
    // 如「类别：实物·功法（被动型），效果：战斗中有几率提高胜率」
    const effect = plan.lootTechniqueEffect
    parts.push(`类别：实物·功法（${TECHNIQUE_TYPE_LABELS[techniqueTypeOf(effect)]}）`)
    parts.push(`效果：${TECHNIQUE_EFFECT_LABELS[effect] ?? EFFECT_LABELS[effect]}`)
    return parts.join('，')
  }
  if (plan.lootCategory) parts.push(`类别：${CATEGORY_LABELS[plan.lootCategory]}`)
  if (plan.lootEffect) parts.push(`效果：${EFFECT_LABELS[plan.lootEffect]}`)
  return parts.join('，')
}

/** 填进 enemy.md 的 kind 变量：两大类写成一句说明，已知对手的身份原样返回 */
export function enemyKindText(plan: BattlePlan): string {
  if (plan.kind === '修士') return '修士（人），门派、路数、身份自由发挥'
  if (plan.kind === '异类') return '异类（不是人），妖兽、傀儡、邪灵、古尸、异虫、山精草怪等均可，也可以是更新奇的东西'
  return plan.kind
}

/** enemy.md 里按敌人境界取的变量：境界描述与地图层级（写法同交际的 meetingPromptVars） */
export function enemyRealmVars(plan: BattlePlan): { enemyRealmDescription: string; mapLayer: string; mapSpan: string } {
  const realm = getRealm(plan.enemyRealm.realmId)
  const scale = MAP_SCALES[Math.min(mapTierOf(realm?.order ?? 1), MAP_SCALES.length - 1)]!
  return { enemyRealmDescription: realm?.description ?? '', mapLayer: scale.name, mapSpan: scale.span }
}

/** 按权重抽下标，返回 [下标, 新随机数状态] */
function pickWeighted(weights: readonly number[], rng: number): [number, number] {
  const [v, next] = nextRandom(rng)
  const total = weights.reduce((a, b) => a + b, 0)
  let acc = 0
  for (let i = 0; i < weights.length; i++) {
    acc += weights[i]!
    if (v * total < acc) return [i, next]
  }
  return [weights.length - 1, next]
}

function pickOne<T>(list: readonly T[], rng: number): [T, number] {
  const [v, next] = nextRandom(rng)
  return [list[Math.min(list.length - 1, Math.floor(v * list.length))]!, next]
}

/**
 * 掷出这一场战斗的安排：对手强弱、敌人境界、灵感词、抉择次数及各次是否限时。随机数状态写回返回的 game。
 * options.terrain 指定地形（游历事件、在所在地历练用）；不传时从词库随机抽（两种情况消耗的随机数一样多）。
 * 已知对手（如交易里抢夺的行商）：options.offset 指定敌人比主角高几个小境界（不掷强弱，随机数照样消耗一个），
 * options.noLoot 为 true 时不带战利品（对手的所得由调用方另行结算）。
 * options.enemyRealm 直接指定对手境界（offset 由它反算，优先于 options.offset）；enemyPowerFactor 给对手战力打折；
 * kind 指定对手的身份（传了就按已知的人处理，human = true；不传按 COMBAT.humanChance 掷「修士 / 异类」，两种情况消耗的随机数一样多）；ally 是并肩作战的人，同行者（companionAllies）自动并入、排在它前面。
 * 新选项都不传、也没有同行者时行为和随机数消耗与原来完全一样。
 */
export function planBattle(
  game: GameState,
  options: {
    terrain?: string
    offset?: number
    noLoot?: boolean
    enemyRealm?: RealmState
    enemyPowerFactor?: number
    ally?: BattleAlly
    kind?: string
  } = {},
): { plan: BattlePlan; game: GameState } {
  if (game.status === 'dead') throw new Error('主角已坐化，无法外出历练')

  const [count, r1] = pickWeighted(COMBAT.choiceCountWeights, game.rng)
  const [offsetIndex, r2] = pickWeighted(
    COMBAT.offsetWeights.map((w) => w.weight),
    r1,
  )
  const offset = options.enemyRealm
    ? stageOffset(game.realm, options.enemyRealm)
    : (options.offset ?? COMBAT.offsetWeights[offsetIndex]!.offset)
  const [kindRoll, r3] = nextRandom(r2)
  const human = options.kind !== undefined || kindRoll < COMBAT.humanChance
  const [pickedTerrain, r4] = pickOne(TERRAINS, r3)
  const terrain = options.terrain ?? pickedTerrain
  const [element, r5] = pickOne(ELEMENTS, r4)

  let rng = r5
  const choices: ChoicePlan[] = []
  for (let i = 0; i < count; i++) {
    const [v, next] = nextRandom(rng)
    rng = next
    const timed = v < COMBAT.timedChance
    choices.push({ timed, timeLimitSeconds: timed ? COMBAT.timeLimitSeconds : null })
  }

  // 敌人的位置和战力（敌人没有宝物）
  const enemyRealm = options.enemyRealm ? { ...options.enemyRealm, cultivation: 0 } : enemyRealmFor(game.realm, offset)
  const [rolledPower, rPower] = enemyPower(enemyRealm, rng)
  const power = rolledPower * (options.enemyPowerFactor ?? 1)
  rng = rPower

  const [lootRoll, r6] = nextRandom(rng)
  const lootGrade = options.noLoot ? undefined : rollLootGrade(lootRoll, game.realm.realmId)
  // 有战利品时再掷类别和效果
  let rngAfter = r6
  let lootCategory: ItemCategory | undefined
  let lootEffect: ItemEffect | undefined
  let lootTechniqueEffect: ArtifactEffect | undefined
  let lootCompatibility: number | undefined
  let lootStage: number | undefined
  if (lootGrade !== undefined) {
    // 类别、效果、功法特质、小境界：和机缘拾得走同一套（game/loot.ts 的 rollLootTraits）；小境界以敌人的境界位置为参照，消耗品不掷
    const [traits, r] = rollLootTraits(rngAfter, lootGrade, enemyRealm)
    rngAfter = r
    lootCategory = traits.category
    lootEffect = traits.effect
    lootTechniqueEffect = traits.techniqueEffect
    lootCompatibility = traits.compatibility
    lootStage = traits.stage
  }

  // 战力对比胜率 p ≥ 1：战力碾压，结果必胜；抉择照常安排（用户 2026-12-04 定：每场战斗都要有抉择），抉择只影响叙事和复盘，不影响胜负
  const allies = [...companionAllies(game), ...(options.ally ? [options.ally] : [])]
  const side = ourSide(game, enemyRealm, allies)
  const autoWin = winChanceByPower(side.power / power, side.gap) >= 1

  const plan: BattlePlan = {
    offset,
    tier: tierOfOffset(offset),
    enemyRealm,
    enemyPower: power,
    kind: options.kind ?? (human ? '修士' : '异类'),
    human,
    terrain,
    element,
    choices,
    hasLoot: lootGrade !== undefined,
  }
  if (allies.length > 0) plan.allies = allies
  if (autoWin) plan.autoWin = true
  if (lootGrade !== undefined) plan.lootGrade = lootGrade
  if (lootStage !== undefined) plan.lootStage = lootStage
  if (lootCategory !== undefined) plan.lootCategory = lootCategory
  if (lootEffect !== undefined) plan.lootEffect = lootEffect
  if (lootTechniqueEffect !== undefined) plan.lootTechniqueEffect = lootTechniqueEffect
  if (lootCompatibility !== undefined) plan.lootCompatibility = lootCompatibility
  return { plan, game: { ...game, rng: rngAfter } }
}

/**
 * 抉择修正后的胜率：战力对比胜率 + 各次评级加成之和（COMBAT.ratingBonus）+ 实物加成，限制在 [minWinChance, maxWinChance（1）]。
 * 对方高 n 个大境界时（realmGap = −n），正向的评级加成（上策、中策）也除以 realmSuppression^n，负向的（下策、败招）不除；
 * 你高大境界或同大境界不除。实物 / 功法的「提高胜率」加成（bonus）照加，不除。
 * @param base 战力对比胜率（winChanceByPower，已含大境界除法，< 1）
 * @param ratings 每次抉择选项的评级（4 上策、3 中策、2 下策、1 败招）
 * @param bonus 实物（combatWin）带来的胜率加成
 * @param gap 大境界差（主角大境界序号 − 敌人大境界序号），缺省 0
 */
export function winChanceWithAnswers(base: number, ratings: number[], bonus = 0, gap = 0): number {
  const divisor = gap < 0 ? ATTRIBUTE_NUMBERS.realmSuppression ** -gap : 1
  const fromChoices = ratings.reduce((sum, r) => {
    const v = ratingBonusOf(r)
    return sum + (v > 0 ? v / divisor : v)
  }, 0)
  return Math.min(COMBAT.maxWinChance, Math.max(COMBAT.minWinChance, base + fromChoices + bonus))
}

function ratingBonusOf(rating: number): number {
  const v = COMBAT.ratingBonus[rating]
  if (v === undefined) throw new Error(`未知评级：${rating}`)
  return v
}

/** 我方战力（主角，加上并肩的人）/ 敌人战力 */
export function powerRatio(game: GameState, plan: BattlePlan): number {
  return ourSide(game, plan.enemyRealm, plan.allies).power / plan.enemyPower
}

/** 实力对比的一句话（提示词的 power 变量）；敌人境界高于主角、主角又有属性实物加成时补一句「（你有宝物加持）」 */
export function battlePowerText(game: GameState, plan: BattlePlan): string {
  // 「宝物加持」：属性实物或属性型功法带来的战力（机缘不算宝物）
  const boosted = plan.offset >= 1 && playerAttributes(game).entries[0]!.sources.some((s) => s.kind === 'item' || s.kind === 'technique')
  const text = powerComparisonText(powerRatio(game, plan), boosted)
  return plan.allies?.length ? `${text}（${plan.allies.map((a) => a.name).join('、')}与你并肩迎敌）` : text
}

/** 触发的战斗实物（combatWin）给这一战所有胜负掷骰增加的胜率 */
export function combatWinBonus(triggered: Triggered[]): number {
  return countEffect(triggered, 'combatWin') * ITEMS.combatWinBonus
}

/**
 * 这一战中真正发挥了作用的实物：combatWin 总是算；combatExp 只在胜利时；combatGuard 只在落败时。
 * 用于事件和结局叙事的「发动的宝物」。
 */
export function activeArtifacts<T extends Triggered>(triggered: T[], outcome: BattleOutcome): T[] {
  return triggered.filter(
    (i) =>
      i.effect === 'combatWin' ||
      (i.effect === 'combatExp' && outcome === 'win') ||
      (i.effect === 'combatGuard' && outcome === 'defeat'),
  )
}

/** 填进 narrate-ending.md 的 artifacts 变量：每行一件，如「玄龟甲：落败时护住修为」，功法写成「《XX》：效果说明」；没有就填「（无）」 */
export function artifactsPromptText(triggered: Triggered[], outcome: BattleOutcome): string {
  const list = activeArtifacts(triggered, outcome)
  if (list.length === 0) return '（无）'
  return list.map((i) => `${i.source === 'technique' ? `《${i.name}》` : i.name}：${ARTIFACT_NOTES[i.effect as ArtifactEffect].story}`).join('\n')
}

/** 一次抉择的答案：数字是所选选项的评级（视为这次最高评级是 4）；对象多带这次抉择里的最高评级 best，选中最高评级才算「对」 */
export type ChoiceAnswer = number | { rating: number; best: number }

/**
 * 按作者规则判定结果。answers 是每次抉择所选选项的评级（4 上策、3 中策、2 下策、1 败招；超时算这次评级最低的选项），数量必须等于抉择数。
 * 元素可以是评级数字，或 { rating, best }（best 是这次抉择里评级最高的选项的评级，只用于复盘，不影响结果）。没有「全对必胜」，全对也只是不断加胜率；结果有胜利、成功逃遁、落败三种：
 * - 战力对比胜率 p = winChanceByPower(主角战力 / 敌人战力, 大境界差)：基础胜率 0.5 × r（战力翻倍正好 100%，不封顶），只有大境界不同时才有境界压制（除法），主角战力来自 playerAttributes(game)（含属性实物）；
 *   p ≥ 1（或 plan.autoWin）：战力碾压，直接判为胜利，不掷骰、不看抉择答案（抉择照常出现，只影响叙事和复盘）；
 *   p < 1：p + 正向评级加成之和（对方高大境界时除以 3^|d|）+ 负向评级加成之和 + 宝物 / 功法加成，最后截断到 [minWinChance, 1]；
 * - 其余：最终胜率 = winChanceWithAnswers（战力对比胜率 + 评级加成 + 宝物 / 功法加成），截断到 [minWinChance, 1] 后掷一次骰，赢了胜利（没有抉择时评级加成为 0）；
 *   输了再按 autoEscapeChance(运) 掷一次骰，成功就是成功逃遁，否则落败。主动逃跑成功在抉择时就结束了，不经过这里。
 * triggered 是这一战触发的实物（先用 rollArtifacts(game, 'combat') 掷出）：combatWin 的件数给胜率加成
 * （受 [minWinChance, 1] 约束）。
 */
export function resolveBattle(
  plan: BattlePlan,
  answers: ChoiceAnswer[],
  game: GameState,
  triggered: Triggered[] = [],
): { outcome: BattleOutcome; game: GameState } {
  if (answers.length !== plan.choices.length) throw new Error('抉择答案数量与安排的抉择数不一致')
  const bonus = combatWinBonus(triggered)
  const { power: mine, gap } = ourSide(game, plan.enemyRealm, plan.allies)
  // 战力对比胜率 ≥ 1：直接胜利，不掷胜负随机数
  if (plan.autoWin || winChanceByPower(mine / plan.enemyPower, gap) >= 1) return { outcome: 'win', game }

  const ratings = answers.map((a) => (typeof a === 'number' ? a : a.rating))
  const chance = winChanceWithAnswers(winChanceByPower(mine / plan.enemyPower, gap), ratings, bonus, gap)
  const [v, rng] = nextRandom(game.rng)
  if (v < chance) return { outcome: 'win', game: { ...game, rng } }
  const [e, rng2] = nextRandom(rng)
  return { outcome: e < autoEscapeChance(game.luck) ? 'escape' : 'defeat', game: { ...game, rng: rng2 } }
}

/** 落败养伤的年数 */
export function injuryYears(game: GameState): number {
  const life = lifespanOf(game)
  if (life === null) return COMBAT.injuryYearsInfinite
  return Math.max(1, Math.ceil(life * COMBAT.injuryLifespanRatio))
}

/**
 * 结算战斗：先过 yearsPerBattle 年（草稿，现在是 0：战斗本身不耗时，三种结果都不推进时间，落败的养伤年数另算）；
 * 胜利按比例给经验；落败扣修为再养伤（花时间，可能把寿元耗尽）；成功逃遁没有修为、没有战利品、不扣修为、不养伤，只扣运 COMBAT.escape.luckCost（最低到 0）。
 * 胜利且敌人带战利品（loot，品级取 plan.lootGrade）时放进行囊；逃遁和落败拿不到。
 * 过程中坐化（寿元耗尽、道境超时回档）就不再结算奖惩。
 * triggered 是这一战触发的实物：combatExp 在胜利时让经验 ×(1 + 0.5 × 件数)；combatGuard 在落败时不扣修为；
 * 落败时有疗伤次数（buffs.healCharges）就消耗一次，免掉养伤。
 */
export function applyBattleResult(
  game: GameState,
  plan: BattlePlan,
  outcome: BattleOutcome,
  loot?: ItemData,
  triggered: Triggered[] = [],
): ActionResult {
  if (game.status === 'dead') throw new Error('主角已坐化，无法结算战斗')
  const events: GameEvent[] = []
  const realmBefore = game.realm.realmId
  let g = game
  if (COMBAT.yearsPerBattle > 0) {
    g = spendTime(game, COMBAT.yearsPerBattle, events).game
    if (g.status === 'dead' || g.realm.realmId !== realmBefore) return { game: g, events }
  }

  if (outcome === 'escape') {
    const cost = Math.min(g.luck, COMBAT.escape.luckCost)
    for (const item of activeArtifacts(triggered, 'escape')) events.push({ kind: 'system', text: artifactEvent(item) })
    events.push({ kind: 'system', text: `成功脱身，运 −${fmt(cost)}` })
    return { game: { ...g, luck: g.luck - cost }, events }
  }

  const required = requiredCultivation(g.realm)
  if (outcome === 'win') {
    const [v, rng] = nextRandom(g.rng)
    const expBoost = 1 + ITEMS.combatExpBonus * countEffect(triggered, 'combatExp')
    const exp = Math.max(1, Math.round(required * rewardRatioFor(plan.offset) * (0.8 + 0.4 * v) * expBoost))
    for (const item of activeArtifacts(triggered, 'win')) events.push({ kind: 'system', text: artifactEvent(item) })
    const r = gainExternalExperience({ ...g, rng }, exp, '战斗')
    // 第一条是「战斗所得」，换成战斗专用的文字
    events.push({ kind: 'system', text: `战斗胜利，修为 +${fmt(exp)}` }, ...r.events.slice(1))
    let won = r.game
    if (loot && plan.lootGrade) {
      const [idRoll, rng2] = nextRandom(won.rng)
      const item: Item = {
        ...loot,
        id: `item-${won.time.year}-${Math.floor(idRoll * 0x100000000).toString(36)}`,
        obtainedYear: won.time.year,
        grade: plan.lootGrade,
        ...(plan.lootCategory !== 'consumable' && plan.lootStage !== undefined ? { stage: plan.lootStage } : {}),
        category: plan.lootCategory ?? 'artifact',
        effect: plan.lootEffect ?? null,
        ...(plan.lootTechniqueEffect !== undefined ? { techniqueEffect: plan.lootTechniqueEffect } : {}),
        ...(plan.lootCompatibility !== undefined ? { compatibility: plan.lootCompatibility } : {}),
      }
      won = { ...won, rng: rng2, inventory: [...won.inventory, item] }
      events.push({ kind: 'system', text: `获得战利品：${loot.name}（${gradeLabel(plan.lootGrade, plan.lootCategory === 'consumable' ? undefined : plan.lootStage)}·${loot.kind}）` })
    }
    return { game: won, events }
  }

  for (const item of activeArtifacts(triggered, 'defeat')) events.push({ kind: 'system', text: artifactEvent(item) })
  const guarded = countEffect(triggered, 'combatGuard') > 0
  const loss = guarded ? 0 : Math.min(g.realm.cultivation, Math.floor(required * COMBAT.defeatLossRatio))
  g = { ...g, realm: { ...g.realm, cultivation: g.realm.cultivation - loss } }
  const lossText = guarded ? '修为未损' : `修为 -${fmt(loss)}`

  if (g.buffs.healCharges > 0) {
    // 疗伤丹药生效：免于养伤，不花时间
    g = { ...g, buffs: { ...g.buffs, healCharges: g.buffs.healCharges - 1 } }
    events.push({ kind: 'system', text: `落败负伤，${lossText}` })
    events.push({ kind: 'system', text: '疗伤丹药生效，免于养伤' })
    return { game: g, events }
  }

  const injury = clampYears(g, injuryYears(g))
  events.push({ kind: 'system', text: `落败负伤，${lossText}，养伤 ${fmt(injury)} 年` })
  g = elapse(g, injury, events)
  return { game: g, events }
}

export { TIER_LABELS }

export const combatModule = defineModule<undefined>({
  id: 'combat',
  name: '战斗',
  description: '外出历练：开打时由 AI 即时生成敌人，叙事中随机插入抉择，选对才能取胜',
  deps: ['realm', 'time'],
  prompts: {
    enemy: 'enemy.md',
    narrateToChoice: 'narrate-to-choice.md',
    choice: 'choice.md',
    narrateEnding: 'narrate-ending.md',
  },
})
