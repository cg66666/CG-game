// 人物属性与战力【草稿】：由 Claude 拟定，作者可改。人物属性和境界挂钩，所以并在境界模块里管理（realm 模块，id 不变）。
// 改这里的数字即可，不用动其他文件。
//
// 规则：
// - 属性只有两项：战力（计入胜率计算）和运（不计入战力）。统一属性表 ATTRIBUTES 写明每项的 id、名称、是否计入战力、说明；
//   以后新增属性只在这里加一项（再在 playerAttributes 里算它）。
// - 战力 = 境界基础值 basePower(当前位置) + 各来源加成（属性实物、属性型功法、机缘）。原来的攻击、防御、身法、神识四项已经合并进战力：
//   原来是加某一项再按权重（0.35 / 0.25 / 0.2 / 0.2）折进战力，现在直接加战力，系数按平均权重 0.25 折算，整体效果和原来大致相同。
// - 境界基础值：100 × 4^(大境界序号 − 1) × 2^(小境界下标 / (小境界数 − 1))。
//   同一大境界里，从第一个小境界到最后一个翻一倍；每进一个大境界，第一个小境界是上一个大境界第一个小境界的 4 倍，
//   大境界之间有明显的断层。小境界数为 1 时第二项取 1；道境用 daoSteps。
// - 属性实物（effect = attrPower）：常驻加成，不需要触发；加成为 basePower(物品品级的位置：大境界 + 小境界) × attrItemRatio（0.0375 = 原来 0.15 × 0.25）。
//   小境界（用户 2026-12-08 定，数值草稿）：同一大境界里最高小境界的加成是第一个小境界的 2 倍（gradeBasePower）；缺 stage 的旧物品按第一个小境界。
//   品级低于主角大境界的失效（只看大境界）。属性型功法同理，满层系数 0.075（见 game/techniques.ts 的 TECHNIQUES.attrRatio），永不失效。
// - 机缘：奇遇里机缘的「属性淬炼」带来的永久战力加成（GameState.powerBonus），来源显示为「机缘」。
// - 运：不是战力来源，不计入战力；和奇遇里的机缘挂钩（见 modules/events），每触发一次降低；修为精进（game/luck.ts）和机缘「转运」会增加。运的范围、初始值和晋升所加在 LUCK。
// - 胜率和战力直接挂钩：基础胜率 = 0.5 × r^k，r = 主角战力 / 敌人战力，k = 1（战力相同 50%，战力翻倍正好 100%，可以超过 100%，不封顶）；
//   只有大境界不同时才有境界压制：d = 主角大境界序号 − 敌人大境界序号；d = 0 没有压制，d < 0 胜率 = 基础胜率 / realmSuppression^|d|，d > 0 胜率 = 1 − (1 − 基础胜率) / realmSuppression^d（基础胜率 ≥ 1 时不变）；
//   这个「战力对比胜率」≥ 1 时直接判胜（抉择照常出现，只影响叙事）；否则再加抉择评级（正向加成在对方大境界更高时也除以 realmSuppression^|d|）和战斗类宝物 / 功法的加成，
//   最后统一截断到 [minWinChance, 1]（见 modules/combat 的 winChanceWithAnswers）。
import type { GameState } from '../../game'
import type { Item } from '../../game/item'
import { isArtifactExpired, stageFraction } from '../../game/items'
import { techniquePowerBonus } from '../../game/techniques'
import { nextRandom } from '../../random'
import { getRealm, stageCount, type RealmState } from '.'

/** 所有属性的 id：战力和运 */
export type AttributeId = 'power' | 'luck'

/** 数值表（草稿）：基础值、实物加成、胜率曲线等 */
export const ATTRIBUTE_NUMBERS = {
  /** 第一个大境界第一个小境界的基础值 */
  baseValue: 100,
  /** 每进一个大境界，基础值乘以多少 */
  realmFactor: 4,
  /** 属性实物的加成 = 品级大境界第一个小境界的基础值 × 此比例（原来四项属性各 0.15，按平均权重 0.25 折算成战力：0.15 × 0.25） */
  attrItemRatio: 0.0375,
  /** 敌人战力的随机范围（相对基础值） */
  enemyPowerRange: [0.9, 1.1] as const,
  /** 胜率曲线的指数（草稿）：基础胜率 = 0.5 × r^k，k = 1 时战力翻倍正好 100%；k 越大战力差的影响越陡 */
  winCurveK: 1,
  /** 大境界压制（草稿）：每差一个大境界，除数是多少。对方高一个大境界，你的胜率除以 3；你高一个大境界，对方的胜率除以 3 */
  realmSuppression: 3,
}

