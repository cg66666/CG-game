// 拍卖会与散场后的截杀。规则见 docs/trade.md 第 2、3 节。拍卖只在内存里，不进存档；钱和物品的变动写进返回的 game。
// 本文件和 index.ts 互相引用：index.ts 的值只能在函数里用，不能在顶层用。
import { z } from 'zod'
import {
  ITEMS,
  grantItem,
  rollItemStage,
  rollTechniqueTraits,
  type ActionResult,
  type ArtifactEffect,
  type ConsumableEffect,
  type GameEvent,
  type GameState,
  type Item,
  type ItemData,
  type PendingItem,
} from '../../game'
import { isRecentName, recentClashMessage, recentPromptText, rememberRecent, sceneEntry, type RecentAvoid } from '../../game/recent'
import { nextRandom } from '../../random'
import { rollActiveEscape } from '../combat'
import { COMBAT } from '../combat/data'
import { placePromptText } from '../map'
import { CURRENCY_NAMES, REALMS, formatRealm, getRealm } from '../realm'
import { AUCTION_HINTS, AUCTION_WORDS, type AuctionWords } from './auction-words'
import { TRADE_BANDS, bandOf, type TradeBand } from './bands'
import { STRENGTH_OFFSET, type GoodsKind, type TradeStrength } from './data'
import {
  allowedGoodsKind,
  goodsLine,
  guessStrength,
  mapLayerOf,
  offlineGoodsData,
  pronounMismatch,
  rollStrength,
  type TradeOpponent,
} from './index'
import { averageWealthLiang, canPay, currencyOf, formatPrice, pay, receive, sig3Big, walletTotal } from './money'
import { hashPriceRoll, itemValue, rollPriceRoll, valueFromRoll, type PriceRoll } from './value'

/** 拍卖与截杀的数值。没标【草稿】的是作者定的；价格相关的倍数用整数百分比 / 千分比（金额是 bigint，不做浮点乘法） */
export const AUCTION = {
  /** 每场拍品件数（寄拍的占其中一件） */
  lots: 3,
  /** 【草稿】拍品品级：同境界 / 高一境 / 高两境（到顶停在最高境界） */
  gradeChances: { same: 0.6, up1: 0.35, up2: 0.05 },
  /** 【草稿】拍品类别权重（再受境界限制，见 allowedGoodsKind） */
  goodsWeights: { consumable: 0.2, artifact: 0.5, technique: 0.3 } satisfies Record<GoodsKind, number>,
  /** 【草稿】一场的固定来客人数，每件拍品从里面挑竞拍者 */
  guests: 5,
  /** 【草稿】每件拍品的竞拍者人数（含两端） */
  bidders: [2, 4] as const,
  /** 【草稿】起拍价 = 估值 × 此百分比 */
  startPct: 80n,
  /** 【草稿】竞拍者的隐藏上限 = 估值 × 此千分比区间 */
  capPermille: [700, 1500] as const,
  /** 【草稿】主角小加、大加后的价格（原价的百分比） */
  smallPct: 110n,
  bigPct: 130n,
  /** 【草稿】主角出价后，上限不到新价这个百分比的人退出；别人跟价时也按这个百分比加 */
  followPct: 110n,
  /** 【草稿】大加时，上限不到新价这个百分比的人有 scareChance 被吓退 */
  scarePct: 130n,
  scareChance: 0.5,
  /** 【草稿】当前价到了某人上限的这个百分比时给一句神态提示 */
  hintPct: 85n,
  /** 【草稿】寄拍成交价 = 估值 × 此千分比区间，必定成交 */
  consignPermille: [800, 1600] as const,
  /** 截杀概率 = base + 本场付出的总价 ÷ 主角境界平均身家 × coef，封顶 max（5%–15% 作者定，系数【草稿】） */
  waylay: { base: 0.05, coef: 0.1, max: 0.15 },
}

/** 场上的一位竞拍者（一场共用一批人，每件拍品从里面挑 2–4 人） */
export interface AuctionGuest {
  name: string
  look: string
  female: boolean
}

export interface LotBidder {
  /** Auction.guests 的下标 */
  guest: number
  /** 隐藏上限（两），不显示给玩家 */
  cap: bigint
  out: boolean
  /** 神态提示（已填好名字）；还没有为空 */
  hint: string
}

