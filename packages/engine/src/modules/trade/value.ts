// 物品估值（用户 2026-12-10 定：每件物品放进行囊（初始化）时就有一个对玩家不可见的价格，按物品自身的数值和品级境界的货币关系来定）。
// 估值 = 身家倍数（worthOf）× 品级所在境界的平均身家（realm/data.ts 的 wealth.average），**现算不存**：
// 物品只存初始化时掷定的两个随机数（Item.priceRoll），价格每次按「当前身家 × 当前规则」重新算，同一件物品在规则不变时价格永远不变。
// 所以下面这些一改，所有物品（包括存档里已有的）都联动重新定价（用户 2026-12-10 定）：
// 各境界的平均身家（realm/data.ts 的 wealth）、TRADE.valueRatios / valueScores / valueJitter / techniqueCompatWeight / valueScoreNoise、stageValueFactor。
// 只依赖境界数据、货币、物品数据和随机数，不依赖 game 入口，所以 game/loot.ts 的 grantItem 可以直接用它（避免循环依赖）。
import { hashSeed, nextRandom } from '../../random'
import { stageFraction } from '../../game/items'
import { TECHNIQUES } from '../../game/techniques'
import type { Item } from '../../game/item'
import { REALMS, getRealm } from '../realm'
import { TRADE, type GoodsKind } from './data'
import { sig3, toLiang } from './money'

/** 估值要看的物品特征：品级、类别、效果，功法还有具体效果和适合度，实物和功法有小境界（PendingItem 也满足） */
export type ValueTraits = Pick<Item, 'grade' | 'category' | 'effect' | 'stage' | 'techniqueEffect' | 'compatibility'>

/** 物品初始化时掷定的两个 [0,1) 随机数：[评分浮动, 价格浮动]。价格由它和当前身家、当前规则现算（见 worthOf / valueFromRoll） */
export type PriceRoll = [noise: number, jitter: number]

/** 物品的定价类别：功法（effect = 'technique'）单算，其余按消耗品 / 实物 */
export function goodsKindOf(item: Pick<Item, 'category' | 'effect'>): GoodsKind {
  if (item.effect === 'technique') return 'technique'
  return item.category === 'consumable' ? 'consumable' : 'artifact'
}

/**
 * 小境界的估值倍率（用户 2026-12-08 定，数值草稿，作者可改）：非消耗品 × 2^stageFraction，同大境界最高小境界约是第一个的 2 倍；
 * 消耗品和缺 stage 的旧物品是 1。
 */
export function stageValueFactor(grade: string, kind: GoodsKind, stage?: number): number {
  return kind === 'consumable' ? 1 : 2 ** stageFraction(grade, stage)
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))

/** 数值评分（0–1）：效果越强评分越高；功法再掺入适合度。效果缺失或查不到时取中间值 0.5 */
export function valueScoreOf(item: ValueTraits): number {
  const consumable: Record<string, number> = TRADE.valueScores.consumable
  const artifact: Record<string, number> = TRADE.valueScores.artifact
  const effect = item.effect
  if (effect === null || effect === undefined) return 0.5
  if (item.category === 'consumable') return consumable[effect] ?? 0.5
  if (effect === 'technique') {
    const e = item.techniqueEffect === undefined ? 0.5 : (artifact[item.techniqueEffect] ?? 0.5)
    const [lo, hi] = TECHNIQUES.compatibilityRange
    const c = item.compatibility === undefined ? 0.5 : clamp01((item.compatibility - lo) / (hi - lo))
    const w = TRADE.techniqueCompatWeight
    return (1 - w) * e + w * c
  }
  return artifact[effect] ?? 0.5
}

/** 掷一件物品的两个价格随机数（先评分浮动、后价格浮动，固定消耗两个随机数） */
export function rollPriceRoll(rng: number): [PriceRoll, number] {
  const [v1, r1] = nextRandom(rng)
  const [v2, r2] = nextRandom(r1)
  return [[v1, v2], r2]
}

/** 没有 priceRoll 的旧物品：按 id 哈希确定性地补，不消耗任何 rng，同一件物品永远同一组随机数 */
export function hashPriceRoll(id: string): PriceRoll {
  return rollPriceRoll(hashSeed(`${id}|value`))[0]
}

/**
 * 身家倍数：这件物品值品级平均身家的多少倍，不含任何货币数额。
 * 评分 s（效果 / 功法适合度）± valueScoreNoise → 在 valueRatios[类别] 区间里取比例，× U(valueJitter) × 小境界倍率（stageValueFactor）。
 */
export function worthOf(item: ValueTraits, roll: PriceRoll): number {
  const kind = goodsKindOf(item)
  const [lo, hi] = TRADE.valueRatios[kind]
  const [jlo, jhi] = TRADE.valueJitter
  const q = clamp01(valueScoreOf(item) + (roll[0] - 0.5) * 2 * TRADE.valueScoreNoise)
  const ratio = lo + (hi - lo) * q
  const jitter = jlo + (jhi - jlo) * roll[1]
  return ratio * jitter * stageValueFactor(item.grade, kind, item.stage)
}

/** 按随机数现算的估值（两）：身家倍数 × 品级所在境界的平均身家，取 3 位有效数字，折成两 */
export function valueFromRoll(item: ValueTraits, roll: PriceRoll): bigint {
  const w = getRealm(item.grade)?.wealth ?? REALMS[0]!.wealth
  return toLiang(sig3(w.average * worthOf(item, roll)), w.currency)
}

/** 掷一件物品的估值（两）：掷两个随机数（固定消耗两个）再现算。随机数和价格的拆分见 rollPriceRoll / valueFromRoll */
export function rollItemValue(rng: number, item: ValueTraits): [bigint, number] {
  const [roll, r] = rollPriceRoll(rng)
  return [valueFromRoll(item, roll), r]
}

const rollOf = (item: Pick<Item, 'id' | 'priceRoll'>): PriceRoll => item.priceRoll ?? hashPriceRoll(item.id)

/** 物品的身家倍数：roll 取 item.priceRoll，旧物品没有就按 id 哈希补 */
export function itemWorth(item: Pick<Item, 'id' | 'priceRoll'> & ValueTraits): number {
  return worthOf(item, rollOf(item))
}

/** 物品的估值（两）：现算，不读任何存下来的价格；roll 取 item.priceRoll，旧物品没有就按 id 哈希补，规则不变时同一件物品永远同一个价 */
export function itemValue(item: Pick<Item, 'id' | 'priceRoll'> & ValueTraits): bigint {
  return valueFromRoll(item, rollOf(item))
}