/**
 * 运的范围和新游戏的初始范围；neutral 是「运为 50」的基准（旧存档补成它）。
 * stageGain【草稿】：每升一个小境界（道境的一步）运加这么多；realmGain【草稿】：突破进入下一个大境界运加这么多。
 */
export const LUCK = { min: 0, max: 100, startRange: [40, 60] as const, neutral: 50, stageGain: 3, realmGain: 10 }

/** 一项属性的定义 */
export interface AttributeDef {
  id: AttributeId
  /** 显示名 */
  name: string
  /** 是否计入战力（战力本身算，运不算） */
  inPower: boolean
  /** 说明文字 */
  desc: string
}

/** 统一属性表：以后新增属性只在这里加一项 */
export const ATTRIBUTES: readonly AttributeDef[] = [
  { id: 'power', name: '战力', inPower: true, desc: '实力的总和，战斗胜率按双方战力的比值算' },
  { id: 'luck', name: '运', inPower: false, desc: '遇机缘消耗，晋升、转运可增' },
]

/** 属性实物 / 属性型功法的效果（常驻提升战力）。原来的 attrAtk / attrDef / attrAgi / attrSpi 已合并成它 */
export const POWER_EFFECT = 'attrPower'

/** 某个大境界第一个小境界的基础值 */
export function realmFloorPower(realmId: string): number {
  const realm = getRealm(realmId)
  if (!realm) throw new Error(`未知境界：${realmId}`)
  return ATTRIBUTE_NUMBERS.baseValue * ATTRIBUTE_NUMBERS.realmFactor ** (realm.order - 1)
}

/** 境界基础值 */
export function basePower(position: RealmState): number {
  const floor = realmFloorPower(position.realmId)
  const n = stageCount(position)
  if (n <= 1) return floor
  return floor * 2 ** (position.stage / (n - 1))
}

/**
 * 物品 / 功法品级位置的基础值 = 大境界第一个小境界的基础值 × 2^stageFraction，即 basePower({ realmId: grade, stage })；
 * 道境（步数不定）没有小境界，取第一个小境界的值。缺 stage 按 0。
 */
export function gradeBasePower(grade: string, stage?: number): number {
  return realmFloorPower(grade) * 2 ** stageFraction(grade, stage)
}

/** 一件属性实物加多少战力 = 品级位置（含小境界）的基础值 × attrItemRatio；不是属性实物或已失效（大境界低于主角）是 0 */
export function itemPowerBonus(item: Item, playerRealmId: string): number {
  if (item.category !== 'artifact' || item.effect !== POWER_EFFECT) return 0
  if (isArtifactExpired(item, playerRealmId)) return 0
  return gradeBasePower(item.grade, item.stage) * ATTRIBUTE_NUMBERS.attrItemRatio
}

/** 一项属性的一个来源：境界基础、机缘、属性实物、功法，或者「本身」（运） */
export interface AttributeSource {
  kind: 'realm' | 'chance' | 'item' | 'technique' | 'base'
  label: string
  value: number
}

/** playerAttributes 结果里的一项：属性表里的定义 + 总值、加成部分、各来源 */
export interface AttributeEntry extends AttributeDef {
  total: number
  /** 加成部分（机缘 + 实物 + 功法）；运没有加成，为 0 */
  bonus: number
  /** 各来源：境界基础一定有，机缘、实物、功法有加成才有；运只有「本身」 */
  sources: AttributeSource[]
}

/** 主角当前的属性：战力（境界基础 + 机缘 + 属性实物 + 已入门的属性型功法，不论是否挂载）和运，以及按属性表逐项列出的来源明细 */
export function playerAttributes(game: Pick<GameState, 'realm' | 'inventory'> & Partial<Pick<GameState, 'techniques' | 'luck' | 'powerBonus'>>): {
  /** 境界基础值 */
  base: number
  /** 加成合计（机缘 + 实物 + 功法） */
  bonus: number
  /** 战力 = 境界基础值 + 加成 */
  total: number
  /** 运：不计入战力 */
  luck: number
  /** 按 ATTRIBUTES 的顺序，每项属性一条，带总值、加成和来源（境界基础、机缘、属性实物、功法） */
  entries: AttributeEntry[]
} {
  const base = basePower(game.realm)
  const fromChance = Math.max(0, game.powerBonus ?? 0)
  let fromItems = 0
  for (const item of game.inventory) fromItems += itemPowerBonus(item, game.realm.realmId)
  let fromTechniques = 0
  for (const tech of game.techniques ?? []) fromTechniques += techniquePowerBonus(tech)
  const bonus = fromChance + fromItems + fromTechniques
  const total = base + bonus
  const luck = game.luck ?? LUCK.neutral
  const entries = ATTRIBUTES.map((def): AttributeEntry => {
    if (def.id === 'luck') return { ...def, total: luck, bonus: 0, sources: [{ kind: 'base', label: '本身', value: luck }] }
    const sources: AttributeSource[] = [{ kind: 'realm', label: '境界', value: base }]
    if (fromChance > 0) sources.push({ kind: 'chance', label: '机缘', value: fromChance })
    if (fromItems > 0) sources.push({ kind: 'item', label: '实物', value: fromItems })
    if (fromTechniques > 0) sources.push({ kind: 'technique', label: '功法', value: fromTechniques })
    return { ...def, total, bonus, sources }
  })
  return { base, bonus, total, luck, entries }
}

