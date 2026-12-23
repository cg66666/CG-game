// 熟人买卖与置换（交际二期，规则见 docs/social.md「熟人买卖」），以及把被抢的行商变成人脉里的仇人。
// 买、卖、讨价复用 index.ts 的交易逻辑（按 enc.friend 分支）；这里放熟人遭遇的生成、置换、提示词和离线文案。
// 对 social 只引用类型和 favor.ts（social/texts.ts 引用本模块，运行时引用别的会成环；favor.ts 只依赖境界和数值）。
// 本文件和 index.ts 互相引用：index.ts 的值只能在函数里用，不能在顶层用。
import { z } from 'zod'
import { grantItem, type GameEvent, type GameState, type Item } from '../../game'
import { isRecentName, recentClashMessage, recentPromptText, type RecentAvoid } from '../../game/recent'
import { nextRandom } from '../../random'
import { enemyRealmFor } from '../combat'
import { originPromptText, placePromptText } from '../map'
import { formatRealm, getRealm } from '../realm'
import { effectiveFavor } from '../social/favor'
import type { FoeSeed, Person } from '../social/types'
import { ACQUAINTANCE_TRADE, judgeSwap, rollAcquaintancePayMode, type AcquaintancePayMode, type SwapVerdict } from './acquaintance'
import { HAGGLE_SCRIPTS, bandOf, type EncounterLines } from './bands'
import { STRENGTH_OFFSET, TRADE, type TradeSide } from './data'
import {
  encounterBand,
  fillTradeText,
  goodsLine,
  mapLayerOf,
  offlineGoodsData,
  pronounMismatch,
  rollGoodsItem,
  visibleGoods,
  type HaggleChoice,
  type TradeEncounter,
  type TradeGood,
} from './index'
import { itemValue, valueFromRoll } from './value'

const pronounOf = (female: boolean) => (female ? '她' : '他')

function pickIndex(n: number, rng: number): [number, number] {
  const [v, next] = nextRandom(rng)
  return [Math.min(n - 1, Math.floor(v * n)), next]
}

// ---- 离线文案 ----

/** 离线开场白：按结算方式；占位符同 bands.ts */
export const FRIEND_OPEN_LINES: Record<AcquaintancePayMode, readonly string[]> = {
  moneyOrItem: [
    '「难得碰上，手边正有几样东西。你要是看得上，给钱也成，拿东西来换也成。」',
    '{he}把几样东西摊在你面前：「自己人不说两家话，付钱或以物相抵都行，你手里有不用的，我也收。」',
  ],
  itemOnly: [
    '「这几样我不图钱。你要是中意，就拿身上的东西来换。」',
    '{he}把几样东西摊在你面前：「钱财于我无用，以物换物，各取所需。」',
  ],
}

/** 熟人讨价的离线脚本：钱货和置换都说得通，不提现款 */
const FRIEND_HAGGLE: Record<TradeSide, { scene: string; options: { text: string; rating: number }[] }> & {
  clue: string
  reactions: HaggleChoice['reactions']
} = {
  clue: '{nick}说话时不时看你一眼，显然还念着彼此的交情，只是也不愿让人觉得自己好糊弄。',
  buy: {
    scene: '你拿起{item}，{nick}笑着等你开口。',
    options: [
      { text: '说起当日相识的情形，再请{ta}看在交情上让一让', rating: 4 },
      { text: '坦言自己眼下手头不宽裕，请{ta}通融', rating: 3 },
      { text: '就事论事，说说这件东西的成色', rating: 2 },
      { text: '说{ta}对旧识也这般计较，未免生分', rating: 1 },
    ],
  },
  sell: {
    scene: '你把{item}递过去，{nick}接在手里细看。',
    options: [
      { text: '说清它的来历和好处，请{ta}凭交情给个实在价', rating: 4 },
      { text: '坦言这件留着无用，只盼它到个识货的人手里', rating: 3 },
      { text: '请{ta}看着给', rating: 2 },
      { text: '说{ta}若给低了，便是不把你当朋友', rating: 1 },
    ],
  },
  reactions: {
    top: '{nick}笑起来：「罢了，冲着这份交情，依你便是。」',
    mid: '「行吧，让你一些。」{he}点了点头。',
    low: '「交情归交情，这个数动不得。」',
    worse: '{nick}脸上的笑淡了下去：「原来在你眼里，我是这样的人。」',
    refuse: '{nick}沉默片刻，把东西收了回去：「这件不谈了。」',
  },
}