export interface AuctionLot {
  id: string
  item: PendingItem & { priceRoll: PriceRoll }
  data: ItemData
  /** 主角寄拍的那件：行囊里的物品 id；不是寄拍的没有 */
  consignedItemId?: string
  start: bigint
  bidders: LotBidder[]
  /** 当前价；还没人出价时为 0n */
  price: bigint
  /** 当前领先的人：主角 / Auction.guests 的下标 / 还没有 */
  leader: 'player' | number | null
  state: 'waiting' | 'bidding' | 'ended'
  /** 场上的动静，一行一句，按先后（含结果） */
  log: string[]
  /** 结果：to 为 null 是流拍；主角得标时 itemId 是放进行囊的那件 */
  sold?: { to: 'player' | number | null; price: bigint; itemId?: string }
}

/** 截杀各段的台词；Auction 里存的是带 {foe}、{item} 的原文，Waylay 里是填好的 */
export interface WaylayLines {
  before: string
  /** 逃跑没成，只得应战 */
  blocked: string
  win: string
  lose: string
  escape: string
}

export interface Auction {
  realmId: string
  guests: AuctionGuest[]
  lots: AuctionLot[]
  /** 当前是第几件（0 起） */
  index: number
  phase: 'running' | 'done'
  text: { house: string; open: string; close: string; waylay: WaylayLines; abilities: string[]; scene?: string; mood?: string }
  source: 'ai' | 'offline'
}

export type BidKind = 'open' | 'small' | 'big'
/** 一步的结果：events 是要写进叙事的系统提示（成交、入账等），场上动静在 lot.log 里 */
export interface AuctionStep {
  game: GameState
  auction: Auction
  events: GameEvent[]
}

// ---- 小工具 ----

function pickIndex(n: number, rng: number): [number, number] {
  const [v, next] = nextRandom(rng)
  return [Math.min(n - 1, Math.floor(v * n)), next]
}

function pickKey<K extends string>(weights: Record<K, number>, rng: number): [K, number] {
  const keys = (Object.keys(weights) as K[]).filter((k) => weights[k] > 0)
  const total = keys.reduce((a, k) => a + weights[k], 0)
  const [v, next] = nextRandom(rng)
  let acc = 0
  for (const k of keys) {
    acc += weights[k]
    if (v * total < acc) return [k, next]
  }
  return [keys[keys.length - 1]!, next]
}

/** 打乱后取前 n 个 */
function sample<T>(list: readonly T[], n: number, rng: number): [T[], number] {
  const a = [...list]
  let r = rng
  for (let i = 0; i < Math.min(n, a.length); i++) {
    let j: number
    ;[j, r] = pickIndex(a.length - i, r)
    const t = a[i]!
    a[i] = a[i + j]!
    a[i + j] = t
  }
  return [a.slice(0, n), r]
}

const orderOf = (realmId: string): number => getRealm(realmId)?.order ?? 1

/** 下一个境界（含过渡境界），到顶不动 */
const upperRealm = (realmId: string): string => REALMS[Math.min(orderOf(realmId), REALMS.length - 1)]!.id

const bandAt = (realmId: string): TradeBand => bandOf(orderOf(realmId) - 1)
/** 离线词池和 TRADE_BANDS 一一对应 */
const wordsAt = (realmId: string): AuctionWords => AUCTION_WORDS[TRADE_BANDS.indexOf(bandAt(realmId))]!

const atLeastOne = (x: bigint): bigint => (x > 0n ? x : 1n)

/** 按百分比加价；加完没变大就至少加 1 两 */
function bump(price: bigint, pct: bigint): bigint {
  const n = (price * pct) / 100n
  return n > price ? n : price + 1n
}

const moneyOf = (amount: bigint, lot: AuctionLot): string => formatPrice(amount, currencyOf(lot.item.grade))

const withLot = (auction: Auction, lot: AuctionLot): Auction => ({ ...auction, lots: auction.lots.map((l, i) => (i === auction.index ? lot : l)) })

// ---- 开场 ----

/** 这件行囊物品能不能寄拍（品级不低于主角当前大境界） */
export function checkConsign(game: GameState, itemId: string): { ok: true } | { ok: false; reason: string } {
  const item = game.inventory.find((i) => i.id === itemId)
  if (!item) return { ok: false, reason: '行囊里没有这件物品' }
  if (orderOf(item.grade) < orderOf(game.realm.realmId)) return { ok: false, reason: '品级低于你当前的境界，拍卖行不收' }
  return { ok: true }
}

