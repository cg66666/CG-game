import { nextRandom } from '../../random'
import { gradeDelta } from '../../game/items'
import { sig3Big } from './money'

// 熟人买卖的数值【草稿，作者可改】（用户 2026-12-10 定规则，数值是草稿）：
// 1. 结算方式随机两种：「钱或物」（可付钱购买，也可拿物置换）和「只能物」（只能置换）；钱或物概率最大，对方境界相对主角越高，只能物概率越大。
// 2. 置换不用绝对公平：比较双方物品的隐藏估值（两），对方看你的物品有估值误差，好感越高要价越低，差一点的有概率成交。
// 估值由调用方用 itemValue 算好传进来，这里不依赖物品结构。

/** 熟人买卖的数值表（草稿） */
export const ACQUAINTANCE_TRADE = {
  /** 一场里对方拿出的货物件数（含两端） */
  goodsCount: [2, 3] as const,
  /** 讨价选到败招时扣的好感 */
  haggleBadFavor: 3,
  /** 好感 20 起能交易，到 100 封顶：t = clamp((好感 − 20) / 80, 0, 1)，下面的 [a, b] 都按 t 从 a 线性插值到 b */
  favorRange: [20, 100] as const,
  /** 只能物的概率 = clamp(base + perRealm × 大境界差（对方 − 主角）, min, max)；max < 0.5，保证钱或物始终是大头 */
  itemOnly: { base: 0.2, perRealm: 0.08, min: 0.1, max: 0.45 },
  /** 向熟人买：估值 × 此系数 */
  buyFactor: [1.0, 0.8] as const,
  /** 卖给熟人：估值 × 此系数（交易规格已定 60%–90%） */
  sellFactor: [0.6, 0.9] as const,
  swap: {
    /** 对方要价：对方物品估值 × 此系数 */
    ask: [1.15, 0.85] as const,
    /** 对方给你每件物品的估价误差：估值 × U(lo, hi) */
    appraise: [0.85, 1.15] as const,
    /** 模糊区：出价 / 要价 在 [1 − fuzzy, 1) 时按 (比值 − (1 − fuzzy)) / fuzzy 的概率成交 */
    fuzzy: 0.15,
    /** 一次最多拿几件物品去换 */
    maxOffer: 3,
    /** 每件货最多提议置换几次 */
    maxTries: 3,
  },
}

/** 结算方式：moneyOrItem 钱或物皆可；itemOnly 只能拿物置换 */
export type AcquaintancePayMode = 'moneyOrItem' | 'itemOnly'

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x))
}

function lerp(range: readonly [number, number], t: number): number {
  return range[0] + (range[1] - range[0]) * t
}

/** BigInt 乘小数系数（千分整数运算，不丢精度） */
function scaleBig(value: bigint, f: number): bigint {
  return (value * BigInt(Math.round(f * 1000))) / 1000n
}

/** 好感折成 0–1 的进度：20 → 0，100 → 1，超出截断 */
export function favorFactor(favor: number): number {
  const [lo, hi] = ACQUAINTANCE_TRADE.favorRange
  return clamp((favor - lo) / (hi - lo), 0, 1)
}

/** 「只能物」的概率：对方大境界比主角每高一个序号加 perRealm，夹在 [min, max] 内 */
export function itemOnlyChance(npcRealmId: string, playerRealmId: string): number {
  const c = ACQUAINTANCE_TRADE.itemOnly
  return clamp(c.base + c.perRealm * gradeDelta(npcRealmId, playerRealmId), c.min, c.max)
}

/** 随机决定结算方式；消耗 1 个随机数 */
export function rollAcquaintancePayMode(
  rng: number,
  npcRealmId: string,
  playerRealmId: string,
): [AcquaintancePayMode, number] {
  const [v, next] = nextRandom(rng)
  return [v < itemOnlyChance(npcRealmId, playerRealmId) ? 'itemOnly' : 'moneyOrItem', next]
}

/** 向熟人买的价钱（两）：估值 × 买价系数（好感越高越便宜），保留 3 位有效数字 */
export function acquaintanceBuyPrice(value: bigint, favor: number): bigint {
  return sig3Big(scaleBig(value, lerp(ACQUAINTANCE_TRADE.buyFactor, favorFactor(favor))))
}

/** 卖给熟人的价钱（两）：估值 × 卖价系数（好感越高越接近估值），保留 3 位有效数字 */
export function acquaintanceSellPrice(value: bigint, favor: number): bigint {
  return sig3Big(scaleBig(value, lerp(ACQUAINTANCE_TRADE.sellFactor, favorFactor(favor))))
}

/** 一次置换的判定结果 */
export interface SwapVerdict {
  accepted: boolean
  /** 对方给你这些物品的估价合计（两） */
  offer: bigint
  /** 对方要价（两） */
  ask: bigint
  /** offer / ask（ask 为 0 时是 Infinity） */
  ratio: number
  /** 给界面写神态用：eager 爽快答应 / hesitant 犹豫（模糊区，不论成不成）/ refuse 摇头 */
  mood: 'eager' | 'hesitant' | 'refuse'
}

/**
 * 判定一次置换。offered：你拿出的物品估值（1 到 maxOffer 件，超过就 throw；空数组直接 refuse、ratio 0，不消耗随机数）；target：对方那件的估值。
 * 随机数消耗固定：每件出价物品 1 个（估价误差，按顺序），再加 1 个成交判定（不论落在哪个区间都消耗）。
 */
export function judgeSwap(
  rng: number,
  offered: bigint[],
  target: bigint,
  favor: number,
): [SwapVerdict, number] {
  const s = ACQUAINTANCE_TRADE.swap
  if (offered.length > s.maxOffer) throw new Error(`置换最多拿 ${s.maxOffer} 件物品，收到 ${offered.length} 件`)
  const ask = scaleBig(target, lerp(s.ask, favorFactor(favor)))
  if (offered.length === 0) return [{ accepted: false, offer: 0n, ask, ratio: 0, mood: 'refuse' }, rng]
  let state = rng
  let offer = 0n
  for (const v of offered) {
    const [u, next] = nextRandom(state)
    state = next
    offer += scaleBig(v, lerp(s.appraise, u))
  }
  const [r, final] = nextRandom(state)
  const ratio = ask === 0n ? Infinity : Number(offer) / Number(ask)
  const low = 1 - s.fuzzy
  let verdict: SwapVerdict
  if (ratio >= 1) verdict = { accepted: true, offer, ask, ratio, mood: 'eager' }
  else if (ratio < low) verdict = { accepted: false, offer, ask, ratio, mood: 'refuse' }
  else verdict = { accepted: r < (ratio - low) / s.fuzzy, offer, ask, ratio, mood: 'hesitant' }
  return [verdict, final]
}
