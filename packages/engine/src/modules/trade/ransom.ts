// 败敌赎命：游历里的战斗得胜后，对方出钱买命。规则见 docs/trade.md 第 4 节。
// 代码定是否求饶、赎金多少，AI 只写文字（性别、求饶、放走与斩杀后的叙事、性子）；AI 失败时用离线文案。
import { z } from 'zod'
import type { ActionResult, GameState } from '../../game'
import { nextRandom } from '../../random'
import type { BattlePlan } from '../combat'
import type { Enemy } from '../combat/schemas'
import { placePromptText } from '../map'
import { CURRENCY_NAMES, formatRealm, getRealm, type RealmState } from '../realm'
import { addFoe } from '../social/people'
import type { FoeSeed } from '../social/types'
import { bandOf } from './bands'
import { pronounMismatch, rollWealthTier, wealthFactorOf } from './index'
import { currencyOf, formatPrice, receive, sig3Big, wealthLiang } from './money'

export const RANSOM: {
  chance: number
  share: readonly [number, number]
} = {
  /** 得胜后对方出钱买命的概率（作者定）；只有修士（plan.human）会【草稿】 */
  chance: 0.2,
  /** 赎金占「平均身家 × 身家档位倍数」的比例区间【草稿】 */
  share: [0.2, 0.4],
}

export interface RansomText {
  /** 求饶并开口出钱买命 */
  plea: string
  /** 收钱放人之后 */
  spare: string
  /** 下杀手之后 */
  kill: string
  /** 性子（记进人脉用） */
  personality: string
}

export interface RansomOffer {
  /** 赎金（两） */
  price: bigint
  /** 收款货币（CURRENCY_NAMES 的下标） */
  currency: number
  foeRealm: RealmState
  female: boolean
  text: RansomText
  source: 'ai' | 'offline'
}

/** 离线文案：男女通用（不带代词），不写具体数目 */
export const OFFLINE_RANSOM_TEXTS: readonly RansomText[] = [
  {
    plea: '且慢动手！我认输了。身上的积蓄愿拿出一份买这条命，只求道友高抬贵手。',
    spare: '那人交出买命钱，深深看了你一眼，踉跄着没入远处，眼底的恨意并未散去。',
    kill: '你没有理会那番讨价还价，一击落下，求饶声就此断绝。',
    personality: '记仇，能屈能伸',
  },
  {
    plea: '胜负已分，何必赶尽杀绝？我出钱买命，从此绕着道友走。',
    spare: '对方丢下赎金，一言不发地退去，走出很远仍回头望了一次。',
    kill: '你摇了摇头，手起招落，这场恩怨当场了结。',
    personality: '阴沉寡言，睚眦必报',
  },
  {
    plea: '道友手下留情！修行不易，我愿奉上钱财，换一条生路。',
    spare: '那人强撑着行了一礼，放下钱财匆匆离去，牙关却咬得极紧。',
    kill: '话音未落，你已出手，对方再没有开口的机会。',
    personality: '面上恭顺，心里不服',
  },
  {
    plea: '我栽了。开个价吧，只要留我性命，钱财尽可以拿去一份。',
    spare: '对方将买命钱抛给你，冷笑着说了句后会有期，转身远遁。',
    kill: '你不愿留下后患，出手干脆，四下重归寂静。',
    personality: '心高气傲，输不起',
  },
]

/**
 * 得胜后掷一次对方要不要出钱买命。对手不是修士直接返回 null，不消耗随机数；
 * force（开发模式）不看是不是人、也不看概率。赎金 = 敌人大境界的平均身家 × 身家档位倍数 × 20%–40%，取 3 位有效数字，至少 1 两。
 */
export function rollRansom(game: GameState, plan: BattlePlan, force = false): { game: GameState; offer: RansomOffer | null } {
  if (!force && plan.human !== true) return { game, offer: null }
  const [c, r1] = nextRandom(game.rng)
  if (!force && c >= RANSOM.chance) return { game: { ...game, rng: r1 }, offer: null }

  const realmId = plan.enemyRealm.realmId
  const [tier, r2] = rollWealthTier(r1)
  const [v, r3] = nextRandom(r2)
  const [lo, hi] = RANSOM.share
  const raw = sig3Big(wealthLiang(realmId, wealthFactorOf(tier) * (lo + (hi - lo) * v)))
  const [g, r4] = nextRandom(r3)
  const [t, rng] = nextRandom(r4)
  const text = OFFLINE_RANSOM_TEXTS[Math.min(OFFLINE_RANSOM_TEXTS.length - 1, Math.floor(t * OFFLINE_RANSOM_TEXTS.length))]!
  return {
    game: { ...game, rng },
    offer: {
      price: raw > 0n ? raw : 1n,
      currency: currencyOf(realmId),
      foeRealm: plan.enemyRealm,
      female: g < 0.5,
      text: { ...text },
      source: 'offline',
    },
  }
}

// ---- 搜得钱财 ----

