// 交易模块（第一期：游历「交易」事件里的路遇行商）。
// 代码定好一切数值（来人、身家、强弱、货物的品级 / 类别 / 效果 / 估值、讨价效果、抢夺结算），AI 只写文字（称呼、气派、开场白、货名与描述、台词）；
// AI 失败时退回离线词池（bands.ts）。遭遇本身不存档（和战斗一样，刷新页面等于这次交易作罢），钱包和买到的物品写进 GameState。
import { z } from 'zod'
import { defineModule } from '../../module'
import { nextRandom } from '../../random'
import {
  CATEGORY_LABELS,
  EFFECT_LABELS,
  ITEMS,
  TECHNIQUE_EFFECT_LABELS,
  TECHNIQUE_TYPE_LABELS,
  describePendingItem,
  grantItem,
  gradeLabel,
  rollItemStage,
  rollTechniqueTraits,
  techniqueTypeOf,
  type ArtifactEffect,
  type ConsumableEffect,
  type GameEvent,
  type GameState,
  type Item,
  type ItemData,
  type PendingItem,
} from '../../game'
import { CURRENCY_NAMES, REALMS, formatRealm, getRealm, type RealmState } from '../realm'
import { MAP_SCALES, mapTierOf, originPromptText, placePromptText } from '../map'
import { isRecentName, recentClashMessage, recentPromptText, rememberRecent, sceneEntry, type RecentAvoid } from '../../game/recent'
import {
  STRENGTH_GUESS_TEXT,
  STRENGTH_OFFSET,
  STRENGTH_REAL_LABELS,
  TRADE,
  WHO_LABELS,
  type GoodsKind,
  type TradeSide,
  type TradeStrength,
  type TradeWho,
  type WealthTier,
} from './data'
import {
  HAGGLE_ALLOWED_LINES,
  HAGGLE_DENIED_LINES,
  HAGGLE_SCRIPTS,
  OFFLINE_EFFECT_NAMES,
  OFFLINE_GOODS_DESC,
  OFFLINE_GOODS_NAMES,
  bandOf,
  goodsNameTier,
  type EncounterLines,
  type HaggleReactions,
  type TradeBand,
} from './bands'
import { goodsKindOf, itemValue, rollPriceRoll, valueFromRoll, type PriceRoll } from './value'
import { canPay, currencyOf, formatPrice, pay, receive, sig3Big, takeShare, walletTotal, wealthLiang } from './money'
import { ACQUAINTANCE_TRADE, acquaintanceBuyPrice, acquaintanceSellPrice, type AcquaintancePayMode } from './acquaintance'
import { friendHaggleChoice } from './friend'
import { fillShopText, marketCounterOf, marketKeeperOf } from './market'

export * from './friend'
export * from './market'
export * from './auction'
export * from './ransom'
export * from './data'
export * from './bands'
export * from './money'
export * from './acquaintance'
export * from './dismantle'
export { goodsKindOf, stageValueFactor, rollItemValue, itemValue, rollPriceRoll, hashPriceRoll, worthOf, valueFromRoll, itemWorth } from './value'
export type { PriceRoll } from './value'

// ---- 小工具 ----

type Rng = number

function pickIndex(n: number, rng: Rng): [number, Rng] {
  const [v, next] = nextRandom(rng)
  return [Math.min(n - 1, Math.floor(v * n)), next]
}