/** 掷一件拍品的骨架：品级 → 类别（拍卖的权重）→ 效果 → 小境界（以主角当前境界为参照）→ 价格随机数。写法同 rollGoodsItem */
function rollLotItem(rng: number, game: GameState): [AuctionLot['item'], number] {
  let r = rng
  const [v, r1] = nextRandom(r)
  r = r1
  const { same, up1 } = AUCTION.gradeChances
  const here = game.realm.realmId
  const grade = v < same ? here : v < same + up1 ? upperRealm(here) : upperRealm(upperRealm(here))
  let kind: GoodsKind
  ;[kind, r] = pickKey<GoodsKind>(AUCTION.goodsWeights, r)
  kind = allowedGoodsKind(grade, kind)
  let item: PendingItem
  if (kind === 'consumable') {
    let effect: ConsumableEffect
    ;[effect, r] = pickKey(ITEMS.consumableEffectWeights, r)
    item = { grade, category: 'consumable', effect }
  } else if (kind === 'technique') {
    const [t, r2] = rollTechniqueTraits(r)
    r = r2
    item = { grade, category: 'artifact', effect: 'technique', techniqueEffect: t.effect, compatibility: t.compatibility }
  } else {
    // 功法单独算一类，这里去掉（权重为 0 的不会被抽中）
    let effect: keyof typeof ITEMS.artifactEffectWeights
    ;[effect, r] = pickKey({ ...ITEMS.artifactEffectWeights, technique: 0 }, r)
    item = { grade, category: 'artifact', effect: effect as ArtifactEffect }
  }
  if (kind !== 'consumable') {
    let stage: number
    ;[stage, r] = rollItemStage(r, grade, game.realm)
    item.stage = stage
  }
  const [priceRoll, r3] = rollPriceRoll(r)
  return [{ ...item, priceRoll }, r3]
}

/** 寄拍的物品 → 拍品骨架（只用于显示和定收款货币；估值一律按行囊里的原物品算） */
function consignPending(item: Item): AuctionLot['item'] {
  return {
    grade: item.grade,
    category: item.category,
    effect: item.effect ?? (item.category === 'consumable' ? 'exp' : 'attrPower'),
    ...(item.techniqueEffect !== undefined ? { techniqueEffect: item.techniqueEffect } : {}),
    ...(item.compatibility !== undefined ? { compatibility: item.compatibility } : {}),
    ...(item.stage !== undefined ? { stage: item.stage } : {}),
    priceRoll: item.priceRoll ?? hashPriceRoll(item.id),
  }
}

/** 开一场：掷 3 件拍品（寄拍的占一件、位置随机）、竞拍者和上限，填离线文字；把 game.market.auction 记成 done。第一件还没开始（调 startLot） */
export function createAuction(game: GameState, consignItemId: string | null): { game: GameState; auction: Auction } {
  let consigned: Item | null = null
  if (consignItemId !== null) {
    const check = checkConsign(game, consignItemId)
    if (!check.ok) throw new Error(check.reason)
    consigned = game.inventory.find((i) => i.id === consignItemId)!
  }
  const realmId = game.realm.realmId
  const words = wordsAt(realmId)
  let r = game.rng
  let guests: AuctionGuest[]
  ;[guests, r] = sample(words.guests, AUCTION.guests, r)

  type Draft = { item: AuctionLot['item']; data: ItemData; value: bigint; consignedItemId?: string }
  const drafts: Draft[] = []
  const used = new Set<string>(consigned ? [consigned.name] : [])
  for (let i = 0; i < AUCTION.lots - (consigned ? 1 : 0); i++) {
    let item: AuctionLot['item']
    ;[item, r] = rollLotItem(r, game)
    let data: ItemData
    ;[data, r] = offlineGoodsData(item, used, r)
    drafts.push({ item, data, value: valueFromRoll(item, item.priceRoll) })
  }
  if (consigned) {
    let at: number
    ;[at, r] = pickIndex(AUCTION.lots, r)
    drafts.splice(at, 0, {
      item: consignPending(consigned),
      data: { name: consigned.name, kind: consigned.kind, description: consigned.description },
      value: itemValue(consigned),
      consignedItemId: consigned.id,
    })
  }

  const [minBidders, maxBidders] = AUCTION.bidders
  const [capLo, capHi] = AUCTION.capPermille
  const lots: AuctionLot[] = drafts.map((d, i) => {
    let extra: number
    ;[extra, r] = pickIndex(maxBidders - minBidders + 1, r)
    let seats: number[]
    ;[seats, r] = sample(
      guests.map((_, k) => k),
      minBidders + extra,
      r,
    )
    const bidders = seats.map((guest): LotBidder => {
      const [v, next] = nextRandom(r)
      r = next
      return { guest, cap: atLeastOne((d.value * BigInt(Math.round(capLo + (capHi - capLo) * v))) / 1000n), out: false, hint: '' }
    })
    return {
      id: `lot-${i + 1}`,
      item: d.item,
      data: d.data,
      ...(d.consignedItemId !== undefined ? { consignedItemId: d.consignedItemId } : {}),
      start: atLeastOne(sig3Big((d.value * AUCTION.startPct) / 100n)),
      bidders,
      price: 0n,
      leader: null,
      state: 'waiting',
      log: [],
    }
  })

  let open: number
  ;[open, r] = pickIndex(words.open.length, r)
  let close: number
  ;[close, r] = pickIndex(words.close.length, r)
  const auction: Auction = {
    realmId,
    guests: guests.map((g) => ({ ...g })),
    lots,
    index: 0,
    phase: 'running',
    text: { house: words.house, open: words.open[open]!, close: words.close[close]!, waylay: { ...words.waylay }, abilities: [...bandAt(realmId).abilities] },
    source: 'offline',
  }
  const market = game.market ? { ...game.market, auction: 'done' as const } : undefined
  return { game: { ...game, rng: r, ...(market ? { market } : {}) }, auction }
}