/** 熟人场次的离线讨价抉择 */
export function friendHaggleChoice(enc: TradeEncounter, side: TradeSide, itemName: string): HaggleChoice {
  const fill = (t: string) => fillTradeText(t, { band: encounterBand(enc), nick: enc.text.nick, female: enc.female, item: itemName })
  const { clue, reactions } = FRIEND_HAGGLE
  const s = FRIEND_HAGGLE[side]
  return {
    prompt: fill(s.scene),
    clue: fill(clue),
    options: s.options.map((o) => ({ text: fill(o.text), rating: o.rating, reason: '' })),
    reactions: {
      top: fill(reactions.top),
      mid: fill(reactions.mid),
      low: fill(reactions.low),
      worse: fill(reactions.worse),
      refuse: fill(reactions.refuse),
    },
  }
}

// ---- 遭遇 ----

/**
 * 和熟人开一场买卖：货 2–3 件（品级、小境界参照对方当前境界），掷结算方式和能否讨价；称呼、外貌、性别取这个人的。
 * 文字先用离线文案（AI 写成后用 applyFriendText 替换）。随机数写回返回的 game。
 */
export function createFriendEncounter(game: GameState, person: Person, overrides: { haggle?: boolean | null } = {}): { game: GameState; encounter: TradeEncounter } {
  const realmId = person.realm.realmId
  const [lo, hi] = ACQUAINTANCE_TRADE.goodsCount
  let [count, r] = pickIndex(hi - lo + 1, game.rng)
  const goods: TradeGood[] = []
  const used = new Set<string>()
  for (let i = 0; i < lo + count; i++) {
    const [item, r1] = rollGoodsItem(r, realmId, person.realm)
    const [data, r2] = offlineGoodsData(item, used, r1)
    r = r2
    goods.push({ id: `good-${goods.length + 1}`, item, data })
  }
  const [payMode, r3] = rollAcquaintancePayMode(r, realmId, game.realm.realmId)
  const [personality, r4] = pickIndex(HAGGLE_SCRIPTS.length, r3)
  const [h, r5] = nextRandom(r4)
  const [line, rng] = pickIndex(FRIEND_OPEN_LINES[payMode].length, r5)

  // 格调档按对方境界，所以 realmId 写对方的
  const band = bandOf((getRealm(realmId)?.order ?? 1) - 1)
  const fill = (s: string) => fillTradeText(s, { band, nick: person.name, female: person.female })
  const encounter: TradeEncounter = {
    who: 'friend',
    realmId,
    female: person.female,
    wealthTier: 'common',
    strength: 'even',
    guess: 'even',
    haggle: overrides.haggle ?? h < TRADE.haggleChance,
    personality,
    priceFactor: 1,
    goods,
    buyMods: {},
    sellMods: {},
    buyTried: [],
    sellTried: [],
    refusedBuy: [],
    refusedSell: [],
    friend: { personId: person.id, favor: effectiveFavor(game, person), payMode, swapTries: {} },
    text: {
      nick: person.name,
      look: person.look,
      open: fill(FRIEND_OPEN_LINES[payMode][line]!),
      abilities: person.abilities.length > 0 ? [...person.abilities] : [...band.abilities],
      lines: Object.fromEntries(Object.entries(band.lines).map(([k, v]) => [k, fill(v)])) as unknown as EncounterLines,
    },
    source: 'offline',
  }
  return { game: { ...game, rng }, encounter }
}

// ---- 置换 ----

/** 能不能拿这几件行囊物品换这件货 */
export function checkSwap(game: GameState, enc: TradeEncounter, goodId: string, itemIds: string[]): { ok: true } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason })
  if (!enc.friend) return no('对方只做钱货买卖')
  if (!visibleGoods(enc).some((g) => g.id === goodId)) return no('这件货已经不卖了')
  if ((enc.friend.swapTries[goodId] ?? 0) >= ACQUAINTANCE_TRADE.swap.maxTries) return no('这件对方不愿再谈了')
  if (itemIds.length === 0) return no('先从行囊里挑一件')
  if (itemIds.length > ACQUAINTANCE_TRADE.swap.maxOffer) return no(`一次最多拿 ${ACQUAINTANCE_TRADE.swap.maxOffer} 件去换`)
  if (new Set(itemIds).size !== itemIds.length) return no('同一件东西不能算两次')
  if (itemIds.some((id) => !game.inventory.some((i) => i.id === id))) return no('行囊里没有这件物品')
  if (itemIds.some((id) => enc.refusedSell.includes(id))) return no('其中有对方不收的东西')
  return { ok: true }
}