function pickKey<K extends string>(weights: Record<K, number>, rng: Rng): [K, Rng] {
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

const realmIndex = (realmId: string): number => Math.max(0, (getRealm(realmId)?.order ?? 1) - 1)
const LAST = REALMS.length - 1

/** 下一个境界（含过渡境界），到顶不动 */
export function nextRealmId(realmId: string): string {
  return REALMS[Math.min(realmIndex(realmId) + 1, LAST)]!.id
}

/** 下一个大境界（跳过过渡境界），到顶不动：神秘商人的货 */
export function nextMajorRealmId(realmId: string): string {
  let j = realmIndex(realmId) + 1
  while (j < LAST && REALMS[j]!.flags.transitional) j++
  return REALMS[Math.min(j, LAST)]!.id
}

const pronounOf = (female: boolean) => (female ? '她' : '他')

// ---- 物品估值 ----
// 估值（goodsKindOf / stageValueFactor / rollPriceRoll / worthOf / valueFromRoll / itemValue）在 ./value.ts：物品放进行囊时只写入价格随机数 priceRoll（对玩家不可见），
// 价格按当前身家和当前规则现算（改了身家或估值规则，全部物品联动）。game/loot.ts 的 grantItem 也要用它，所以单独成文件、不依赖本文件（避免循环依赖）。

// ---- 遭遇 ----

/** 行商的一件货：代码定的骨架（品级、类别、效果、估值）+ 文字（离线词池先填，AI 写成后替换） */
export interface TradeGood {
  id: string
  item: PendingItem & { priceRoll: PriceRoll }
  data: ItemData
}

/** 遭遇的文字：都是写好的最终文字（离线词池的占位符已填好） */
export interface EncounterText {
  /** 对方的短称呼，如「背竹篓的老货郎」 */
  nick: string
  /** 一句外貌或气派；离线词池没有时为空 */
  look: string
  /** 开场白 */
  open: string
  /** 动起手来的手段（给战斗当敌人能力） */
  abilities: string[]
  lines: EncounterLines
  /** 遭遇的具体小场景与景物意象（AI 写成才有，离线没有）；写进环境缓存，抢夺时战斗叙事沿用 */
  scene?: string
  mood?: string
}

/** 熟人买卖的附加信息（who = 'friend' 才有） */
export interface FriendDeal {
  personId: string
  /** 对方好感：价钱和置换要价按它算，讨价败招会扣 */
  favor: number
  /** 结算方式：钱或物皆可 / 只能物 */
  payMode: AcquaintancePayMode
  /** 货物 id → 已经提议置换的次数 */
  swapTries: Record<string, number>
}

/** 市集铺子（who = 'market' 才有） */
export interface MarketShop {
  /** 市集名，如「柳家湾集市」 */
  place: string
  /** 铺名，如「济世堂」 */
  name: string
  /** 铺子类别，如「药铺」 */
  kind: string
  /** 一句铺面描述 */
  desc: string
  /** 铺子正缺的东西（离线讨价脚本里用） */
  need?: string
}

export interface TradeEncounter {
  who: TradeWho
  /** 只有市集铺子（who = 'market'）才有；text.nick 是掌柜的称呼 */
  shop?: MarketShop
  /** 只有熟人买卖（who = 'friend'）才有 */
  friend?: FriendDeal
  /** 遭遇时主角的大境界（行商身家、格调按它算）；熟人买卖写对方当前的大境界 */
  realmId: string
  female: boolean
  wealthTier: WealthTier
  strength: TradeStrength
  /** 风险推测（按钮旁显示，80% 准确） */
  guess: TradeStrength
  /** 本场能否讨价（神秘商人永远不能） */
  haggle: boolean
  /** 离线讨价脚本的性格（HAGGLE_SCRIPTS 的下标） */
  personality: number
  /** 价格倍数：神秘商人 1.5，其余 1 */
  priceFactor: number
  goods: TradeGood[]
  text: EncounterText
  /** 文字来源：AI 写成 / 离线示例 */
  source: 'ai' | 'offline'
  /** 讨价修正：货物 id / 行囊物品 id → 价格倍数 */
  buyMods: Record<string, number>
  sellMods: Record<string, number>
  /** 已经讨过价的（每件只能讨一次） */
  buyTried: string[]
  sellTried: string[]
  /** 讨价败招后不卖了的货 / 不收了的物品 */
  refusedBuy: string[]
  refusedSell: string[]
}

/** 开始一场交易的参数 */
export interface EncounterOverrides {
  /**
   * 来人：游历 / 赶路掷事件时已经在交易的内容表里抽好（events/data.ts 的 EVENT_TABLE.trade.contents，用 tradeWhoOfContent 从 event.path[0] 换算），
   * 这里不再掷；不传按普通行商。
   */
  who?: TradeWho | null
  /** 能否讨价的强制项（开发模式）：null / 不传为正常掷 */
  haggle?: boolean | null
}

/** 掷身家档位 */
export function rollWealthTier(rng: Rng): [WealthTier, Rng] {
  const [v, next] = nextRandom(rng)
  let acc = 0
  for (const t of TRADE.wealthTiers) {
    acc += t.chance
    if (v < acc) return [t.tier, next]
  }
  return ['common', next]
}

export const wealthFactorOf = (tier: WealthTier): number => TRADE.wealthTiers.find((t) => t.tier === tier)?.factor ?? 1
export const wealthLabelOf = (tier: WealthTier): string => TRADE.wealthTiers.find((t) => t.tier === tier)?.label ?? ''

/** 掷强弱：同境界 60%、弱一境 20%、强一境 20% */
export function rollStrength(rng: Rng): [TradeStrength, Rng] {
  const [v, next] = nextRandom(rng)
  const s = TRADE.strength
  return [v < s.even ? 'even' : v < s.even + s.weak ? 'weak' : 'strong', next]
}

/** 风险推测：80% 说准；否则说成相邻一档（弱 / 强说成同境界，同境界一半说成弱、一半说成强） */
export function guessStrength(real: TradeStrength, rng: Rng): [TradeStrength, Rng] {
  const [v, r1] = nextRandom(rng)
  if (v < TRADE.guessAccuracy) return [real, r1]
  if (real !== 'even') return ['even', r1]
  const [v2, r2] = nextRandom(r1)
  return [v2 < 0.5 ? 'weak' : 'strong', r2]
}

/** 这个品级允许的类别：炼体只有消耗品；苍穹以上没有功法，改成实物 */
export function allowedGoodsKind(grade: string, kind: GoodsKind): GoodsKind {
  if (ITEMS.consumableOnlyGrades.includes(grade)) return 'consumable'
  const max = getRealm(ITEMS.techniqueMaxGrade)?.order ?? Infinity
  if (kind === 'technique' && (getRealm(grade)?.order ?? 0) > max) return 'artifact'
  return kind
}

/**
 * 掷一件货的骨架：类别（受品级限制）→ 效果（功法再掷类型、具体效果和适合度）→ 小境界（非消耗品且给了 ref 时，以 ref 为参照，见 rollItemStage）→ 价格随机数（priceRoll，价格按当前身家现算）。
 * ref：主角当前境界（神秘商人的货也一样）。
 */
export function rollGoodsItem(rng: Rng, grade: string, ref?: Pick<RealmState, 'realmId' | 'stage'>): [PendingItem & { priceRoll: PriceRoll }, Rng] {
  let r = rng
  let kind: GoodsKind
  ;[kind, r] = pickKey(TRADE.goodsWeights, r)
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
  if (ref && kind !== 'consumable') {
    let stage: number
    ;[stage, r] = rollItemStage(r, grade, ref)
    item.stage = stage
  }
  const [priceRoll, r3] = rollPriceRoll(r)
  return [{ ...item, priceRoll }, r3]
}

/** 给提示词和界面用的一行说明：品级·类别·效果 */
export function goodsMeta(p: PendingItem): { grade: string; category: string; effect: string } {
  return describePendingItem(p)
}

/** 离线货名的候选：先按档和效果取（名字和效果对得上），取不到再按类别取 */
export function offlineNamePool(p: PendingItem): string[] {
  const tier = goodsNameTier(realmIndex(p.grade))
  const byEffect = p.effect === 'technique' ? undefined : OFFLINE_EFFECT_NAMES[tier]?.[p.effect]
  return byEffect && byEffect.length > 0 ? byEffect : OFFLINE_GOODS_NAMES[tier]![goodsKindOf(p)]
}

/** 离线货物文字：从离线词池里取名字（本场不重复）和描述 */
export function offlineGoodsData(p: PendingItem, used: Set<string>, rng: Rng): [ItemData, Rng] {
  const kind = goodsKindOf(p)
  const pool = offlineNamePool(p)
  const free = pool.filter((n) => !used.has(n))
  const list = free.length > 0 ? free : pool
  const [i, r1] = pickIndex(list.length, rng)
  const name = list[i]!
  used.add(name)
  const descs = OFFLINE_GOODS_DESC[kind]
  const [j, r2] = pickIndex(descs.length, r1)
  const typeName = kind === 'technique' ? '功法' : kind === 'consumable' ? (p.grade === 'lianti' ? '药物' : '丹药') : '器物'
  return [{ name: name.replace(/^《|》$/g, ''), kind: typeName, description: descs[j]! }, r2]
}

/** 填离线词池的占位符 */
export function fillTradeText(s: string, o: { band: TradeBand; nick?: string; female?: boolean; item?: string; need?: string }): string {
  const ta = pronounOf(o.female === true)
  return s
    .replace(/\{nick\}/g, o.nick ?? '对方')
    .replace(/\{ta\}/g, ta)
    .replace(/\{he\}/g, ta)
    .replace(/\{box\}/g, o.band.box)
    .replace(/\{item\}/g, o.item ?? '这件东西')
    .replace(/\{need\}/g, o.need ?? '急用的材料')
    .replace(/\{(ride|rest|purse|guest|sect|sky|ledger|crew)\}/g, (_, k: keyof TradeBand['words']) => o.band.words[k])
}

function offlineText(enc: Omit<TradeEncounter, 'text' | 'source'>, rng: Rng): [EncounterText, Rng] {
  const band = bandOf(realmIndex(enc.realmId))
  let r = rng
  let nick: string
  let open: string
  if (enc.who === 'mystic') {
    let i: number
    ;[i, r] = pickIndex(band.mystics.length, r)
    const m = band.mystics[i]!
    nick = m.nick
    open = fillTradeText(m.quote, { band, nick, female: enc.female })
  } else {
    const pool = enc.female && band.nicksF.length > 0 ? band.nicksF : band.nicks
    let i: number
    ;[i, r] = pickIndex(pool.length, r)
    nick = pool[i]!
    open = fillTradeText(HAGGLE_SCRIPTS[enc.personality]!.open, { band, nick, female: enc.female })
  }
  const lines = Object.fromEntries(
    Object.entries(band.lines).map(([k, v]) => [k, fillTradeText(v, { band, nick, female: enc.female })]),
  ) as unknown as EncounterLines
  return [{ nick, look: '', open, abilities: [...band.abilities], lines }, r]
}

/**
 * 开始一场路遇交易：来人由调用方给（事件里抽好的），再掷身家、强弱、风险推测、货物（品级、类别、效果、估值）、性别、性格、能否讨价，
 * 再用离线词池先填好文字（AI 写成后用 applyEncounterText 替换）。随机数写回返回的 game。
 */
export function createEncounter(game: GameState, overrides: EncounterOverrides = {}): { game: GameState; encounter: TradeEncounter } {
  const realmId = game.realm.realmId
  let r: Rng = game.rng
  const who: TradeWho = overrides.who ?? 'normal'

  let wealthTier: WealthTier = 'common'
  let strength: TradeStrength = 'even'
  let guess: TradeStrength = 'even'
  const goods: TradeGood[] = []
  const used = new Set<string>()
  const addGood = (grade: string) => {
    let item: TradeGood['item']
    ;[item, r] = rollGoodsItem(r, grade, game.realm)
    let data: ItemData
    ;[data, r] = offlineGoodsData(item, used, r)
    goods.push({ id: `good-${goods.length + 1}`, item, data })
  }

  if (who === 'mystic') {
    const grade = nextMajorRealmId(realmId)
    for (let i = 0; i < TRADE.mystic.goodsCount; i++) addGood(grade)
  } else {
    ;[wealthTier, r] = rollWealthTier(r)
    ;[strength, r] = rollStrength(r)
    ;[guess, r] = guessStrength(strength, r)
    const [lo, hi] = TRADE.goodsCount
    let n: number
    ;[n, r] = pickIndex(hi - lo + 1, r)
    for (let i = 0; i < lo + n; i++) {
      const [v, next] = nextRandom(r)
      r = next
      addGood(v < TRADE.higherGradeChance ? nextRealmId(realmId) : realmId)
    }
  }

  const [g, r1] = nextRandom(r)
  const [personality, r2] = pickIndex(HAGGLE_SCRIPTS.length, r1)
  const [h, r3] = nextRandom(r2)
  r = r3
  const haggle = who === 'mystic' ? false : overrides.haggle ?? h < TRADE.haggleChance

  const base: Omit<TradeEncounter, 'text' | 'source'> = {
    who,
    realmId,
    female: g < TRADE.femaleChance,
    wealthTier,
    strength,
    guess,
    haggle,
    personality,
    priceFactor: who === 'mystic' ? TRADE.mystic.priceFactor : 1,
    goods,
    buyMods: {},
    sellMods: {},
    buyTried: [],
    sellTried: [],
    refusedBuy: [],
    refusedSell: [],
  }
  const [text, r4] = offlineText(base, r)
  return { game: { ...game, rng: r4 }, encounter: { ...base, text, source: 'offline' } }
}

/** 行商这场的格调档 */
export function encounterBand(enc: TradeEncounter): TradeBand {
  return bandOf(realmIndex(enc.realmId))
}

/** 能讨价 / 不能讨价时卖家的一句话（离线词池，按性格挑一句） */
export function haggleNotice(enc: TradeEncounter): string {
  const lines = enc.haggle ? HAGGLE_ALLOWED_LINES : HAGGLE_DENIED_LINES
  const line = lines[enc.personality % lines.length]!
  if (enc.who === 'market') return fillShopText(enc, line)
  return fillTradeText(line, { band: encounterBand(enc), nick: enc.text.nick, female: enc.female })
}

/** 还在货单上的货（讨价败招不卖了的去掉） */
export function visibleGoods(enc: TradeEncounter): TradeGood[] {
  return enc.goods.filter((g) => !enc.refusedBuy.includes(g.id))
}

/** 能不能抢夺：只对普通行商和劫匪假扮的行商 */
export const canRob = (enc: TradeEncounter): boolean => enc.who === 'normal' || enc.who === 'bandit'

/** 能不能把东西卖给他：神秘商人只卖不收；只愿以物换物的熟人也不收 */
export const buysFromPlayer = (enc: TradeEncounter): boolean => enc.who !== 'mystic' && enc.friend?.payMode !== 'itemOnly'

const ITEM_ONLY_REASON = '对方只愿以物换物'

// ---- 价格 ----

const pctOf = (x: number) => BigInt(Math.max(0, Math.round(x * 100)))

/** 买入价（两）：估值 × 价格倍数 × 讨价修正（熟人按好感系数代替价格倍数），取 3 位有效数字，至少 1 两 */
export function buyPrice(enc: TradeEncounter, good: TradeGood): bigint {
  const value = valueFromRoll(good.item, good.item.priceRoll)
  const mod = enc.buyMods[good.id] ?? 1
  const p = enc.friend
    ? sig3Big((acquaintanceBuyPrice(value, enc.friend.favor) * pctOf(mod)) / 100n)
    : sig3Big((value * pctOf(enc.priceFactor * mod)) / 100n)
  return p > 0n ? p : 1n
}

/** 卖出价（两）：估值 × 50% × 讨价修正（熟人按好感系数代替 50%），取 3 位有效数字，至少 1 两 */
export function sellPrice(enc: TradeEncounter, item: Item): bigint {
  const mod = enc.sellMods[item.id] ?? 1
  const p = enc.friend
    ? sig3Big((acquaintanceSellPrice(itemValue(item), enc.friend.favor) * pctOf(mod)) / 100n)
    : sig3Big((itemValue(item) * pctOf(TRADE.sellRatio * mod)) / 100n)
  return p > 0n ? p : 1n
}

/** 价格的显示（按物品品级的通行货币） */
export const priceText = (price: bigint, grade: string): string => formatPrice(price, currencyOf(grade))

export type TradeCheck = { ok: true; price: bigint; currency: number } | { ok: false; reason: string }

/** 能不能买下：货在不在、钱够不够（只收物品品级所在段及更高级的货币，低级货币不能向上兑换） */
export function checkBuy(game: GameState, enc: TradeEncounter, goodId: string): TradeCheck {
  const good = visibleGoods(enc).find((g) => g.id === goodId)
  if (!good) return { ok: false, reason: '这件货已经不卖了' }
  if (enc.friend?.payMode === 'itemOnly') return { ok: false, reason: ITEM_ONLY_REASON }
  const price = buyPrice(enc, good)
  const currency = currencyOf(good.item.grade)
  if (!canPay(game.wallet, price, currency)) {
    const low = currency > 0 && walletTotal(game.wallet) >= price
    return {
      ok: false,
      reason: low
        ? `钱不够：这件只收${CURRENCY_NAMES[currency]}及以上，低级货币不能向上兑换`
        : `钱不够：需 ${formatPrice(price, currency)}`,
    }
  }
  return { ok: true, price, currency }
}

/** 掏钱时会不会被黑吃黑：劫匪假扮的行商，玩家点「买下」掏钱时动手 */
export const ambushOnBuy = (enc: TradeEncounter): boolean => enc.who === 'bandit'

/**
 * 买下一件货（普通行商、神秘商人；劫匪假扮的先走 ambushOnBuy）：付款（自动拆高级货币、找零），物品放进行囊（带着估值），货从货单上移除。
 * 付不起抛错。
 */
export function buyGood(game: GameState, enc: TradeEncounter, goodId: string): { game: GameState; encounter: TradeEncounter; item: Item; events: GameEvent[] } {
  const check = checkBuy(game, enc, goodId)
  if (!check.ok) throw new Error(check.reason)
  const good = enc.goods.find((g) => g.id === goodId)!
  const wallet = pay(game.wallet, check.price, check.currency)
  if (!wallet) throw new Error('钱不够')
  const granted = grantItem({ ...game, wallet }, good.item, good.data)
  return {
    game: granted.game,
    encounter: { ...enc, goods: enc.goods.filter((g) => g.id !== goodId) },
    item: granted.item,
    events: [{ kind: 'system', text: `买下${good.data.name}，付 ${formatPrice(check.price, check.currency)}` }],
  }
}

/** 能不能卖出：神秘商人只卖不收；讨价败招后不收了的不行 */
export function checkSell(game: GameState, enc: TradeEncounter, itemId: string): TradeCheck {
  if (!buysFromPlayer(enc)) return { ok: false, reason: enc.friend ? ITEM_ONLY_REASON : '对方只卖不收' }
  const item = game.inventory.find((i) => i.id === itemId)
  if (!item) return { ok: false, reason: '行囊里没有这件物品' }
  if (enc.refusedSell.includes(itemId)) return { ok: false, reason: '这件对方不收了' }
  return { ok: true, price: sellPrice(enc, item), currency: currencyOf(item.grade) }
}

/** 卖出一件物品：按物品品级的通行货币收款，物品从行囊移除 */
export function sellItem(game: GameState, enc: TradeEncounter, itemId: string): { game: GameState; encounter: TradeEncounter; events: GameEvent[] } {
  const check = checkSell(game, enc, itemId)
  if (!check.ok) throw new Error(check.reason)
  const item = game.inventory.find((i) => i.id === itemId)!
  return {
    game: { ...game, wallet: receive(game.wallet, check.price, check.currency), inventory: game.inventory.filter((i) => i.id !== itemId) },
    encounter: enc,
    events: [{ kind: 'system', text: `卖出${item.name}，得 ${formatPrice(check.price, check.currency)}` }],
  }
}

// ---- 讨价 ----

/** 能不能讨价：返回不能的原因，能讨返回 null */
export function haggleBlockReason(enc: TradeEncounter, side: TradeSide, id: string): string | null {
  if (enc.who === 'mystic') return '神秘商人不讲价'
  if (!enc.haggle) return '对方不讲价'
  if (side === 'sell' && enc.friend?.payMode === 'itemOnly') return ITEM_ONLY_REASON
  const tried = side === 'buy' ? enc.buyTried : enc.sellTried
  if (tried.includes(id)) return '这件已经讨过价'
  return null
}

/** 讨价的效果：便宜 / 卖贵（cheaper 统称价格往主角有利的方向变）、不变、变差、不卖 / 不收 */
export type HaggleEffect = 'better' | 'none' | 'worse' | 'refused'

export interface HaggleOutcome {
  game: GameState
  encounter: TradeEncounter
  effect: HaggleEffect
  /** 对应的反应台词键 */
  reaction: keyof HaggleReactions
  /** 结算说明，如「买入价 −20%」 */
  summary: string
}

/**
 * 结算一次讨价（每件只能讨一次）：rating 是所选选项的评级（4 上策、3 中策、2 下策、1 败招）。
 * 买入：上策 −20%，中策 −10%，下策不变；败招一半涨价 10%，一半这件不卖了。
 * 卖出：上策 +20%，中策 +10%，下策不变；败招一半压价 10%，一半这件不收了。
 * 败招的判定用 game.rng 掷一次。熟人买卖里败招还会扣好感（人脉和这场 enc.friend 一起改）。
 * 买入侧的倍数同样作用于置换的要价（见 friend.ts 的 swapGood）。
 */
export function resolveHaggle(game: GameState, enc: TradeEncounter, side: TradeSide, id: string, rating: number): HaggleOutcome {
  const reason = haggleBlockReason(enc, side, id)
  if (reason) throw new Error(reason)
  const buy = side === 'buy'
  const tried = { buyTried: buy ? [...enc.buyTried, id] : enc.buyTried, sellTried: buy ? enc.sellTried : [...enc.sellTried, id] }
  const setMod = (m: number): TradeEncounter =>
    buy ? { ...enc, ...tried, buyMods: { ...enc.buyMods, [id]: m } } : { ...enc, ...tried, sellMods: { ...enc.sellMods, [id]: m } }
  const what = !buy ? '卖出价' : enc.friend?.payMode === 'itemOnly' ? '要价' : '买入价'

  if (rating >= 2) {
    const r = Math.min(4, Math.round(rating))
    const m = (buy ? TRADE.haggle.buy : TRADE.haggle.sell)[r] ?? 1
    const pct = Math.round(Math.abs(m - 1) * 100)
    const reaction: keyof HaggleReactions = r === 4 ? 'top' : r === 3 ? 'mid' : 'low'
    return {
      game,
      encounter: setMod(m),
      effect: m === 1 ? 'none' : 'better',
      reaction,
      summary: m === 1 ? `${what}不变` : `${what}${m < 1 ? '−' : '+'}${pct}%`,
    }
  }
  const [v, rng] = nextRandom(game.rng)
  let g: GameState = { ...game, rng }
  // 熟人买卖：败招扣好感
  let friend = enc.friend
  if (friend) {
    const { personId } = friend
    const cost = ACQUAINTANCE_TRADE.haggleBadFavor
    friend = { ...friend, favor: friend.favor - cost }
    g = { ...g, social: { ...g.social, people: g.social.people.map((p) => (p.id === personId ? { ...p, favor: p.favor - cost } : p)) } }
  }
  const soured = (e: TradeEncounter): TradeEncounter => (friend ? { ...e, friend } : e)
  if (v < TRADE.haggle.badPriceChance) {
    const m = buy ? TRADE.haggle.badBuy : TRADE.haggle.badSell
    const pct = Math.round(Math.abs(m - 1) * 100)
    return { game: g, encounter: soured(setMod(m)), effect: 'worse', reaction: 'worse', summary: buy ? `${what}涨 ${pct}%` : `卖出价被压 ${pct}%` }
  }
  const encounter: TradeEncounter = buy
    ? { ...enc, ...tried, refusedBuy: [...enc.refusedBuy, id] }
    : { ...enc, ...tried, refusedSell: [...enc.refusedSell, id] }
  return { game: g, encounter: soured(encounter), effect: 'refused', reaction: 'refuse', summary: buy ? '这件不卖了' : '这件不收了' }
}

/** 一次讨价的抉择（AI 写，或离线脚本）：和战斗抉择同构，多一组反应台词 */
export interface HaggleChoice {
  prompt: string
  clue: string
  options: { text: string; rating: number; reason: string }[]
  reactions: HaggleReactions
}

/** 离线讨价抉择：按行商的性格取脚本 */
export function offlineHaggleChoice(enc: TradeEncounter, side: TradeSide, itemName: string): HaggleChoice {
  if (enc.who === 'friend') return friendHaggleChoice(enc, side, itemName)
  const s =HAGGLE_SCRIPTS[enc.personality % HAGGLE_SCRIPTS.length]!
  const fill = (t: string) =>
    enc.who === 'market' ? fillShopText(enc, t, itemName) : fillTradeText(t, { band: encounterBand(enc), nick: enc.text.nick, female: enc.female, item: itemName })
  const buy = side === 'buy'
  const reactions = buy ? s.buyReactions : s.sellReactions
  return {
    prompt: fill(buy ? s.buyScene : s.sellScene),
    clue: fill(s.clue),
    options: (buy ? s.buy : s.sell).map((o) => ({ text: fill(o.text), rating: o.rating, reason: '' })),
    reactions: {
      top: fill(reactions.top),
      mid: fill(reactions.mid),
      low: fill(reactions.low),
      worse: fill(reactions.worse),
      refuse: fill(reactions.refuse),
    },
  }
}

// ---- 抢夺与黑吃黑 ----

/** 战斗里的已知对手：名字、身份、外貌、手段，和相对主角的小境界偏移 */
export interface TradeOpponent {
  name: string
  title: string
  appearance: string
  abilities: string[]
  offset: number
  /** 遭遇的小场景与意象（AI 写成才有） */
  scene?: string
  mood?: string
}

/** 把行商变成战斗对手；黑吃黑（exposed）时身份写成劫匪 */
export function encounterOpponent(enc: TradeEncounter, exposed = false): TradeOpponent {
  const band = encounterBand(enc)
  return {
    name: enc.text.nick,
    title: exposed ? '假扮行商的劫匪' : '行商',
    appearance: enc.text.look || band.tone,
    abilities: enc.text.abilities.length > 0 ? enc.text.abilities : band.abilities,
    offset: STRENGTH_OFFSET[enc.strength],
    ...(enc.text.scene ? { scene: enc.text.scene } : {}),
    ...(enc.text.mood ? { mood: enc.text.mood } : {}),
  }
}

/** 主角这一境界的通行货币 */
const playerCurrency = (game: GameState) => currencyOf(game.realm.realmId)

/**
 * 抢夺得胜：得到货单上全部的货（带着估值放进行囊），外加行商身家 = 遭遇时主角境界平均身家 × 档位倍数 × U(0.2, 0.4)，
 * 按主角境界的通行货币收进钱包。随机数写回。斩杀还是放走由界面再选（放走的行商记进人脉成仇人，见 friend.ts 的 merchantFoe）。
 */
export function settleRobWin(game: GameState, enc: TradeEncounter): { game: GameState; encounter: TradeEncounter; events: GameEvent[]; gain: bigint; items: Item[] } {
  const [v, rng] = nextRandom(game.rng)
  const [lo, hi] = TRADE.robWealth
  const gain = wealthLiang(enc.realmId, wealthFactorOf(enc.wealthTier) * (lo + (hi - lo) * v))
  let g: GameState = { ...game, rng }
  const items: Item[] = []
  for (const good of visibleGoods(enc)) {
    const granted = grantItem(g, good.item, good.data)
    g = granted.game
    items.push(granted.item)
  }
  g = { ...g, wallet: receive(g.wallet, gain, playerCurrency(g)) }
  const names = items.map((i) => i.name).join('、')
  return {
    game: g,
    encounter: { ...enc, goods: [] },
    events: [{ kind: 'system', text: `结算：得到货物 ${items.length} 件${names ? `（${names}）` : ''}，外加钱财 ${formatPrice(gain, playerCurrency(g))}` }],
    gain,
    items,
  }
}

/** 黑吃黑得胜：夺得劫匪身家 = 遭遇时主角境界平均身家 × 档位倍数 × 1 */
export function settleBanditWin(game: GameState, enc: TradeEncounter): { game: GameState; events: GameEvent[]; gain: bigint } {
  const gain = wealthLiang(enc.realmId, wealthFactorOf(enc.wealthTier) * TRADE.banditWealth)
  const currency = playerCurrency(game)
  return {
    game: { ...game, wallet: receive(game.wallet, gain, currency) },
    events: [{ kind: 'system', text: `结算：夺得劫匪身家 ${formatPrice(gain, currency)}` }],
    gain,
  }
}

/** 抢夺 / 黑吃黑落败：扣下身上每种货币各 30%（向下取整）；战斗本身的落败（扣修为、养伤）由战斗结算 */
export function settleTradeLoss(game: GameState): { game: GameState; events: GameEvent[]; lost: bigint } {
  const wallet = takeShare(game.wallet, TRADE.loseShare)
  const lost = walletTotal(game.wallet) - walletTotal(wallet)
  return {
    game: { ...game, wallet },
    events: [
      {
        kind: 'system',
        text: `结算：身上的钱财被扣下三成${lost > 0n ? `（约 ${formatPrice(lost, playerCurrency(game))}）` : '，好在本就所剩无几'}`,
      },
    ],
    lost,
  }
}

// ---- AI 生成：提示词变量与输出校验 ----

const HAS_DIGIT = /[0-9０-９%％]/
/** 不含数字（台词不写金额、规则，金额由代码另起一行显示） */
const textField = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !HAS_DIGIT.test(s), { message: '不能含数字或百分号' })
    .refine((s) => !/[{}]/.test(s), { message: '不要写占位符，直接写成文字' })

