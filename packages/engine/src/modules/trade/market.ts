// 地图市集：位置由种子算出，一处一间铺子，同一年里货不变。规则见 docs/trade.md 第 1 节。
// 本文件和 index.ts 互相引用：index.ts 的值只能在函数里用，不能在顶层用。
import { z } from 'zod'
import type { GameState, ItemData } from '../../game'
import { isRecentName, recentClashMessage, recentPromptText, type RecentAvoid } from '../../game/recent'
import { hashSeed, nextRandom } from '../../random'
import { currentLocation, geoMapOf, isPlaceholderName, originPromptText, placePromptText, type MapState } from '../map'
import { formatRealm, getRealm } from '../realm'
import { HAGGLE_SCRIPTS, TRADE_BANDS, type EncounterLines } from './bands'
import { TRADE } from './data'
import {
  encounterBand,
  fillTradeText,
  goodsLine,
  mapLayerOf,
  nextRealmId,
  offlineGoodsData,
  pronounMismatch,
  rollGoodsItem,
  type TradeEncounter,
  type TradeGood,
} from './index'
import { MARKET_WORDS, type MarketWords } from './market-words'
import type { MarketVisit } from './market-state'

export type { MarketVisit } from './market-state'

export const MARKET = {
  /** 每个最低一级区域除必有的一处外，还有第二处市集的概率 */
  secondCellChance: 0.5,
  /** 铺子的货物件数（含两端） */
  goodsCount: [3, 6] as const,
  /** 逛市集时遇上拍卖开拍的概率（每处市集每年至多一场） */
  auctionChance: 0.1,
  /** 能否讨价的概率：沿用行商 */
  haggleChance: TRADE.haggleChance,
  /** 【草稿】每件货高一境的概率：沿用行商，其余同境界 */
  higherGradeChance: TRADE.higherGradeChance,
  /** 市集名最长字数：地点名 + 规模名超过就只用规模名 */
  placeMaxLength: 10,
}

const pronounOf = (female: boolean) => (female ? '她' : '他')
const NAME_PREFIXES = ['上品', '精制', '特制', '秘制', '古法']

function pickIndex(n: number, rng: number): [number, number] {
  const [v, next] = nextRandom(rng)
  return [Math.min(n - 1, Math.floor(v * n)), next]
}

// ---- 位置 ----

const NO_CELLS: ReadonlySet<string> = new Set()
const cellCache = new WeakMap<MapState, { seed: string; ids: ReadonlySet<string> }>()

/** 地图上全部市集所在地点的 id：每个最低一级区域 1–2 个，由种子 + 区域算出；没有地图返回空集 */
export function marketCellIds(game: Pick<GameState, 'seed' | 'map'>): ReadonlySet<string> {
  const map = game.map
  if (!map) return NO_CELLS
  const hit = cellCache.get(map)
  if (hit && hit.seed === game.seed) return hit.ids
  // geoMapOf 只用到 seed 和 map
  const geo = geoMapOf(game as GameState)
  if (!geo) return NO_CELLS
  const ids = new Set<string>()
  for (const region of geo.leafRegions) {
    const n = region.cells.length
    if (n === 0) continue
    const [first, r1] = pickIndex(n, hashSeed(`${game.seed}|market|${region.id}`))
    ids.add(region.cells[first]!.id)
    const [v, r2] = nextRandom(r1)
    if (v < MARKET.secondCellChance && n > 1) {
      const [i] = pickIndex(n - 1, r2)
      ids.add(region.cells[i >= first ? i + 1 : i]!.id)
    }
  }
  cellCache.set(map, { seed: game.seed, ids })
  return ids
}

/** 主角所在的地点是不是市集 */
export function isMarketHere(game: GameState): boolean {
  const here = currentLocation(game)
  return here !== null && marketCellIds(game).has(here.cell.id)
}

// ---- 进市集 ----

/** 这场铺子的离线词 */
function marketWords(enc: TradeEncounter): MarketWords {
  return MARKET_WORDS[TRADE_BANDS.indexOf(encounterBand(enc))] ?? MARKET_WORDS[0]!
}