/** 对方看过之后的神态与结果：只写神态，不写估值和比值 */
function swapText(enc: TradeEncounter, verdict: SwapVerdict, exhausted: boolean): string {
  const nick = enc.text.nick
  const ta = pronounOf(enc.female)
  if (verdict.accepted) {
    return verdict.mood === 'eager' ? `${nick}只看了一眼便爽快点头：「成，换给你。」` : `${nick}把东西翻来覆去看了好一阵，沉吟许久，终究点了头。`
  }
  const text = verdict.mood === 'hesitant' ? `${nick}掂量了半晌，迟疑着摇了摇头：「还差那么点意思。」` : `${nick}只瞥了一眼便摇头：「这些可换不走它。」`
  return exhausted ? `${text}看样子，这件${ta}不愿再谈了。` : text
}

/**
 * 提议一次置换（先用 checkSwap 检查，不通过抛错）：对方要价 = 估值 × 好感系数 × 讨价修正。
 * 成交时拿出的物品移走、货放进行囊；没成交物品不动。不论成败都记一次提议次数。
 */
export function swapGood(
  game: GameState,
  enc: TradeEncounter,
  goodId: string,
  itemIds: string[],
): { game: GameState; encounter: TradeEncounter; verdict: SwapVerdict; events: GameEvent[] } {
  const check = checkSwap(game, enc, goodId, itemIds)
  if (!check.ok) throw new Error(check.reason)
  const friend = enc.friend!
  const good = enc.goods.find((g) => g.id === goodId)!
  const offered = itemIds.map((id) => game.inventory.find((i) => i.id === id)!)
  const mod = BigInt(Math.round((enc.buyMods[goodId] ?? 1) * 100))
  const target = (valueFromRoll(good.item, good.item.priceRoll) * mod) / 100n
  const [verdict, rng] = judgeSwap(game.rng, offered.map((i: Item) => itemValue(i)), target, friend.favor)

  const tries = (friend.swapTries[goodId] ?? 0) + 1
  let encounter: TradeEncounter = { ...enc, friend: { ...friend, swapTries: { ...friend.swapTries, [goodId]: tries } } }
  let g: GameState = { ...game, rng }
  const events: GameEvent[] = [{ kind: 'narration', text: swapText(enc, verdict, tries >= ACQUAINTANCE_TRADE.swap.maxTries) }]
  if (verdict.accepted) {
    g = grantItem({ ...g, inventory: g.inventory.filter((i) => !itemIds.includes(i.id)) }, good.item, good.data).game
    encounter = { ...encounter, goods: encounter.goods.filter((x) => x.id !== goodId) }
    events.push({ kind: 'system', text: `置换：拿出${offered.map((i) => i.name).join('、')}，换得${good.data.name}` })
  }
  return { game: g, encounter, verdict, events }
}

// ---- 被抢的行商 ----

/** 讨价脚本的性格（HAGGLE_SCRIPTS 的 name）→ 人物性格的一句话 */
const MERCHANT_PERSONALITIES: Record<string, string> = {
  急着赶路: '性子急躁，做事只争快慢，吃了亏却记得清楚',
  贪小便宜: '贪利好算计，一点亏都要记在心里',
  谨慎多疑: '谨慎多疑，不轻易信人，记恨也深',
  豪爽好面子: '豪爽好面子，最受不得当面折辱',
  识货的老行家: '眼光老辣，说话讲行规，最恨坏规矩的人',
  急需进货: '忙碌务实，一心顾着买卖，账目记得分明',
}

/** 把被抢的行商变成仇人的种子。抢夺开打前调用：境界按当时的主角加上战斗里的小境界偏移算 */
export function merchantFoe(game: GameState, enc: TradeEncounter): FoeSeed {
  const band = encounterBand(enc)
  const script = HAGGLE_SCRIPTS[enc.personality % HAGGLE_SCRIPTS.length]!
  return {
    name: enc.text.nick,
    title: '行商',
    personality: MERCHANT_PERSONALITIES[script.name] ?? `${script.name}，吃过的亏忘不掉`,
    look: enc.text.look || `寻常行商打扮，随身守着一只${band.box}`,
    abilities: (enc.text.abilities.length > 0 ? enc.text.abilities : band.abilities).slice(0, 3),
    female: enc.female,
    realm: enemyRealmFor(game.realm, STRENGTH_OFFSET[enc.strength]),
  }
}

// ---- AI 生成：提示词变量与输出校验 ----

/** 招呼买主的称呼：熟人之间不这么叫 */
const SHOP_ADDRESS = /客官|贵客|掌柜/