// ---- 竞价 ----

export function currentLot(auction: Auction): AuctionLot | null {
  return auction.phase === 'done' ? null : (auction.lots[auction.index] ?? null)
}

/** 当前价到了谁上限的 85%，给一句神态提示（每人每件最多一次）。返回改好的 lot（会往 lot.log 里追加） */
function addHints(auction: Auction, lot: AuctionLot, rng: number): [AuctionLot, number] {
  const pool = [...AUCTION_HINTS, ...wordsAt(auction.realmId).hints]
  let r = rng
  const log = [...lot.log]
  const bidders = lot.bidders.map((b) => {
    if (b.out || b.hint || lot.price * 100n < b.cap * AUCTION.hintPct) return b
    let i: number
    ;[i, r] = pickIndex(pool.length, r)
    const hint = pool[i]!.replace('{n}', () => auction.guests[b.guest]!.name)
    log.push(`${hint}。`)
    return { ...b, hint }
  })
  return [{ ...lot, bidders, log }, r]
}

/** 寄拍的当场走完：成交价 = 估值 × 0.8–1.6，必定成交，货款入账、物品离开行囊 */
function resolveConsign(game: GameState, auction: Auction, lot: AuctionLot): AuctionStep {
  const item = game.inventory.find((i) => i.id === lot.consignedItemId)
  if (!item) {
    const ended: AuctionLot = { ...lot, state: 'ended', sold: { to: null, price: 0n }, log: [...lot.log, '寄拍的东西已经不在你手上，这一件撤了下来。'] }
    return { game, auction: withLot(auction, ended), events: [] }
  }
  const [lo, hi] = AUCTION.consignPermille
  const [u, r1] = nextRandom(game.rng)
  const [w, r2] = pickIndex(lot.bidders.length, r1)
  const price = atLeastOne(sig3Big((itemValue(item) * BigInt(Math.round(lo + (hi - lo) * u))) / 1000n))
  const winner = lot.bidders[w]!.guest
  const name = auction.guests[winner]!.name
  const other = lot.bidders.find((b) => b.guest !== winner)
  const log = [
    ...lot.log,
    other ? `${auction.guests[other.guest]!.name}先开了口，${name}一路跟价，场上的价码一点点往上走。` : `${name}开了口，场上的价码一点点往上走。`,
    `${name}最终以 ${moneyOf(price, lot)} 拿下「${item.name}」。`,
  ]
  // 拍下它的人上限不能低于成交价
  const bidders = lot.bidders.map((b) => (b.guest === winner && b.cap < price ? { ...b, cap: price } : b))
  const ended: AuctionLot = { ...lot, bidders, price, leader: winner, state: 'ended', sold: { to: winner, price }, log }
  return {
    game: {
      ...game,
      rng: r2,
      wallet: receive(game.wallet, price, currencyOf(item.grade)),
      inventory: game.inventory.filter((i) => i.id !== item.id),
    },
    auction: withLot(auction, ended),
    events: [{ kind: 'system', text: `结算：寄拍的「${item.name}」以 ${moneyOf(price, lot)} 拍出，货款入账` }],
  }
}