/** 掌柜叫法 */
export const marketKeeperOf = (enc: TradeEncounter): string => marketWords(enc).keeper
/** 柜台叫法 */
export const marketCounterOf = (enc: TradeEncounter): string => marketWords(enc).counter

/** 填铺子场次里卖家台词的占位符：卖家称呼换成掌柜叫法，货箱换成柜台，{need} 用铺子缺的东西 */
export function fillShopText(enc: TradeEncounter, text: string, item?: string): string {
  const words = marketWords(enc)
  const s = text.replace(/合上\{box\}/g, '一拍{box}').replace(/\{he\}/g, words.keeper)
  return fillTradeText(s, {
    band: { ...encounterBand(enc), box: words.counter },
    nick: enc.text.nick,
    female: enc.female,
    ...(item !== undefined ? { item } : {}),
    ...(enc.shop?.need ? { need: enc.shop.need } : {}),
  })
}

export interface EnterMarketOptions {
  /** 开发模式：不在市集也能逛（按当前地点开一处） */
  anywhere?: boolean
  /** 开发模式：必有拍卖会（今年拍过了也重开） */
  auction?: boolean
  /** 开发模式：强制能否讨价；null / 不传为正常掷 */
  haggle?: boolean | null
}

/** 坐店掌柜会用的讨价性格（HAGGLE_SCRIPTS 的下标）：「急着赶路」是行商的说法，去掉 */
const shopPersonalities = (): number[] => HAGGLE_SCRIPTS.flatMap((s, i) => (s.name === '急着赶路' ? [] : [i]))

/** 按种子 + 地点 + 年份 + 境界开一场新的（不动 game.rng） */
function newVisit(game: GameState, cell: { id: string; name: string }): MarketVisit {
  const realmId = game.realm.realmId
  const year = game.time.year
  let r = hashSeed(`${game.seed}|market|${cell.id}|${year}|${realmId}`)

  const [lo, hi] = MARKET.goodsCount
  let count: number
  ;[count, r] = pickIndex(hi - lo + 1, r)
  const goods: TradeGood[] = []
  const used = new Set<string>()
  for (let i = 0; i < lo + count; i++) {
    const [v, r1] = nextRandom(r)
    const grade = v < MARKET.higherGradeChance ? nextRealmId(realmId) : realmId
    const [item, r2] = rollGoodsItem(r1, grade, game.realm)
    let data: ItemData
    ;[data, r] = offlineGoodsData(item, used, r2)
    // 货多时同一效果的离线名字可能用尽，加个前缀区分
    const name = data.name
    const taken = new Set(goods.map((x) => x.data.name))
    if (taken.has(name)) data = { ...data, name: NAME_PREFIXES.map((p) => p + name).find((s) => !taken.has(s)) ?? name }
    goods.push({ id: `good-${goods.length + 1}`, item, data })
  }

  const [g, r1] = nextRandom(r)
  const female = g < TRADE.femaleChance
  const personalities = shopPersonalities()
  const [p, r2] = pickIndex(personalities.length, r1)
  const [h, r3] = nextRandom(r2)
  const [a, r4] = nextRandom(r3)

  const enc: TradeEncounter = {
    who: 'market',
    realmId,
    female,
    wealthTier: 'common',
    strength: 'even',
    guess: 'even',
    haggle: h < MARKET.haggleChance,
    personality: personalities[p]!,
    priceFactor: 1,
    goods,
    buyMods: {},
    sellMods: {},
    buyTried: [],
    sellTried: [],
    refusedBuy: [],
    refusedSell: [],
    text: { nick: '', look: '', open: '', abilities: [], lines: {} as EncounterLines },
    source: 'offline',
  }

  const words = marketWords(enc)
  const [shopIndex, r5] = pickIndex(words.shops.length, r4)
  const nicks = female ? words.nicksF : words.nicks
  const [nickIndex, r6] = pickIndex(nicks.length, r5)
  const [openIndex] = pickIndex(words.opens.length, r6)
  const shop = words.shops[shopIndex]!
  const nick = nicks[nickIndex]!
  const band = encounterBand(enc)
  // 地名本来就以「集」结尾时不叠字：白石集 + 集市 → 白石集市
  const base = cell.name.endsWith(words.size[0]!) ? cell.name.slice(0, -1) : cell.name
  const placed = isPlaceholderName(cell.name) ? words.size : `${base}${words.size}`
  enc.shop = {
    place: placed.length > MARKET.placeMaxLength ? words.size : placed,
    name: shop.name,
    kind: shop.kind,
    desc: shop.desc,
    need: shop.need,
  }
  enc.text = {
    nick,
    look: '',
    open: words.opens[openIndex]!,
    abilities: [...band.abilities],
    lines: Object.fromEntries(Object.entries(band.lines).map(([k, v]) => [k, fillTradeText(v, { band, nick, female })])) as unknown as EncounterLines,
  }

  // 同一年里突破了大境界会换一场新货，但今年在这里拍过了就不再开拍（去别处再回来至少隔一年，不用管）
  const prev = game.market
  const held = prev !== undefined && prev.cellId === cell.id && prev.year === year && prev.auction === 'done'
  const auction = held ? 'done' : a < MARKET.auctionChance ? 'open' : 'none'
  return { cellId: cell.id, year, realmId, encounter: enc, auction, stock: goods.length }
}