// 结局字段的名字自带视角（youWin / youLose / youEscape：主角赢 / 输 / 逃），描述里再写一遍，避免模型把胜负写反；
// applyEncounterText 再映射回引擎内部的 win / lose / escape、banditWin / banditLose / banditEscape
const robLinesSchema = z.object({
  before: textField(140).describe('动手前：你逼近对方，对方变脸抄起家伙'),
  youWin: textField(140).describe('结局是你（主角）赢：你击败对方，对方的货物尽数落入你手'),
  beg: textField(140).describe('你赢之后：对方被你打倒，向你求饶、等你处置'),
  kill: textField(140).describe('你决定斩杀对方：你下杀手之后'),
  spare: textField(140).describe('你决定放走对方：对方保住性命、怀恨离去'),
  youLose: textField(140).describe('结局是你（主角）输：对方赢了，你被对方打倒，对方从你身上搜走一部分钱财扬长而去；不能写对方被你打倒'),
  youEscape: textField(140).describe('结局是你（主角）逃走：你抽身逃离，什么也没抢到'),
  blocked: textField(140).describe('你转身想跑，被对方拦住去路，只得迎战'),
})
const banditLinesSchema = z.object({
  strike: textField(140).describe('你掏钱的那一刻，对方露出劫匪面目动手'),
  exposed: textField(140).describe('你制服对方后翻开货箱发现凶器，确认是劫匪'),
  youWin: textField(140).describe('结局是你（主角）赢：你击败劫匪，从其身上搜出钱财'),
  youLose: textField(140).describe('结局是你（主角）输：劫匪赢了，你被劫匪打倒，劫匪搜走你一部分钱财后离去；不能写劫匪被你打倒'),
  youEscape: textField(140).describe('结局是你（主角）逃走：你拼命脱身，钱财保住，买卖作罢'),
})