/** 当前这件开拍：有人开叫或等主角开口；寄拍的当场走完 */
export function startLot(game: GameState, auction: Auction): AuctionStep {
  const lot = currentLot(auction)
  if (!lot || lot.state !== 'waiting') return { game, auction, events: [] }
  if (lot.consignedItemId !== undefined) return resolveConsign(game, auction, lot)
  const eligible = lot.bidders.filter((b) => b.cap >= lot.start)
  if (eligible.length === 0) {
    const waiting: AuctionLot = { ...lot, state: 'bidding', log: [...lot.log, `起拍价 ${moneyOf(lot.start, lot)}，场上无人开叫，都看向了你。`] }
    return { game, auction: withLot(auction, waiting), events: [] }
  }
  const [i, r1] = pickIndex(eligible.length, game.rng)
  const opener = eligible[i]!.guest
  const opened: AuctionLot = {
    ...lot,
    state: 'bidding',
    price: lot.start,
    leader: opener,
    log: [...lot.log, `${auction.guests[opener]!.name}以起拍价 ${moneyOf(lot.start, lot)} 开叫。`],
  }
  const [hinted, r] = addHints(auction, opened, r1)
  return { game: { ...game, rng: r }, auction: withLot(auction, hinted), events: [] }
}

/** 能不能这样出价，出多少：open 只在没人开叫时用，small / big 只在有当前价时用；钱不够给原因 */
export function checkBid(game: GameState, auction: Auction, kind: BidKind): { ok: true; price: bigint; currency: number } | { ok: false; reason: string } {
  const lot = currentLot(auction)
  if (!lot || lot.state !== 'bidding') return { ok: false, reason: '现在不是出价的时候' }
  if (kind === 'open' && lot.price > 0n) return { ok: false, reason: '已经有人开叫了' }
  if (kind !== 'open' && lot.price <= 0n) return { ok: false, reason: '还没有人出价，先以起拍价开口' }
  const price = kind === 'open' ? lot.start : bump(lot.price, kind === 'big' ? AUCTION.bigPct : AUCTION.smallPct)
  const currency = currencyOf(lot.item.grade)
  if (!canPay(game.wallet, price, currency)) {
    const low = currency > 0 && walletTotal(game.wallet) >= price
    return {
      ok: false,
      reason: low ? `钱不够：这件只收${CURRENCY_NAMES[currency]}及以上，低级货币不能向上兑换` : `钱不够：需 ${formatPrice(price, currency)}`,
    }
  }
  return { ok: true, price, currency }
}

/** 出价并结算其他人的反应；没人跟就得标（付款、取货）。checkBid 不通过时抛错 */
export function bidLot(game: GameState, auction: Auction, kind: BidKind): AuctionStep {
  const check = checkBid(game, auction, kind)
  if (!check.ok) throw new Error(check.reason)
  const lot = currentLot(auction)!
  const { price, currency } = check
  const money = moneyOf(price, lot)
  const log = [...lot.log, kind === 'open' ? `你开口应下起拍价 ${money}。` : kind === 'big' ? `你一口气把价抬到 ${money}。` : `你出价 ${money}。`]

  let r = game.rng
  const bidders = lot.bidders.map((b) => {
    if (b.out) return b
    const name = auction.guests[b.guest]!.name
    if (b.cap * 100n < price * AUCTION.followPct) {
      log.push(`${name}摇了摇头，不再跟价。`)
      return { ...b, out: true }
    }
    if (kind === 'big' && b.cap * 100n < price * AUCTION.scarePct) {
      const [v, next] = nextRandom(r)
      r = next
      if (v < AUCTION.scareChance) {
        log.push(`${name}被你这一口价吓退了。`)
        return { ...b, out: true }
      }
    }
    return b
  })

  const able = bidders.filter((b) => !b.out)
  if (able.length > 0) {
    const [i, r1] = pickIndex(able.length, r)
    const follower = able[i]!
    const raised = bump(price, AUCTION.followPct)
    const next = raised > follower.cap ? follower.cap : raised
    log.push(`${auction.guests[follower.guest]!.name}跟价，叫到 ${moneyOf(next, lot)}。`)
    const [hinted, r2] = addHints(auction, { ...lot, bidders, price: next, leader: follower.guest, log }, r1)
    return { game: { ...game, rng: r2 }, auction: withLot(auction, hinted), events: [] }
  }

  const wallet = pay(game.wallet, price, currency)
  if (!wallet) throw new Error('钱不够')
  const granted = grantItem({ ...game, rng: r, wallet }, lot.item, lot.data)
  log.push(`无人再跟，你以 ${money} 得标。`)
  const ended: AuctionLot = { ...lot, bidders, price, leader: 'player', state: 'ended', sold: { to: 'player', price, itemId: granted.item.id }, log }
  return {
    game: granted.game,
    auction: withLot(auction, ended),
    events: [{ kind: 'system', text: `结算：以 ${money} 拍得「${lot.data.name}」` }],
  }
}