/** 没收赎金放人时，从修士身上搜得的钱占「平均身家 × 身家档位倍数」的比例区间【草稿】 */
export const SPOILS: { share: readonly [number, number] } = { share: [0.05, 0.15] }

/**
 * 得胜且没有收赎金放人：对手是修士就从他身上搜得钱财，进钱包。异类没有钱：原样返回、不消耗随机数。
 * 金额 = 敌人大境界的平均身家 × 身家档位倍数 × 5%–15%，取 3 位有效数字，至少 1 两。
 */
export function settleSpoils(game: GameState, plan: BattlePlan, enemyName: string): ActionResult {
  if (plan.human !== true) return { game, events: [] }
  const realmId = plan.enemyRealm.realmId
  const [tier, r1] = rollWealthTier(game.rng)
  const [v, rng] = nextRandom(r1)
  const [lo, hi] = SPOILS.share
  const raw = sig3Big(wealthLiang(realmId, wealthFactorOf(tier) * (lo + (hi - lo) * v)))
  const amount = raw > 0n ? raw : 1n
  const currency = currencyOf(realmId)
  return {
    game: { ...game, rng, wallet: receive(game.wallet, amount, currency) },
    events: [{ kind: 'system', text: `结算：从${enemyName}身上搜得 ${formatPrice(amount, currency)}` }],
  }
}

// ---- AI 生成 ----

const HAS_DIGIT = /[0-9０-９%％]/
/** 中文写出的具体数目（金额由程序另行显示） */
const HAS_AMOUNT = /[零一二两三四五六七八九十百千万亿几数半]+\s*[枚块颗]?\s*(?:银子|银两|白银|灵石|灵晶|星髓|神晶|道晶)|[百千万亿]两/
const textField = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !HAS_DIGIT.test(s), { message: '不能含数字或百分号' })
    .refine((s) => !/[{}]/.test(s), { message: '不要写占位符，直接写成文字' })

/** AI 写的赎命文字（提示词 ransom.md 的 output） */
export const ransomTextSchema = z.object({
  female: z.boolean().describe('对方是不是女性，按称号和外貌判断'),
  plea: textField(120)
    .refine((s) => !HAS_AMOUNT.test(s), { message: '不要写具体数目，金额由程序另行显示' })
    .describe('对方求饶并开口出钱买命，一两句'),
  spare: textField(100).describe('你收下钱放人之后，对方怀恨离去，一句'),
  kill: textField(100).describe('你下杀手之后，一句'),
  personality: textField(15).describe('对方的性子，十五字以内'),
})
export type RansomTextOutput = z.infer<typeof ransomTextSchema>

/** 代词要和 female 一致 */
export function ransomTextSchemaFor(_enemy: Enemy) {
  return ransomTextSchema.superRefine((v, ctx) => {
    for (const key of ['plea', 'spare', 'kill', 'personality'] as const) {
      if (pronounMismatch(v[key], v.female)) {
        ctx.addIssue({ code: 'custom', message: `female 为 ${v.female}，指代对方只能用「${v.female ? '她' : '他'}」`, path: [key] })
      }
    }
  })
}

/** 赎命文字提示词（ransom.md）的变量 */
export function ransomPromptVars(game: GameState, plan: BattlePlan, enemy: Enemy, offer: RansomOffer): Record<string, string> {
  const realm = getRealm(offer.foeRealm.realmId)
  const band = bandOf(Math.max(0, (realm?.order ?? 1) - 1))
  return {
    playerRealm: formatRealm(game.realm),
    enemyRealm: formatRealm(offer.foeRealm),
    realmDescription: realm?.description ?? '',
    bandName: band.name,
    bandTone: band.tone,
    currency: CURRENCY_NAMES[offer.currency]!,
    here: placePromptText(game),
    kind: plan.kind,
    enemyName: enemy.name,
    enemyTitle: enemy.title,
    appearance: enemy.appearance,
    abilities: enemy.abilities.join('；'),
  }
}

/** 用 AI 写成的文字和性别替换离线的（数值不变） */
export function applyRansomText(offer: RansomOffer, v: RansomTextOutput): RansomOffer {
  return { ...offer, female: v.female, text: { plea: v.plea, spare: v.spare, kill: v.kill, personality: v.personality }, source: 'ai' }
}

/** 收下赎金放人：钱进钱包，对方记进人脉成仇人 */
export function settleRansom(game: GameState, offer: RansomOffer, enemy: Enemy): ActionResult {
  const ta = offer.female ? '她' : '他'
  const seed: FoeSeed = {
    name: enemy.name,
    title: enemy.title,
    personality: offer.text.personality,
    look: enemy.appearance,
    abilities: enemy.abilities.slice(0, 3),
    female: offer.female,
    realm: offer.foeRealm,
  }
  const paid: GameState = { ...game, wallet: receive(game.wallet, offer.price, offer.currency) }
  const foe = addFoe(paid, seed, `你收了${ta}的赎金，放${ta}离去`)
  return {
    game: foe.game,
    events: [{ kind: 'system', text: `结算：收下赎金 ${formatPrice(offer.price, offer.currency)}` }, ...foe.events],
  }
}