/** 胜负写反的粗查：输的结局里出现「被你」、赢的结局（和求饶）里出现「你被」，都判为写反 */
export function perspectiveIssues(v: {
  rob?: { youWin?: string; youLose?: string; beg?: string }
  bandit?: { youWin?: string; youLose?: string }
}): { path: string[]; message: string }[] {
  const out: { path: string[]; message: string }[] = []
  const lose = '是你输（对方赢），不能写对方被你打倒'
  const win = '是你赢，不能写你被对方打倒'
  if (v.rob?.youLose?.includes('被你')) out.push({ path: ['rob', 'youLose'], message: 'rob.youLose ' + lose })
  if (v.bandit?.youLose?.includes('被你')) out.push({ path: ['bandit', 'youLose'], message: 'bandit.youLose ' + lose })
  if (v.rob?.youWin?.includes('你被')) out.push({ path: ['rob', 'youWin'], message: 'rob.youWin ' + win })
  if (v.bandit?.youWin?.includes('你被')) out.push({ path: ['bandit', 'youWin'], message: 'bandit.youWin ' + win })
  if (v.rob?.beg?.includes('你被')) out.push({ path: ['rob', 'beg'], message: 'rob.beg 是你赢之后对方求饶，不能写你被对方打倒' })
  return out
}
const goodsTextSchema = z.object({ name: textField(16), kind: z.string().trim().min(2).max(4), description: textField(60) })