/** 放弃这件 */
export function passLot(game: GameState, auction: Auction): AuctionStep {
  const lot = currentLot(auction)
  if (!lot || lot.state !== 'bidding') throw new Error('现在没有可放弃的拍品')
  const log = [...lot.log, '你放弃了。']
  const live = lot.bidders.filter((b) => !b.out && b.cap >= lot.start).sort((a, b) => (a.cap > b.cap ? -1 : a.cap < b.cap ? 1 : 0))
  const top = live[0]
  if (!top) {
    const ended: AuctionLot = { ...lot, state: 'ended', sold: { to: null, price: 0n }, log: [...log, '没人愿出起拍价，流拍。'] }
    return { game, auction: withLot(auction, ended), events: [] }
  }
  const second = live[1]?.cap ?? 0n
  const floor = lot.price > second ? lot.price : second
  // 取三位有效数字：不超过得标者的上限，也不低于场上已经叫到的价
  let price = sig3Big(floor < top.cap ? floor : top.cap)
  if (price > top.cap) price = top.cap
  if (price < lot.price) price = lot.price
  log.push(`${auction.guests[top.guest]!.name}以 ${moneyOf(price, lot)} 得标。`)
  const ended: AuctionLot = { ...lot, price, leader: top.guest, state: 'ended', sold: { to: top.guest, price }, log }
  return { game, auction: withLot(auction, ended), events: [] }
}

/** 这件拍完后：接着开拍下一件；没有下一件就 phase = 'done' */
export function nextLot(game: GameState, auction: Auction): AuctionStep {
  const lot = currentLot(auction)
  if (!lot || lot.state !== 'ended') return { game, auction, events: [] }
  if (auction.index + 1 >= auction.lots.length) return { game, auction: { ...auction, phase: 'done' }, events: [] }
  return startLot(game, { ...auction, index: auction.index + 1 })
}

// ---- 截杀 ----

export interface Waylay {
  /** 截杀者：Auction.guests 的下标 */
  foe: number
  itemId: string
  itemName: string
  strength: TradeStrength
  /** 风险推测（80% 准确） */
  guess: TradeStrength
  lines: WaylayLines
}

const wonLots = (auction: Auction): AuctionLot[] => auction.lots.filter((l) => l.sold?.to === 'player' && l.sold.itemId !== undefined)

/** 散场时遭截杀的概率；没拍得东西为 0 */
export function waylayChance(game: GameState, auction: Auction): number {
  const won = wonLots(auction)
  if (won.length === 0) return 0
  const total = won.reduce((sum, l) => sum + l.sold!.price, 0n)
  const ratio = Number((total * 1_000_000n) / averageWealthLiang(game.realm.realmId)) / 1_000_000
  const { base, coef, max } = AUCTION.waylay
  return Math.min(max, base + ratio * coef)
}

/** 散场时掷一次；force（开发模式）时只要拍得过东西就必遭 */
export function rollWaylay(game: GameState, auction: Auction, force = false): { game: GameState; waylay: Waylay | null } {
  const won = wonLots(auction)
  if (won.length === 0) return { game, waylay: null }
  let r = game.rng
  if (!force) {
    const [v, next] = nextRandom(r)
    r = next
    if (v >= waylayChance(game, auction)) return { game: { ...game, rng: r }, waylay: null }
  }
  const lot = won.reduce((best, l) => (l.sold!.price > best.sold!.price ? l : best))
  const losers = lot.bidders.length > 0 ? lot.bidders.map((b) => b.guest) : auction.guests.map((_, i) => i)
  const [i, r1] = pickIndex(losers.length, r)
  const foe = losers[i]!
  const [strength, r2] = rollStrength(r1)
  const [guess, r3] = guessStrength(strength, r2)
  // AI 常在占位符两边留空格，一并去掉
  const fill = (s: string) => s.replace(/ *\{foe\} */g, () => auction.guests[foe]!.name).replace(/ *\{item\} */g, () => lot.data.name)
  const raw = auction.text.waylay
  return {
    game: { ...game, rng: r3 },
    waylay: {
      foe,
      itemId: lot.sold!.itemId!,
      itemName: lot.data.name,
      strength,
      guess,
      lines: { before: fill(raw.before), blocked: fill(raw.blocked), win: fill(raw.win), lose: fill(raw.lose), escape: fill(raw.escape) },
    },
  }
}

export function waylayOpponent(auction: Auction, waylay: Waylay): TradeOpponent {
  const guest = auction.guests[waylay.foe]!
  const band = bandAt(auction.realmId)
  return {
    name: guest.name,
    title: '拍场上与你竞价的人',
    appearance: guest.look || band.tone,
    abilities: auction.text.abilities.length > 0 ? auction.text.abilities : band.abilities,
    offset: STRENGTH_OFFSET[waylay.strength],
    ...(auction.text.scene ? { scene: auction.text.scene } : {}),
    ...(auction.text.mood ? { mood: auction.text.mood } : {}),
  }
}

