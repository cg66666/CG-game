// 人物属性与战力【草稿】：由 Claude 拟定，作者可改。人物属性和境界挂钩，所以并在境界模块里管理（realm 模块，id 不变）。
// 改这里的数字即可，不用动其他文件。
//
// 规则：
// - 统一属性表 ATTRIBUTES：每项属性写明 id、名称、是否计入战力、说明。以后新增属性只在这里加一项（再在 playerAttributes 里算它）。
// - 四项战斗属性：攻击、防御、身法、神识。基础属性四项都等于「境界基础值」basePower(当前位置)。
// - 境界基础值：100 × 4^(大境界序号 − 1) × 2^(小境界下标 / (小境界数 − 1))。
//   同一大境界里，从第一个小境界到最后一个翻一倍；每进一个大境界，第一个小境界是上一个大境界第一个小境界的 4 倍，
//   大境界之间有明显的断层。小境界数为 1 时第二项取 1；道境用 daoSteps。
// - 属性实物（attrAtk / attrDef / attrAgi / attrSpi）：常驻加成，不需要触发；加成为
//   basePower(物品品级大境界的第一个小境界) × attrItemRatio。品级低于主角大境界的失效。属性型功法同理（见 game/techniques.ts）。
// - 运：不是战斗属性，不计入战力；和游历中的非交互小事件挂钩（见 modules/events），每触发一次降低。运的范围和初始值在 LUCK。
// - 战力 = 攻击 × 0.35 + 防御 × 0.25 + 身法 × 0.2 + 神识 × 0.2。神识以后也会用于抉择和交友。
// - 胜率 = clamp(1 / (1 + (1 / (r × homeBias))^k), minWinChance, 0.95)，r = 主角战力 / 敌人战力。
import { COMBAT } from '../combat/data'
import type { GameState } from '../../game'
import type { Item } from '../../game/item'
import { isArtifactExpired, type ArtifactEffect } from '../../game/items'
import { techniqueAttributeBonus } from '../../game/techniques'
import { nextRandom } from '../../random'
import { getRealm, stageCount, type RealmState } from '.'

/** 四项战斗属性 */
export type AttrKey = 'atk' | 'def' | 'agi' | 'spi'
export type Attributes = Record<AttrKey, number>
/** 所有属性的 id：四项战斗属性 + 运 */
export type AttributeId = AttrKey | 'luck'

/** 数值表（草稿）：基础值、实物加成、战力权重、胜率曲线等 */
export const ATTRIBUTE_NUMBERS = {
  /** 第一个大境界第一个小境界的基础值 */
  baseValue: 100,
  /** 每进一个大境界，基础值乘以多少 */
  realmFactor: 4,
  /** 属性实物的加成 = 品级大境界第一个小境界的基础值 × 此比例 */
  attrItemRatio: 0.15,
  /** 战力里四项属性的权重 */
  powerWeights: { atk: 0.35, def: 0.25, agi: 0.2, spi: 0.2 } satisfies Attributes,
  /** 敌人战力的随机范围（相对基础值） */
  enemyPowerRange: [0.9, 1.1] as const,
  /** 胜率曲线的陡度 */
  winCurveK: 4,
  /** 主场偏向：r 乘以它再代入曲线，相当时主角胜率略高于一半 */
  homeBias: 1.15,
}

/** 运的范围和新游戏的初始范围；neutral 是「运为 50」的基准（旧存档补成它） */
export const LUCK = { min: 0, max: 100, startRange: [40, 60] as const, neutral: 50 }

/** 一项属性的定义 */
export interface AttributeDef {
  id: AttributeId
  /** 显示名 */
  name: string
  /** 是否计入战力 */
  inPower: boolean
  /** 说明文字 */
  desc: string
}

const pct = (w: number) => `${Math.round(w * 100)}%`
const W = ATTRIBUTE_NUMBERS.powerWeights

/** 统一属性表：以后新增属性只在这里加一项 */
export const ATTRIBUTES: readonly AttributeDef[] = [
  { id: 'atk', name: '攻击', inPower: true, desc: `战斗属性，战力权重 ${pct(W.atk)}` },
  { id: 'def', name: '防御', inPower: true, desc: `战斗属性，战力权重 ${pct(W.def)}` },
  { id: 'agi', name: '身法', inPower: true, desc: `战斗属性，战力权重 ${pct(W.agi)}` },
  { id: 'spi', name: '神识', inPower: true, desc: `战斗属性，战力权重 ${pct(W.spi)}；以后也会用于抉择和交友` },
  { id: 'luck', name: '运', inPower: false, desc: '游历中遇小机缘会消耗' },
]

/** 四项战斗属性（战力只看它们） */
export const ATTR_KEYS: readonly AttrKey[] = ['atk', 'def', 'agi', 'spi']
export const ATTR_LABELS: Record<AttrKey, string> = { atk: '攻击', def: '防御', agi: '身法', spi: '神识' }

/** 属性实物的效果 → 加成哪项属性 */
export const ATTR_EFFECTS: Partial<Record<ArtifactEffect, AttrKey>> = {
  attrAtk: 'atk',
  attrDef: 'def',
  attrAgi: 'agi',
  attrSpi: 'spi',
}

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

/** 基础属性：四项都等于当前位置的境界基础值 */
export function baseAttributes(position: RealmState): Attributes {
  const v = basePower(position)
  return { atk: v, def: v, agi: v, spi: v }
}