/** AI 写的遭遇文字（提示词 encounter.md 的 output）：哪些段必填由 encounterTextSchemaFor 按来人决定 */
export const encounterTextSchema = z.object({
  /** 遭遇的具体小场景，如「渡口栈桥下」（写进环境缓存） */
  scene: textField(16),
  /** 景物意象，如「夕照」（写进环境缓存） */
  mood: textField(10),
  nick: textField(24),
  look: textField(60),
  open: textField(100),
  abilities: z.array(textField(30)).max(3).optional(),
  goods: z.array(goodsTextSchema),
  rob: robLinesSchema.optional(),
  bandit: banditLinesSchema.optional(),
})
export type EncounterTextOutput = z.infer<typeof encounterTextSchema>

/** 指代对方的代词必须和性别一致：女的不能出现「他」（「其他」除外），男的不能出现「她」 */
export function pronounMismatch(text: string, female: boolean): boolean {
  return female ? /他/.test(text.replace(/其他|他人|他乡|他日|他处/g, '')) : /她/.test(text)
}

/**
 * 按这场遭遇的来人和货物件数约束 AI 输出：货物件数一致、名字不重复；行商要写抢夺台词，劫匪还要写黑吃黑台词；代词与性别一致。
 * avoid 是去重缓存里的人物名和物品名：称呼、货物名和其中某一条完全相同时校验不通过。
 */