/** 选了逃跑：掷主动逃跑成功率；成了扣运（同战斗逃跑，运为 0 时不写扣运） */
export function fleeWaylay(game: GameState): { game: GameState; success: boolean; events: GameEvent[] } {
  const roll = rollActiveEscape(game)
  if (!roll.success) return { game: roll.game, success: false, events: [] }
  const cost = Math.min(roll.game.luck, COMBAT.escape.luckCost)
  const text = cost > 0 ? `成功脱身，运 −${cost.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}` : '成功脱身'
  return { game: { ...roll.game, luck: roll.game.luck - cost }, success: true, events: [{ kind: 'system', text }] }
}

/** 截杀落败：拍品被夺走（战斗本身的落败由战斗结算） */
export function settleWaylayLoss(game: GameState, waylay: Waylay): ActionResult {
  if (!game.inventory.some((i) => i.id === waylay.itemId)) return { game, events: [] }
  return {
    game: { ...game, inventory: game.inventory.filter((i) => i.id !== waylay.itemId) },
    events: [{ kind: 'system', text: `结算：「${waylay.itemName}」被夺走了` }],
  }
}

// ---- AI 文字（提示词 auction.md） ----

const HAS_DIGIT = /[0-9０-９%％]/
const PLACEHOLDERS = /\{(foe|item)\}/g

/** 不含数字，不写占位符 */
const textField = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !HAS_DIGIT.test(s), { message: '不能含数字或百分号' })
    .refine((s) => !/[{}]/.test(s), { message: '不要写占位符，直接写成文字' })

/** 截杀台词：只允许 {foe}、{item} 两个占位符；截杀者是谁事先不知道，不能用他 / 她指代 */
const waylayLine = z
  .string()
  .trim()
  .min(1)
  .max(140)
  .refine((s) => !HAS_DIGIT.test(s), { message: '不能含数字或百分号' })
  .refine((s) => !/[{}]/.test(s.replace(PLACEHOLDERS, '')), { message: '只能用 {foe}、{item} 两个占位符' })
  .refine((s) => !/[他她]/.test(s.replace(/其他|他人|他乡|他日|他处/g, '')), { message: '指代截杀者只用 {foe}，不要写「他」「她」' })
  .refine((s) => !s.includes('截杀者'), { message: '不要写「截杀者」三个字，指代对方用 {foe}' })

// 结局字段的名字自带视角（youWin / youLose / youEscape：主角赢 / 输 / 逃），applyAuctionText 再映射回 WaylayLines
export const auctionTextSchema = z.object({
  /** 拍卖会所在的具体小场景（写进环境缓存） */
  scene: textField(16),
  /** 景物意象（写进环境缓存） */
  mood: textField(10),
  /** 拍卖行的名字 */
  house: textField(16),
  /** 开场叙事，两句内 */
  open: textField(120),
  /** 收尾叙事，一句 */
  close: textField(80),
  guests: z.array(z.object({ name: textField(12), look: textField(40) })),
  /** 只有不是寄拍的拍品，按顺序 */
  lots: z.array(z.object({ name: textField(16), kind: textField(4, 2), description: textField(60) })),
  /** 截杀者动起手来的手段 */
  abilities: z.array(textField(30)).min(1).max(3),
  waylay: z.object({
    before: waylayLine
      .refine((s) => s.includes('{foe}') && s.includes('{item}'), { message: 'before 里必须同时写 {foe} 和 {item}' })
      .describe('散场后有人拦路抢拍品：截杀者 {foe} 拦住你，索要 {item}'),
    blocked: waylayLine.describe('你转身想跑，被截杀者拦住去路，只得迎战'),
    youWin: waylayLine.describe('结局是你（主角）赢：你击退截杀者，拍品仍在你手里'),
    youLose: waylayLine.describe('结局是你（主角）输：截杀者赢了，你被打倒，拍品被夺走；不能写对方被你打倒'),
    youEscape: waylayLine.describe('结局是你（主角）逃走：你甩开截杀者，拍品保住'),
  }),
})
export type AuctionTextOutput = z.infer<typeof auctionTextSchema>

/**
 * 按这场拍卖约束 AI 输出：来客人数和拍品件数一致、不重名、不撞去重缓存；来客外貌的代词与性别一致；胜负没写反。
 */