/**
 * 进市集：地点、年份、境界都没变就沿用 game.market，否则开一场新的（货物、能否讨价、有没有拍卖全由种子 + 地点 + 年份 + 境界派生，不动 game.rng），
 * 先填离线文字，写进 game.market。不在市集（且没有 anywhere）时抛错。
 */
export function enterMarket(game: GameState, options: EnterMarketOptions = {}): { game: GameState; visit: MarketVisit } {
  const here = currentLocation(game)
  if (!here || (!options.anywhere && !marketCellIds(game).has(here.cell.id))) throw new Error('这里没有市集')
  const prev = game.market
  const same = prev && prev.cellId === here.cell.id && prev.year === game.time.year && prev.realmId === game.realm.realmId
  let visit = same ? prev : newVisit(game, here.cell)
  if (options.auction) visit = { ...visit, auction: 'open' }
  if (options.haggle !== undefined && options.haggle !== null) visit = { ...visit, encounter: { ...visit.encounter, haggle: options.haggle } }
  return { game: visit === prev ? game : { ...game, market: visit }, visit }
}

/** 还要不要调 AI 写文字：文字是离线的，而且还没买过、讨过价 */
export function marketNeedsText(visit: MarketVisit): boolean {
  const e = visit.encounter
  const bought = visit.stock !== undefined && e.goods.length < visit.stock
  return e.source === 'offline' && !bought && e.buyTried.length === 0 && e.sellTried.length === 0
}

/** 把铺子的最新状态（买走的、讨过价的、AI 文字）写回 game.market；没有 market 时原样返回 */
export function saveMarketEncounter(game: GameState, enc: TradeEncounter): GameState {
  if (!game.market || enc.who !== 'market') return game
  return { ...game, market: { ...game.market, encounter: enc } }
}

// ---- AI 文字（提示词 market.md） ----

const HAS_DIGIT = /[0-9０-９%％]/
const textField = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !HAS_DIGIT.test(s), { message: '不能含数字或百分号' })
    .refine((s) => !/[{}]/.test(s), { message: '不要写占位符，直接写成文字' })

/** AI 写的市集文字（提示词 market.md 的 output） */
export const marketTextSchema = z.object({
  /** 铺子所在的具体小场景（写进环境缓存） */
  scene: textField(16),
  /** 景物意象（写进环境缓存） */
  mood: textField(10),
  /** 市集名 */
  place: textField(10),
  shop: z.object({ name: textField(12), kind: textField(10, 2), desc: textField(80) }),
  /** 掌柜的短称呼 */
  nick: textField(24),
  /** 掌柜的外貌或气派 */
  look: textField(60),
  /** 掌柜的开场白 */
  open: textField(100),
  goods: z.array(z.object({ name: textField(16), kind: textField(4, 2), description: textField(60) })),
})
export type MarketTextOutput = z.infer<typeof marketTextSchema>