export function encounterTextSchemaFor(enc: TradeEncounter, avoid: RecentAvoid = {}) {
  const n = enc.goods.length
  return encounterTextSchema.superRefine((v, ctx) => {
    if (v.goods.length !== n) ctx.addIssue({ code: 'custom', message: `goods 必须正好 ${n} 件`, path: ['goods'] })
    const names = v.goods.map((g) => g.name)
    if (new Set(names).size !== names.length) ctx.addIssue({ code: 'custom', message: '货物名称不能重复', path: ['goods'] })
    if (isRecentName(v.nick, avoid.characters)) ctx.addIssue({ code: 'custom', message: recentClashMessage('characters', v.nick), path: ['nick'] })
    v.goods.forEach((g, i) => {
      if (isRecentName(g.name, avoid.items)) ctx.addIssue({ code: 'custom', message: recentClashMessage('items', g.name), path: ['goods', i, 'name'] })
    })
    if (enc.who !== 'mystic') {
      if (!v.rob) ctx.addIssue({ code: 'custom', message: '必须写 rob（抢夺各结局的台词）', path: ['rob'] })
      if (!v.abilities || v.abilities.length === 0) ctx.addIssue({ code: 'custom', message: '必须写 abilities（对方动手时的手段）', path: ['abilities'] })
    }
    if (enc.who === 'bandit' && !v.bandit) ctx.addIssue({ code: 'custom', message: '必须写 bandit（露出劫匪面目后的台词）', path: ['bandit'] })
    for (const issue of perspectiveIssues(v)) ctx.addIssue({ code: 'custom', ...issue })
    const lines: [string, string][] = [
      ['look', v.look],
      ['open', v.open],
      ...Object.entries(v.rob ?? {}).map(([k, t]): [string, string] => [`rob.${k}`, t]),
      ...Object.entries(v.bandit ?? {}).map(([k, t]): [string, string] => [`bandit.${k}`, t]),
    ]
    for (const [path, t] of lines) {
      if (pronounMismatch(t, enc.female)) {
        ctx.addIssue({ code: 'custom', message: `对方是${enc.female ? '女' : '男'}性，指代对方只能用「${pronounOf(enc.female)}」`, path: path.split('.') })
      }
    }
  })
}