/** 主角当前的战力 = playerAttributes(game).total */
export function playerPower(game: Parameters<typeof playerAttributes>[0]): number {
  return playerAttributes(game).total
}

/** 来源明细的一句话，如「境界 100 · 机缘 +1 · 实物 +4 · 功法 +4」（第一项是基础，不带加号）；数字取整 */
export function attributeSourceText(entry: Pick<AttributeEntry, 'sources'>): string {
  const n = (v: number) => Math.round(v).toLocaleString('zh-CN')
  return entry.sources.map((s, i) => `${s.label} ${i === 0 ? '' : '+'}${n(s.value)}`).join(' · ')
}

/** 敌人战力 = 敌人位置的境界基础值 × 随机(0.9–1.1)；敌人没有宝物。返回 [战力, 新随机数状态] */
export function enemyPower(position: RealmState, rng: number): [power: number, nextRng: number] {
  const [v, next] = nextRandom(rng)
  const [lo, hi] = ATTRIBUTE_NUMBERS.enemyPowerRange
  return [basePower(position) * (lo + (hi - lo) * v), next]
}

/** 基础胜率 = 0.5 × r^k（k = winCurveK，目前 1），r = 主角战力 / 敌人战力：战力相同 50%，战力翻倍正好 100%，可以超过 100%（不封顶）。r 不是正数时是 0 */
export function baseWinChance(r: number): number {
  if (!(r > 0)) return 0
  return 0.5 * r ** ATTRIBUTE_NUMBERS.winCurveK
}

/**
 * 「战力对比胜率」p：战力比 r 和大境界差 d（主角大境界序号 − 敌人大境界序号）对应的胜率，不含抉择和宝物加成，不截断（可以 ≥ 1）。
 * 先按战力算基础胜率 base，再按大境界做除法——
 * - d = 0（同一大境界）：没有压制，p = base，只看战力；
 * - d < 0（对方高 |d| 个大境界）：p = base / realmSuppression^|d|；
 * - d > 0（你高 d 个大境界）：对方的胜率同样做除法，base < 1 时 p = 1 − (1 − base) / realmSuppression^d；base ≥ 1 时 p = base，不再改变。
 * p ≥ 1 时这场战斗直接判胜，抉择照常出现、只影响叙事（见 combat 的 planBattle / resolveBattle）。
 * 上下限（minWinChance、1）在加上抉择评级和宝物加成之后统一截断（见 combat 的 winChanceWithAnswers）。
 */
export function winChanceByPower(r: number, realmGap = 0): number {
  const base = baseWinChance(r)
  if (realmGap === 0) return base
  const divisor = ATTRIBUTE_NUMBERS.realmSuppression ** Math.abs(realmGap)
  if (realmGap < 0) return base / divisor
  return base >= 1 ? base : 1 - (1 - base) / divisor
}

/** 大境界差：主角大境界序号 − 敌人大境界序号（同一大境界是 0；道境按大境界序号算） */
export function realmGap(player: Pick<RealmState, 'realmId'>, enemy: Pick<RealmState, 'realmId'>): number {
  const a = getRealm(player.realmId)
  const b = getRealm(enemy.realmId)
  if (!a || !b) throw new Error(`未知境界：${!a ? player.realmId : enemy.realmId}`)
  return a.order - b.order
}

/** 实力对比的一句话，填进提示词的 power 变量；靠属性实物越阶时补一句「（你有宝物加持）」 */
export function powerComparisonText(r: number, hasItemBoost: boolean): string {
  const base =
    r >= 1.25
      ? '你的实力明显占优'
      : r >= 1.05
        ? '你的实力稍占上风'
        : r >= 0.95
          ? '双方势均力敌'
          : r >= 0.75
            ? '对方实力更强'
            : '对方远强于你'
  return hasItemBoost ? `${base}（你有宝物加持）` : base
}