export function auctionTextSchemaFor(auction: Auction, avoid: RecentAvoid = {}): z.ZodType<AuctionTextOutput> {
  const guestCount = auction.guests.length
  const fresh = auction.lots.filter((l) => l.consignedItemId === undefined).length
  const consigned = auction.lots.filter((l) => l.consignedItemId !== undefined).map((l) => l.data.name)
  return auctionTextSchema.superRefine((v, ctx) => {
    const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path })
    if (v.guests.length !== guestCount) issue(`guests 必须正好 ${guestCount} 位`, ['guests'])
    if (v.lots.length !== fresh) issue(`lots 必须正好 ${fresh} 件`, ['lots'])
    const guestNames = v.guests.map((g) => g.name)
    if (new Set(guestNames).size !== guestNames.length) issue('来客称呼不能重复', ['guests'])
    const lotNames = v.lots.map((l) => l.name)
    if (new Set([...lotNames, ...consigned]).size !== lotNames.length + consigned.length) issue('拍品名称不能重复（也不能和寄拍品同名）', ['lots'])
    v.guests.forEach((g, i) => {
      if (isRecentName(g.name, avoid.characters)) issue(recentClashMessage('characters', g.name), ['guests', i, 'name'])
      const guest = auction.guests[i]
      if (guest && pronounMismatch(g.look, guest.female)) {
        issue(`这位来客是${guest.female ? '女' : '男'}性，指代只能用「${guest.female ? '她' : '他'}」`, ['guests', i, 'look'])
      }
    })
    v.lots.forEach((l, i) => {
      if (isRecentName(l.name, avoid.items)) issue(recentClashMessage('items', l.name), ['lots', i, 'name'])
    })
    if (v.waylay.youLose.includes('被你')) issue('waylay.youLose 是你输（对方赢），不能写对方被你打倒', ['waylay', 'youLose'])
    if (v.waylay.youWin.includes('你被')) issue('waylay.youWin 是你赢，不能写你被对方打倒', ['waylay', 'youWin'])
  })
}

export function auctionPromptVars(game: GameState, auction: Auction): Record<string, string> {
  const realm = getRealm(auction.realmId)
  const band = bandAt(auction.realmId)
  const layer = mapLayerOf(auction.realmId)
  const fresh = auction.lots.filter((l) => l.consignedItemId === undefined)
  const consigned = auction.lots.find((l) => l.consignedItemId !== undefined)
  return {
    playerRealm: formatRealm(game.realm),
    realmDescription: realm?.description ?? '',
    mapLayer: layer.name,
    mapSpan: layer.span,
    bandName: band.name,
    bandTone: band.tone,
    currency: CURRENCY_NAMES[currencyOf(auction.realmId)]!,
    here: placePromptText(game),
    houseSample: wordsAt(auction.realmId).house,
    guestCount: String(auction.guests.length),
    guests: auction.guests.map((g, i) => `来客${i + 1}：${g.female ? '女' : '男'}，身份示例（不要照抄）：${g.name}`).join('\n'),
    lotCount: String(fresh.length),
    lots: fresh.map((l, i) => goodsLine(game, l, i)).join('\n'),
    consigned: consigned
      ? `另有一件「${consigned.data.name}」是主角自己拿来寄拍的：不用给它起名，也不写进 lots。`
      : '本场没有主角寄拍的东西。',
    recent: recentPromptText(game.recent, ['scenes', 'characters', 'items']),
  }
}

/** 用 AI 文字替换离线文字；寄拍的那件保留原名。在第一件开拍（startLot）之前调用 */
export function applyAuctionText(auction: Auction, v: AuctionTextOutput): Auction {
  let next = 0
  return {
    ...auction,
    guests: auction.guests.map((g, i) => {
      const t = v.guests[i]
      return t ? { name: t.name, look: t.look, female: g.female } : g
    }),
    lots: auction.lots.map((l) => {
      if (l.consignedItemId !== undefined) return l
      const t = v.lots[next++]
      return t ? { ...l, data: { name: t.name, kind: t.kind, description: t.description } } : l
    }),
    text: {
      house: v.house,
      open: v.open,
      close: v.close,
      waylay: { before: v.waylay.before, blocked: v.waylay.blocked, win: v.waylay.youWin, lose: v.waylay.youLose, escape: v.waylay.youEscape },
      abilities: [...v.abilities],
      scene: v.scene,
      mood: v.mood,
    },
    source: 'ai',
  }
}

/** 环境、竞拍者称呼、拍品名写进去重缓存（寄拍的不记） */
export function rememberAuction(game: GameState, auction: Auction): GameState {
  return rememberRecent(game, {
    scenes: auction.text.scene ? [sceneEntry(auction.text.scene, auction.text.mood)] : [],
    characters: auction.guests.map((g) => g.name),
    items: auction.lots.filter((l) => l.consignedItemId === undefined).map((l) => l.data.name),
  })
}