/** 用 AI 写成的文字替换离线文字（数值不变），来源记为 AI */
export function applyEncounterText(enc: TradeEncounter, v: EncounterTextOutput): TradeEncounter {
  const lines: EncounterLines = { ...enc.text.lines }
  if (v.rob) {
    lines.before = v.rob.before
    lines.win = v.rob.youWin
    lines.beg = v.rob.beg
    lines.kill = v.rob.kill
    lines.spare = v.rob.spare
    lines.lose = v.rob.youLose
    lines.escape = v.rob.youEscape
    lines.blocked = v.rob.blocked
  }
  if (v.bandit) {
    lines.strike = v.bandit.strike
    lines.exposed = v.bandit.exposed
    lines.banditWin = v.bandit.youWin
    lines.banditLose = v.bandit.youLose
    lines.banditEscape = v.bandit.youEscape
  }
  return {
    ...enc,
    goods: enc.goods.map((g, i) => {
      const t = v.goods[i]
      return t ? { ...g, data: { name: t.name, kind: t.kind, description: t.description } } : g
    }),
    text: { nick: v.nick, look: v.look, open: v.open, abilities: v.abilities?.length ? v.abilities : enc.text.abilities, lines, scene: v.scene, mood: v.mood },
    source: 'ai',
  }
}

/** 把这场遭遇里出现的环境（AI 写成才有）、来人称呼、货物名写进去重缓存（离线词池的名字也记） */
export function rememberEncounter(game: GameState, enc: TradeEncounter): GameState {
  return rememberRecent(game, {
    scenes: enc.text.scene ? [sceneEntry(enc.text.scene, enc.text.mood)] : [],
    characters: [enc.text.nick],
    items: enc.goods.map((g) => g.data.name),
  })
}

/** 来人出自哪里：普通行商和假扮的劫匪按主角境界，神秘商人按货物的境界（见 map/origin.ts） */
export function merchantRealmOf(enc: TradeEncounter): string {
  return enc.who === 'mystic' ? enc.goods[0]?.item.grade ?? nextMajorRealmId(enc.realmId) : enc.realmId
}

/** 一件货给提示词的说明：品级、类别、效果、按品级关联的出处 */
export function goodsLine(game: GameState, g: TradeGood, i: number): string {
  const p = g.item
  const samples = offlineNamePool(p).slice(0, 3).join('、')
  let effect: string
  let category: string
  if (p.effect === 'technique' && p.techniqueEffect) {
    category = `功法（${TECHNIQUE_TYPE_LABELS[techniqueTypeOf(p.techniqueEffect)]}）`
    effect = TECHNIQUE_EFFECT_LABELS[p.techniqueEffect] ?? EFFECT_LABELS[p.techniqueEffect]
  } else {
    category = CATEGORY_LABELS[p.category]
    effect = EFFECT_LABELS[p.effect]
  }
  return `货位${i + 1}：品级 ${gradeLabel(p.grade, p.category === 'consumable' ? undefined : p.stage)}，类别 ${category}，效果 ${effect}，出自${originPromptText(game, p.grade)}（名称风格示例，不要照抄：${samples}）`
}

/** 主角当前可见的最低一级地图层级（地图档位）的名字和尺度 */
export function mapLayerOf(realmId: string): { name: string; span: string } {
  const order = getRealm(realmId)?.order ?? 1
  const s = MAP_SCALES[Math.min(mapTierOf(order), MAP_SCALES.length - 1)]!
  return { name: s.name, span: s.span }
}

/** 本场的情形说明（拼进提示词） */
function sceneText(enc: TradeEncounter): string {
  if (enc.who === 'mystic') return '主角在路上遇见一位神秘商人。对方行迹隐秘、只卖不收、不讲价；货物品级比主角高一个大境界。不写 rob、bandit、abilities。'
  const base = `主角在路上遇见一位行商。从外表看，对方${STRENGTH_GUESS_TEXT[enc.guess]}（称呼、外貌、开场白按这个印象写，不要点破真实强弱）。真实强弱：${STRENGTH_REAL_LABELS[enc.strength]}（只影响 rob 各段台词的气势）。`
  if (enc.who === 'bandit') return `${base}其实这位「行商」是劫匪假扮的：nick、look、open 和货物都要像寻常行商，不要露馅；bandit 段写他露出真面目之后的台词。`
  return `${base}不写 bandit。`
}