const HAS_DIGIT = /[0-9０-９%％]/
const textField = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !HAS_DIGIT.test(s), { message: '不能含数字或百分号' })
    .refine((s) => !/[{}]/.test(s), { message: '不要写占位符，直接写成文字' })

/** AI 写的熟人买卖文字（提示词 friend.md 的 output）；姓名、身份、外貌不由 AI 改 */
export const friendTextSchema = z.object({
  /** 这次买卖所在的具体小场景（写进环境缓存） */
  scene: textField(16),
  /** 景物意象（写进环境缓存） */
  mood: textField(10),
  /** 对方的开场白 */
  open: textField(120),
  goods: z.array(z.object({ name: textField(16), kind: textField(4, 2), description: textField(60) })),
})
export type FriendTextOutput = z.infer<typeof friendTextSchema>

/** 按这场买卖约束 AI 输出：货物件数一致、名字不重复也不和近来的物品重名、开场白代词与性别一致 */
export function friendTextSchemaFor(enc: TradeEncounter, avoid: RecentAvoid = {}) {
  const n = enc.goods.length
  return friendTextSchema.superRefine((v, ctx) => {
    if (v.goods.length !== n) ctx.addIssue({ code: 'custom', message: `goods 必须正好 ${n} 件`, path: ['goods'] })
    const names = v.goods.map((g) => g.name)
    if (new Set(names).size !== names.length) ctx.addIssue({ code: 'custom', message: '货物名称不能重复', path: ['goods'] })
    v.goods.forEach((g, i) => {
      if (isRecentName(g.name, avoid.items)) ctx.addIssue({ code: 'custom', message: recentClashMessage('items', g.name), path: ['goods', i, 'name'] })
    })
    if (SHOP_ADDRESS.test(v.open)) {
      ctx.addIssue({ code: 'custom', message: '两人是旧识，对方不是开店的，不要用「客官」「贵客」「掌柜」这类称呼', path: ['open'] })
    }
    if (pronounMismatch(v.open, enc.female)) {
      ctx.addIssue({ code: 'custom', message: `对方是${enc.female ? '女' : '男'}性，指代对方只能用「${pronounOf(enc.female)}」`, path: ['open'] })
    }
  })
}

/** 用 AI 写成的文字替换离线文字（数值、姓名、外貌不变），来源记为 AI */
export function applyFriendText(enc: TradeEncounter, v: FriendTextOutput): TradeEncounter {
  return {
    ...enc,
    goods: enc.goods.map((g, i) => {
      const t = v.goods[i]
      return t ? { ...g, data: { name: t.name, kind: t.kind, description: t.description } } : g
    }),
    text: { ...enc.text, open: v.open, scene: v.scene, mood: v.mood },
    source: 'ai',
  }
}

const PAY_MODE_TEXT: Record<AcquaintancePayMode, string> = {
  moneyOrItem: '钱或物皆可——付钱买、拿东西换都行，对方也愿意收主角的东西',
  itemOnly: '只能以物换物——对方不收钱财，也不买主角的东西，只肯用货换主角行囊里的物件',
}

/** 熟人买卖提示词（friend.md）的变量。attitude 是按好感换好的态度描述（social 的 attitudeText） */
export function friendPromptVars(game: GameState, enc: TradeEncounter, attitude: string): Record<string, string> {
  const person = game.social.people.find((p) => p.id === enc.friend?.personId)
  const playerRealmId = game.realm.realmId
  const layer = mapLayerOf(playerRealmId)
  const band = encounterBand(enc)
  const otherRealm = person?.realm
  return {
    playerRealm: formatRealm(game.realm),
    realmDescription: getRealm(playerRealmId)?.description ?? '',
    mapLayer: layer.name,
    mapSpan: layer.span,
    bandName: band.name,
    bandTone: band.tone,
    here: placePromptText(game),
    name: enc.text.nick,
    title: person?.title || '旧识',
    personality: person?.personality || '寻常',
    look: enc.text.look || '寻常打扮',
    gender: enc.female ? '女' : '男',
    pronoun: pronounOf(enc.female),
    otherRealm: otherRealm ? formatRealm(otherRealm) : getRealm(enc.realmId)?.name ?? '',
    otherRealmDescription: getRealm(enc.realmId)?.description ?? '',
    otherOrigin: originPromptText(game, enc.realmId),
    attitude,
    payMode: PAY_MODE_TEXT[enc.friend?.payMode ?? 'moneyOrItem'],
    goodsCount: String(enc.goods.length),
    goods: enc.goods.map((g, i) => goodsLine(game, g, i)).join('\n'),
    recent: recentPromptText(game.recent, ['scenes', 'items']),
  }
}
