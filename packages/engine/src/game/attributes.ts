// 属性与战力【草稿】：由 Claude 拟定，作者可改。改这里的数字即可，不用动其他文件。
//
// 规则：
// - 四项属性：攻击、防御、身法、神识。基础属性四项都等于「境界基础值」basePower(当前位置)。
// - 境界基础值：100 × 4^(大境界序号 − 1) × 2^(小境界下标 / (小境界数 − 1))。
//   同一大境界里，从第一个小境界到最后一个翻一倍；每进一个大境界，第一个小境界是上一个大境界第一个小境界的 4 倍，
//   大境界之间有明显的断层。小境界数为 1 时第二项取 1；道境用 daoSteps。
// - 属性实物（attrAtk / attrDef / attrAgi / attrSpi）：常驻加成，不需要触发；加成为
//   basePower(物品品级大境界的第一个小境界) × attrItemRatio。品级低于主角大境界的失效。
// - 战力 = 攻击 × 0.35 + 防御 × 0.25 + 身法 × 0.2 + 神识 × 0.2。神识以后也会用于抉择和交友。
// - 胜率 = clamp(1 / (1 + (1 / (r × homeBias))^k), minWinChance, 0.95)，r = 主角战力 / 敌人战力。
import { COMBAT } from '../modules/combat/data'
import { getRealm, stageCount, type RealmState } from '../modules/realm'
import { nextRandom } from '../random'
import type { GameState } from './index'
import type { Item } from './item'
import { isArtifactExpired, type ArtifactEffect } from './items'
import { techniqueAttributeBonus } from './techniques'

export type AttrKey = 'atk' | 'def' | 'agi' | 'spi'
export type Attributes = Record<AttrKey, number>

export const ATTR_KEYS: readonly AttrKey[] = ['atk', 'def', 'agi', 'spi']
export const ATTR_LABELS: Record<AttrKey, string> = { atk: '攻击', def: '防御', agi: '身法', spi: '神识' }

/** 属性实物的效果 → 加成哪项属性 */
export const ATTR_EFFECTS: Partial<Record<ArtifactEffect, AttrKey>> = {
  attrAtk: 'atk',
  attrDef: 'def',
  attrAgi: 'agi',
  attrSpi: 'spi',
}

export const ATTRIBUTES = {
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

/** 某个大境界第一个小境界的基础值 */
export function realmFloorPower(realmId: string): number {
  const realm = getRealm(realmId)
  if (!realm) throw new Error(`未知境界：${realmId}`)
  return ATTRIBUTES.baseValue * ATTRIBUTES.realmFactor ** (realm.order - 1)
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
  return { key, value: realmFloorPower(item.grade) * ATTRIBUTES.attrItemRatio }
}

/** 主角当前的属性：基础值、行囊里属性实物和属性型功法（已入门的，不论是否挂载）的加成、合计 */
export function playerAttributes(game: Pick<GameState, 'realm' | 'inventory'> & Partial<Pick<GameState, 'techniques'>>): {
  base: Attributes
  bonus: Attributes
  total: Attributes
} {
  const base = baseAttributes(game.realm)
  const bonus: Attributes = { atk: 0, def: 0, agi: 0, spi: 0 }
  for (const item of game.inventory) {
    const b = attributeBonusOf(item, game.realm.realmId)
    if (b) bonus[b.key] += b.value
  }
  for (const tech of game.techniques ?? []) {
    const b = techniqueAttributeBonus(tech)
    if (b) bonus[b.key] += b.value
  }
  const total: Attributes = {
    atk: base.atk + bonus.atk,
    def: base.def + bonus.def,
    agi: base.agi + bonus.agi,
    spi: base.spi + bonus.spi,
  }
  return { base, bonus, total }
}

/** 战力 = 攻击 × 0.35 + 防御 × 0.25 + 身法 × 0.2 + 神识 × 0.2 */
export function combatPower(attrs: Attributes): number {
  const w = ATTRIBUTES.powerWeights
  return attrs.atk * w.atk + attrs.def * w.def + attrs.agi * w.agi + attrs.spi * w.spi
}

/** 敌人战力 = 敌人位置的境界基础值 × 随机(0.9–1.1)；敌人没有宝物。返回 [战力, 新随机数状态] */
export function enemyPower(position: RealmState, rng: number): [power: number, nextRng: number] {
  const [v, next] = nextRandom(rng)
  const [lo, hi] = ATTRIBUTES.enemyPowerRange
  return [basePower(position) * (lo + (hi - lo) * v), next]
}

/** 胜率 = clamp(1 / (1 + (1 / (r × homeBias))^k), minWinChance, 0.95)，r = 主角战力 / 敌人战力 */
export function winChanceByPower(r: number): number {
  if (!(r > 0)) return COMBAT.minWinChance
  const raw = 1 / (1 + (1 / (r * ATTRIBUTES.homeBias)) ** ATTRIBUTES.winCurveK)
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