/** 遭遇文字提示词（encounter.md）的变量 */
export function encounterPromptVars(game: GameState, enc: TradeEncounter): Record<string, string> {
  const realm = getRealm(enc.realmId)
  const band = encounterBand(enc)
  const layer = mapLayerOf(enc.realmId)
  return {
    playerRealm: formatRealm(game.realm),
    realmDescription: realm?.description ?? '',
    mapLayer: layer.name,
    mapSpan: layer.span,
    bandName: band.name,
    bandTone: band.tone,
    currency: CURRENCY_NAMES[currencyOf(enc.realmId)]!,
    guest: band.words.guest,
    samples: (enc.female ? band.nicksF : band.nicks).slice(0, 2).join('、'),
    who: WHO_LABELS[enc.who],
    scene: sceneText(enc),
    gender: enc.female ? '女' : '男',
    pronoun: pronounOf(enc.female),
    goodsCount: String(enc.goods.length),
    here: placePromptText(game),
    merchantOrigin: originPromptText(game, merchantRealmOf(enc)),
    recent: recentPromptText(game.recent, ['scenes', 'characters', 'items']),
    goods: enc.goods.map((g, i) => goodsLine(game, g, i)).join('\n'),
  }
}

/** AI 写的讨价抉择（提示词 haggle.md 的 output）：和战斗抉择同构（prompt / clue / options），多一组 reactions */
export const haggleChoiceSchema = z
  .object({
    prompt: textField(80),
    clue: textField(100),
    options: z.array(z.object({ text: textField(40), rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]), reason: z.string().trim().min(1) })).min(3).max(4),
    reactions: z.object({ top: textField(100), mid: textField(100), low: textField(100), worse: textField(100), refuse: textField(100) }),
  })
  .refine((c) => c.options.some((o) => o.rating >= 3), { message: '至少要有一个评级 3 或 4 的选项', path: ['options'] })
  .refine((c) => c.options.some((o) => o.rating <= 2), { message: '至少要有一个评级 1 或 2 的选项', path: ['options'] })

/** 按行商的性别再约束一次代词 */
export function haggleChoiceSchemaFor(enc: TradeEncounter) {
  return haggleChoiceSchema.superRefine((c, ctx) => {
    const texts = [c.prompt, c.clue, ...c.options.map((o) => o.text), ...Object.values(c.reactions)]
    if (texts.some((t) => pronounMismatch(t, enc.female))) {
      ctx.addIssue({ code: 'custom', message: `对方是${enc.female ? '女' : '男'}性，指代对方只能用「${pronounOf(enc.female)}」`, path: ['options'] })
    }
  })
}

/** 讨价提示词（haggle.md）的变量 */
export function hagglePromptVars(game: GameState, enc: TradeEncounter, side: TradeSide, item: { name: string; pending: PendingItem }): Record<string, string> {
  const band = encounterBand(enc)
  const meta = goodsMeta(item.pending)
  // 市集铺子：场景在铺子里，卖家是坐店的掌柜
  const shop = enc.who === 'market' ? enc.shop : undefined
  const keeper = shop ? marketKeeperOf(enc) : ''
  const who = `${enc.text.nick}${enc.text.look ? `。${enc.text.look.replace(/[。.]+$/, '')}` : ''}`
  return {
    playerRealm: formatRealm(game.realm),
    bandTone: band.tone,
    // 熟人之间不用招呼买主的称呼，也不叫掌柜
    guestRule: enc.friend ? '两人是旧识，对方称呼主角用「你」或熟人之间的叫法，不用「客官」「贵客」这类招呼买主的称呼' : `对方称呼主角时用「${band.words.guest}」或同档次的敬称`,
    addressRule: enc.friend
      ? '主角称呼对方用名字或熟人之间的叫法，绝不用掌柜、老板、客官；也不要写柜台、铺面'
      : shop
        ? `两人在铺子里隔着${marketCounterOf(enc)}说话，主角称呼对方时可以叫${keeper}，或与格调相称的称呼，绝不用「${band.words.guest}」——那是对方称呼主角用的`
        : `主角称呼对方时用掌柜、老丈、大娘、道友、前辈这类与格调相称的称呼，绝不用「${band.words.guest}」——那是对方称呼主角用的`,
    merchant: shop ? `${shop.place}里${shop.kind}「${shop.name}」的${keeper}，${who}` : who,
    merchantOpen: enc.text.open,
    gender: enc.female ? '女' : '男',
    pronoun: pronounOf(enc.female),
    side: shop
      ? side === 'sell'
        ? `主角在铺子里，想把这件东西卖给这间铺子，想让${keeper}多给些`
        : `主角在铺子里，想买下这件货，想让${keeper}降价`
      : side === 'sell'
        ? '主角想把这件东西卖给对方，想让对方多给些'
        : enc.friend?.payMode === 'itemOnly'
          ? '主角想拿自己的东西换对方这件，对方不收钱，主角想让对方少要些'
          : '主角想从对方手里买下这件东西，想让对方降价',
    item: `${item.name}（品级 ${meta.grade}，类别 ${meta.category}，效果 ${meta.effect}）`,
  }
}

/** 物品的骨架（给讨价提示词）：行囊里的物品也能用 */
export function pendingOf(item: Item): PendingItem {
  return {
    grade: item.grade,
    category: item.category,
    effect: item.effect ?? (item.category === 'consumable' ? 'exp' : 'attrPower'),
    ...(item.techniqueEffect !== undefined ? { techniqueEffect: item.techniqueEffect } : {}),
    ...(item.category !== 'consumable' ? { stage: item.stage ?? 0 } : {}),
  }
}

/** 一件货 / 物品的说明行：品级·类别·效果，如「炼体境·消耗品·服用后增加修为」 */
export function itemMetaText(p: PendingItem): string {
  const m = goodsMeta(p)
  return `${m.grade}·${m.category}·${m.effect}`
}

export const tradeModule = defineModule<undefined>({
  id: 'trade',
  name: '交易',
  description: '游历中路遇行商：买卖、讨价、抢夺；熟人买卖与置换；地图市集、拍卖会与截杀、败敌赎命；货币与钱包、物品估值',
  deps: ['realm', 'combat', 'map'],
  prompts: {
    encounter: 'encounter.md',
    haggle: 'haggle.md',
    friend: 'friend.md',
    market: 'market.md',
    auction: 'auction.md',
    ransom: 'ransom.md',
  },
})