/** 按这间铺子约束 AI 输出：货物件数一致、名字不重复也不撞去重缓存、代词与掌柜性别一致 */
export function marketTextSchemaFor(enc: TradeEncounter, avoid: RecentAvoid = {}): z.ZodType<MarketTextOutput> {
  const n = enc.goods.length
  return marketTextSchema.superRefine((v, ctx) => {
    if (v.goods.length !== n) ctx.addIssue({ code: 'custom', message: `goods 必须正好 ${n} 件`, path: ['goods'] })
    const names = v.goods.map((g) => g.name)
    if (new Set(names).size !== names.length) ctx.addIssue({ code: 'custom', message: '货物名称不能重复', path: ['goods'] })
    if (isRecentName(v.nick, avoid.characters)) ctx.addIssue({ code: 'custom', message: recentClashMessage('characters', v.nick), path: ['nick'] })
    v.goods.forEach((g, i) => {
      if (isRecentName(g.name, avoid.items)) ctx.addIssue({ code: 'custom', message: recentClashMessage('items', g.name), path: ['goods', i, 'name'] })
    })
    const lines: [string[], string][] = [
      [['shop', 'desc'], v.shop.desc],
      [['look'], v.look],
      [['open'], v.open],
    ]
    for (const [path, t] of lines) {
      if (pronounMismatch(t, enc.female)) {
        ctx.addIssue({ code: 'custom', message: `掌柜是${enc.female ? '女' : '男'}性，指代掌柜只能用「${pronounOf(enc.female)}」`, path })
      }
    }
  })
}

/** 市集提示词（market.md）的变量 */
export function marketPromptVars(game: GameState, enc: TradeEncounter): Record<string, string> {
  const realm = getRealm(enc.realmId)
  const band = encounterBand(enc)
  const words = marketWords(enc)
  const layer = mapLayerOf(enc.realmId)
  return {
    playerRealm: formatRealm(game.realm),
    realmDescription: realm?.description ?? '',
    mapLayer: layer.name,
    mapSpan: layer.span,
    bandName: band.name,
    bandTone: band.tone,
    size: words.size,
    keeper: words.keeper,
    counter: words.counter,
    guest: band.words.guest,
    here: placePromptText(game),
    origin: originPromptText(game, enc.realmId),
    shopSamples: words.shops
      .slice(0, 3)
      .map((s) => `${s.name}（${s.kind}）`)
      .join('、'),
    nickSamples: (enc.female ? words.nicksF : words.nicks).slice(0, 2).join('、'),
    gender: enc.female ? '女' : '男',
    pronoun: pronounOf(enc.female),
    goodsCount: String(enc.goods.length),
    goods: enc.goods.map((g, i) => goodsLine(game, g, i)).join('\n'),
    recent: recentPromptText(game.recent, ['scenes', 'characters', 'items']),
  }
}

/** 用 AI 写成的文字替换离线文字（数值不变），来源记为 AI */
export function applyMarketText(enc: TradeEncounter, v: MarketTextOutput): TradeEncounter {
  return {
    ...enc,
    shop: {
      place: v.place,
      name: v.shop.name,
      kind: v.shop.kind,
      desc: v.shop.desc,
      ...(enc.shop?.need ? { need: enc.shop.need } : {}),
    },
    goods: enc.goods.map((g, i) => {
      const t = v.goods[i]
      return t ? { ...g, data: { name: t.name, kind: t.kind, description: t.description } } : g
    }),
    text: { ...enc.text, nick: v.nick, look: v.look, open: v.open, scene: v.scene, mood: v.mood },
    source: 'ai',
  }
}
