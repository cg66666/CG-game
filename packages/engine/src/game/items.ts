// 物品系统数据【草稿】：由 Claude 拟定，作者可改。改这里的数字和文字即可，不用动其他文件。
//
// 物品分两类：
// - 消耗品：用一次就消失。效果三种：加修为（exp）、加下一次突破的成功率（breakthrough）、疗伤（heal，下一次落败不必养伤）。
// - 实物：被动生效，挂在具体的模块上（战斗 / 打坐 / 交友）。当前在哪个模块里，和这个模块相关的所有实物同时生效，
//   各自独立掷骰，不需要装备。实物品级（境界）低于主角当前大境界就失效；高于则触发概率增加，高得越多越大。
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
  | 'attrAtk'
  | 'attrDef'
  | 'attrAgi'
  | 'attrSpi'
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
  attrAtk: 'passive',
  attrDef: 'passive',
  attrAgi: 'passive',
  attrSpi: 'passive',
}

/** 模块的显示名（交友模块还没有） */
export const ARTIFACT_MODULE_LABELS: Record<ArtifactModule, string> = { combat: '实战', meditation: '打坐', social: '交友', passive: '常驻' }

export const EFFECT_LABELS: Record<ItemEffect, string> = {
  technique: '功法，参悟后挂载修炼',
  exp: '服用后增加修为',
  breakthrough: '服用后提高下一次突破的成功率',
  heal: '服用后下一次落败不必养伤',
  combatWin: '战斗中有几率提高胜率',
  combatExp: '战斗胜利时有几率获得更多修为',
  combatGuard: '战斗落败时有几率护住修为不失',
  meditationExp: '打坐时有几率获得更多修为',
  socialFavor: '交友时有几率更易结交（交友模块未接入）',
  attrAtk: '常驻增加攻击',
  attrDef: '常驻增加防御',
  attrAgi: '常驻增加身法',
  attrSpi: '常驻增加神识',
}

/** 实物发动时的文字：event 用在事件「X发动：…」，story 用在结局叙事的「这一战中发动的宝物」 */
export const ARTIFACT_NOTES: Record<ArtifactEffect, { event: string; story: string }> = {
  combatWin: { event: '提高胜算', story: '助你扭转战局' },
  combatExp: { event: '多得修为', story: '胜利时让你所得更丰' },
  combatGuard: { event: '护住修为', story: '落败时护住修为' },
  meditationExp: { event: '修为精进更快', story: '打坐时让修为精进更快' },
  socialFavor: { event: '更易结交', story: '让人更愿与你结交' },
  // 属性实物常驻生效，不会「发动」，这里只是占位
  attrAtk: { event: '攻击常驻', story: '增添攻势' },
  attrDef: { event: '防御常驻', story: '增添守势' },
  attrAgi: { event: '身法常驻', story: '增添身法' },
  attrSpi: { event: '神识常驻', story: '增添神识' },
}

export const ITEMS = {
  /** 战利品是消耗品还是实物的权重 */
  categoryWeights: { consumable: 0.6, artifact: 0.4 } satisfies Record<'consumable' | 'artifact', number>,
  consumableEffectWeights: { exp: 0.5, breakthrough: 0.3, heal: 0.2 } satisfies Record<ConsumableEffect, number>,
  // 交友模块接入前不掉；四种属性实物各 0.1，其余按比例缩小（合计 1）
  artifactEffectWeights: {
    combatWin: 0.1275,
    combatExp: 0.1275,
    combatGuard: 0.102,
    meditationExp: 0.153,
    socialFavor: 0,
    attrAtk: 0.085,
    attrDef: 0.085,
    attrAgi: 0.085,
    attrSpi: 0.085,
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

export function isConsumable(item: Item): boolean {
  return item.category === 'consumable'
}

/** 实物是否已失效：品级低于主角当前大境界。没有效果的实物也算无效（返回 false，由界面写「无效果」）。 */
export function isArtifactExpired(item: Item, playerRealmId: string): boolean {
  return item.category === 'artifact' && item.effect !== 'technique' && gradeDelta(item.grade, playerRealmId) < 0
}

/** 实物触发概率：低于主角大境界返回 0（失效）；否则 min(基础 + 每境 × 高出数, 上限)。消耗品、无效果的实物和常驻的属性实物（不需要触发）返回 0。 */
export function artifactTriggerChance(item: Item, playerRealmId: string): number {
  if (item.category !== 'artifact' || item.effect === null || item.effect === 'technique') return 0
  if (ARTIFACT_MODULES[item.effect as ArtifactEffect] === 'passive') return 0
  const d = gradeDelta(item.grade, playerRealmId)
  if (d < 0) return 0
  return Math.min(ITEMS.artifactBaseChance + ITEMS.artifactChancePerRealm * d, ITEMS.artifactMaxChance)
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