/** 一件属性实物加成哪项属性、加多少；不是属性实物或已失效返回 null */
export function attributeBonusOf(item: Item, playerRealmId: string): { key: AttrKey; value: number } | null {
  if (item.category !== 'artifact' || item.effect === null) return null
  const key = ATTR_EFFECTS[item.effect as ArtifactEffect]
  if (!key) return null
  if (isArtifactExpired(item, playerRealmId)) return null
  return { key, value: realmFloorPower(item.grade) * ATTRIBUTE_NUMBERS.attrItemRatio }
}

/** 一项属性的一个来源：境界基础、属性实物、功法，或者「本身」（运） */
export interface AttributeSource {
  kind: 'realm' | 'item' | 'technique' | 'base'
  label: string
  value: number
}

/** playerAttributes 结果里的一项：属性表里的定义 + 总值、加成部分、各来源 */
export interface AttributeEntry extends AttributeDef {
  total: number
  /** 加成部分（实物 + 功法）；运没有加成，为 0 */
  bonus: number
  /** 各来源：境界基础一定有，实物、功法有加成才有；运只有「本身」 */
  sources: AttributeSource[]
}

/** 主角当前的属性：基础值、行囊里属性实物和属性型功法（已入门的，不论是否挂载）的加成、合计，运，以及按属性表逐项列出的来源明细 */
export function playerAttributes(game: Pick<GameState, 'realm' | 'inventory'> & Partial<Pick<GameState, 'techniques' | 'luck'>>): {
  base: Attributes
  bonus: Attributes
  total: Attributes
  /** 运：单独的字段，不计入战力（combatPower 只看四项属性） */
  luck: number
  /** 按 ATTRIBUTES 的顺序，每项属性一条，带总值、加成和来源（境界基础、属性实物、功法） */
  entries: AttributeEntry[]
} {
  const base = baseAttributes(game.realm)
  const fromItems: Attributes = { atk: 0, def: 0, agi: 0, spi: 0 }
  const fromTechniques: Attributes = { atk: 0, def: 0, agi: 0, spi: 0 }
  for (const item of game.inventory) {
    const b = attributeBonusOf(item, game.realm.realmId)
    if (b) fromItems[b.key] += b.value
  }
  for (const tech of game.techniques ?? []) {
    const b = techniqueAttributeBonus(tech)
    if (b) fromTechniques[b.key] += b.value
  }
  const bonus: Attributes = {
    atk: fromItems.atk + fromTechniques.atk,
    def: fromItems.def + fromTechniques.def,
    agi: fromItems.agi + fromTechniques.agi,
    spi: fromItems.spi + fromTechniques.spi,
  }
  const total: Attributes = {
    atk: base.atk + bonus.atk,
    def: base.def + bonus.def,
    agi: base.agi + bonus.agi,
    spi: base.spi + bonus.spi,
  }
  const luck = game.luck ?? LUCK.neutral
  const entries = ATTRIBUTES.map((def): AttributeEntry => {
    if (def.id === 'luck') return { ...def, total: luck, bonus: 0, sources: [{ kind: 'base', label: '本身', value: luck }] }
    const k = def.id
    const sources: AttributeSource[] = [{ kind: 'realm', label: '境界', value: base[k] }]
    if (fromItems[k] > 0) sources.push({ kind: 'item', label: '实物', value: fromItems[k] })
    if (fromTechniques[k] > 0) sources.push({ kind: 'technique', label: '功法', value: fromTechniques[k] })
    return { ...def, total: total[k], bonus: bonus[k], sources }
  })
  return { base, bonus, total, luck, entries }
}

/** 来源明细的一句话，如「境界 100 · 实物 +15 · 功法 +15」（第一项是基础，不带加号）；数字取整 */
export function attributeSourceText(entry: Pick<AttributeEntry, 'sources'>): string {
  const n = (v: number) => Math.round(v).toLocaleString('zh-CN')
  return entry.sources.map((s, i) => `${s.label} ${i === 0 ? '' : '+'}${n(s.value)}`).join(' · ')
}

/** 战力 = 攻击 × 0.35 + 防御 × 0.25 + 身法 × 0.2 + 神识 × 0.2（运和别的不计入战力的属性不参与） */
export function combatPower(attrs: Attributes): number {
  const w = ATTRIBUTE_NUMBERS.powerWeights
  return attrs.atk * w.atk + attrs.def * w.def + attrs.agi * w.agi + attrs.spi * w.spi
}

/** 敌人战力 = 敌人位置的境界基础值 × 随机(0.9–1.1)；敌人没有宝物。返回 [战力, 新随机数状态] */
export function enemyPower(position: RealmState, rng: number): [power: number, nextRng: number] {
  const [v, next] = nextRandom(rng)
  const [lo, hi] = ATTRIBUTE_NUMBERS.enemyPowerRange
  return [basePower(position) * (lo + (hi - lo) * v), next]
}

/** 胜率 = clamp(1 / (1 + (1 / (r × homeBias))^k), minWinChance, 0.95)，r = 主角战力 / 敌人战力 */
export function winChanceByPower(r: number): number {
  if (!(r > 0)) return COMBAT.minWinChance
  const raw = 1 / (1 + (1 / (r * ATTRIBUTE_NUMBERS.homeBias)) ** ATTRIBUTE_NUMBERS.winCurveK)
  return Math.min(0.95, Math.max(COMBAT.minWinChance, raw))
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
