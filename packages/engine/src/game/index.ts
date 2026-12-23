import { hashSeed, nextRandom } from '../random'
import type { Item } from './item'
import {
  ARTIFACT_NOTES,
  ITEMS,
  clampStage,
  consumableValue,
  countEffect,
  type ArtifactEffect,
  type ItemCategory,
  type ItemEffect,
} from './items'
import { rollPassives, trainTechniques, type Technique, type Triggered } from './techniques'
import { emptyRecent, upgradeRecent, type RecentState } from './recent'
import { advanceLuck, gainLuck } from './luck'
import { LUCK } from '../modules/realm/attributes'
import { initialWallet, isWallet, type Wallet } from '../modules/trade/money'
import { validMarket, type MarketVisit } from '../modules/trade/market-state'
import { hashPriceRoll } from '../modules/trade/value'
import { emptySocial, upgradeSocial } from '../modules/social/state'
import type { SocialState } from '../modules/social/types'
import { validMap } from '../modules/map'
import type { MapState } from '../modules/map'
import { INITIAL_TIME, advanceYears, ageOf, type TimeState } from '../modules/time'
import {
  REALM_NUMBERS,
  attemptBreakthrough,
  daoDeathRollback,
  formatRealm,
  gainExperience,
  getRealm,
  isDaoStepTimeUp,
  isLifespanExhausted,
  meditate,
  realmPhase,
  vergeLine,
  type RealmState,
} from '../modules/realm'

export type { TimeState }
export * from './item'
export * from './items'
export * from './attributes'
export * from './loot'
export * from './techniques'
export * from './recent'
export * from './luck'

export interface GameState {
  version: 1
  seed: string
  /** 随机数状态（mulberry32），每次取随机数后更新 */
  rng: number
  time: TimeState
  realm: RealmState
  /** 道境当前这一步从哪一年开始 */
  daoStepStartYear?: number
  /** 行囊 */
  inventory: Item[]
  /** 消耗品留下的效果：下一次突破的成功率加成（突破后清零）、疗伤次数（下一次落败不必养伤） */
  buffs: Buffs
  /** 已参悟的功法（最多挂载两部，在打坐和游历时修炼）；旧存档没有，迁移时补成空 */
  techniques: Technique[]
  /** 机缘带来的永久战力加成（游历中的「属性淬炼」小事件）：新游戏为 0，旧存档补 0（旧的四项属性加成按原权重折算）；计入战力，来源显示为「机缘」 */
  powerBonus: number
  /** 运：和游历中的非交互小事件挂钩（运越高越容易发生，每发生一次降低）；不计入战力。0–100，新游戏在 40–60 里掷出，旧存档补成 50 */
  luck: number
  /**
   * 钱包：6 个安全整数，分别是银两、灵石、灵晶、星髓、神晶、道晶的个数（低到高，见 modules/trade/money.ts）。
   * 新游戏给炼体境平均身家 × NEW_GAME_WALLET_FACTOR；旧存档迁移时按当前境界的平均身家 × MIGRATED_WALLET_FACTOR 补上（都是草稿）。
   * 字段名和形状是和开发模式面板的接口约定，不要改。
   */
  wallet: Wallet
  /** 地图（可见的几级区域和当前位置）；旧存档没有，进入游戏时才建（createMapSkeleton） */
  map?: MapState
  /** 去重缓存：AI 最近写过的环境、人物、物品各留最近 20 条短名（见 recent.ts）；新游戏为空，旧存档补空 */
  recent: RecentState
  /** 人脉（交际模块，见 modules/social）；旧存档没有，迁移时补成空的 */
  social: SocialState
  /** 最近一次逛的市集（同一年里货不变，见 modules/trade/market.ts）；没逛过没有，旧存档不用补 */
  market?: MarketVisit
  status: 'alive' | 'dead'
  deathReason?: string
}

export interface Buffs {
  breakthroughBonus: number
  healCharges: number
}

export interface GameEvent {
  kind: 'narration' | 'system'
  text: string
}

export interface ActionResult {
  game: GameState
  events: GameEvent[]
}

/** 新游戏的初始钱包 = 炼体境平均身家 × 此系数【草稿】 */
export const NEW_GAME_WALLET_FACTOR = 0.6
/** 旧存档没有钱包时补成当前境界平均身家 × 此系数【草稿】 */
export const MIGRATED_WALLET_FACTOR = 1

/** 暂时固定的道境步数。TODO：以后由「道」模块按所修之道的强度决定。 */
export const DEFAULT_DAO_STEPS = 9

/** 旧存档里的物品：可能没有品级、类别、效果 */
export type LegacyItem = Omit<Item, 'grade' | 'category' | 'effect'> & Partial<Pick<Item, 'grade' | 'category' | 'effect'>>

/**
 * 补齐旧存档缺的字段：
 * - 版本 1 没有行囊，补成空的；
 * - 物品没有品级，补成炼体（lianti）；
 * - 物品没有类别和效果：种类是「丹药」的改成消耗品（加修为），其余改成实物、没有效果；
 * - 没有 buffs，补成 0；
 * - 没有功法列表，补成空；
 * - 没有地图（或地图结构不对），去掉 map，由前端进入游戏时重建；
 * - 没有钱包（或格式不对），按当前境界的平均身家 × MIGRATED_WALLET_FACTOR 放进该境界的通行货币；
 * - 没有去重缓存 recent（或格式不对），补成空的；
 * - 没有人脉 social（或格式不对），补成空的，坏的单条丢弃。
 * 已是新结构的原样保留。
 */
/** 旧存档里没有或不对的数值补成 0 */
const positive = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

/** 旧版四项属性的权重（攻击、防御、身法、神识）：迁移旧的机缘加成时按它折算成战力 */
const LEGACY_POWER_WEIGHTS = { atk: 0.35, def: 0.25, agi: 0.2, spi: 0.2 }
const legacyPowerBonus = (b: Partial<Record<'atk' | 'def' | 'agi' | 'spi', number>> | undefined): number =>
  Math.round(
    positive(b?.atk) * LEGACY_POWER_WEIGHTS.atk + positive(b?.def) * LEGACY_POWER_WEIGHTS.def + positive(b?.agi) * LEGACY_POWER_WEIGHTS.agi + positive(b?.spi) * LEGACY_POWER_WEIGHTS.spi,
  )

/** 旧版的四项属性效果（实物、功法）统一改成「战力」效果 attrPower */
const LEGACY_ATTR_EFFECTS = new Set(['attrAtk', 'attrDef', 'attrAgi', 'attrSpi'])
const modernEffect = <T extends string | null | undefined>(e: T): T | 'attrPower' => (typeof e === 'string' && LEGACY_ATTR_EFFECTS.has(e) ? 'attrPower' : e)

export function upgradeSavedGame(
  game: Omit<GameState, 'inventory' | 'buffs' | 'techniques' | 'luck' | 'powerBonus' | 'wallet' | 'recent' | 'social'> & {
    wallet?: unknown
    recent?: unknown
    social?: unknown
    inventory?: LegacyItem[]
    buffs?: Buffs
    techniques?: Technique[]
    luck?: number
    powerBonus?: number
    /** 旧版（四项属性时代）的机缘加成，迁移时按原权重折算成 powerBonus */
    attrBonus?: Partial<Record<'atk' | 'def' | 'agi' | 'spi', number>>
  },
): GameState {
  const inventory = (Array.isArray(game.inventory) ? game.inventory : []).map((item): Item => {
    const category: ItemCategory = item.category ?? (item.kind === '丹药' ? 'consumable' : 'artifact')
    const effect: ItemEffect | null = item.effect !== undefined ? item.effect : item.kind === '丹药' ? 'exp' : null
    // 旧版的四项属性效果（实物，以及功法物品里的具体效果）改成「战力」效果
    const out: Item = { ...item, grade: item.grade ?? 'lianti', category, effect: modernEffect(effect) as ItemEffect | null }
    if (item.techniqueEffect !== undefined) out.techniqueEffect = modernEffect(item.techniqueEffect) as Item['techniqueEffect']
    // 小境界（用户 2026-12-08 定）：缺 stage 的实物和功法补 0（数值和加小境界之前一样）；消耗品不带小境界
    if (category === 'consumable') delete out.stage
    else out.stage = clampStage(out.grade, out.stage)
    // 价格随机数（用户 2026-12-10 定）：价格不存、按当前身家现算，所以删掉遗留的绝对价格 value；缺 priceRoll（或不是两个 [0,1) 数）的按 id 哈希补上
    delete (out as Item & { value?: unknown }).value
    const pr: unknown = out.priceRoll
    const validRoll = Array.isArray(pr) && pr.length === 2 && pr.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x < 1)
    if (!validRoll) out.priceRoll = hashPriceRoll(out.id)
    return out
  })
  const upgraded: GameState = {
    ...game,
    inventory,
    buffs: { breakthroughBonus: game.buffs?.breakthroughBonus ?? 0, healCharges: game.buffs?.healCharges ?? 0 },
    techniques: Array.isArray(game.techniques)
      ? game.techniques.map((t) => ({ ...t, effect: modernEffect(t.effect) as Technique['effect'], stage: clampStage(t.grade, t.stage) }))
      : [],
    powerBonus: positive(game.powerBonus) || legacyPowerBonus(game.attrBonus),
    luck: typeof game.luck === 'number' && Number.isFinite(game.luck) ? Math.min(LUCK.max, Math.max(LUCK.min, game.luck)) : LUCK.neutral,
    wallet: isWallet(game.wallet) ? [...game.wallet] : initialWallet(game.realm.realmId, MIGRATED_WALLET_FACTOR),
    recent: upgradeRecent(game.recent),
    social: upgradeSocial(game.social),
  }
  delete (upgraded as { attrBonus?: unknown }).attrBonus // 旧字段，已折算进 powerBonus
  // 地图：旧存档没有（补成 undefined，进入后触发「天地初开」）；结构不对的也丢掉重建
  const map = validMap(game.map, game.seed)
  if (map) upgraded.map = map
  else delete upgraded.map
  // 市集：结构不对的丢掉，下次进市集重新生成
  const market = validMarket(game.market)
  if (market) upgraded.market = market
  else delete upgraded.market
  return upgraded
}

export function newGame(seed: string): GameState {
  // 初始运：从种子单独派生一个随机数，在 LUCK.startRange 里掷出（不动 rng，其余随机序列不变）
  const [lv] = nextRandom(hashSeed(`${seed}|luck`))
  const [lo, hi] = LUCK.startRange
  return {
    version: 1,
    seed,
    rng: hashSeed(seed),
    time: { ...INITIAL_TIME },
    realm: { realmId: 'lianti', stage: 0, cultivation: 0 },
    inventory: [],
    buffs: { breakthroughBonus: 0, healCharges: 0 },
    techniques: [],
    powerBonus: 0,
    luck: Math.round(lo + lv * (hi - lo)),
    wallet: initialWallet('lianti', NEW_GAME_WALLET_FACTOR),
    recent: emptyRecent(),
    social: emptySocial(),
    status: 'alive',
  }
}

/** 当前境界的寿元上限；寿命无限返回 null */
export function lifespanOf(game: GameState): number | null {
  return REALM_NUMBERS[game.realm.realmId]?.lifespan ?? null
}

function assertAlive(game: GameState): void {
  if (game.status === 'dead') throw new Error('主角已坐化，无法继续操作')
}

function isDao(realm: RealmState): boolean {
  return getRealm(realm.realmId)?.flags.dynamicSteps === true
}

const fmt = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 0 })

/** 道境身死：回档神境初期 */
function daoDeath(game: GameState, events: GameEvent[]): GameState {
  events.push({ kind: 'system', text: '道境一步错，身死道消，回到神境初期' })
  const next: GameState = { ...game, realm: daoDeathRollback() }
  delete next.daoStepStartYear
  return next
}

/**
 * 把想要经过的年数按寿元和道境步时限截断：年龄最多走到寿元，道境这一步最多走到时限那一年。
 * 打坐、战斗养伤等一切「花时间」的动作先用它算出实际年数。
 */
export function clampYears(game: GameState, years: number): number {
  let actual = years
  const lifespan = lifespanOf(game)
  if (lifespan !== null) actual = Math.min(actual, Math.max(0, lifespan - ageOf(game.time)))
  if (isDao(game.realm) && game.daoStepStartYear !== undefined) {
    const limit = REALM_NUMBERS['dao']?.stepTimeLimitYears
    if (limit !== undefined) actual = Math.min(actual, Math.max(0, limit - (game.time.year - game.daoStepStartYear)))
  }
  return actual
}

/**
 * 时间前进（年数已截断过）并做死亡检查：道境步时到限则身死回档神境初期，寿元耗尽则坐化。
 * 检查事件追加到 events。
 */
export function elapse(game: GameState, years: number, events: GameEvent[]): GameState {
  const next: GameState = { ...game, time: advanceYears(game.time, years) }
  if (isDao(next.realm) && next.daoStepStartYear !== undefined && isDaoStepTimeUp(next.time.year - next.daoStepStartYear)) {
    return daoDeath(next, events)
  }
  if (isLifespanExhausted(next.realm.realmId, ageOf(next.time))) {
    events.push({ kind: 'narration', text: '寿元耗尽，油尽灯枯，端坐而逝。' })
    return { ...next, status: 'dead', deathReason: '寿元耗尽，坐化' }
  }
  return next
}

/** 花掉若干年：先截断再推进并做死亡检查。返回实际经过的年数。 */
export function spendTime(game: GameState, years: number, events: GameEvent[]): { game: GameState; years: number } {
  const actual = clampYears(game, years)
  return { game: elapse(game, actual, events), years: actual }
}

/** 修为精进加运（见 advanceLuck）：实际加了才追加一条「境界精进」事件。返回加运后的状态 */
function luckFromAdvance(game: GameState, before: RealmState, after: RealmState, events: GameEvent[]): GameState {
  const r = gainLuck(game, advanceLuck(before, after))
  if (r.gained <= 0) return game
  events.push({ kind: 'system', text: `境界精进，运 +${fmt(r.gained)}` })
  return r.game
}

/** 打坐若干年（正整数）。寿元、道境步时限、临破线（到线自动出关）都会截断实际年数。 */
export function meditateYears(game: GameState, years: number): ActionResult {
  assertAlive(game)
  if (!Number.isInteger(years) || years <= 0) throw new Error('打坐年数必须是正整数')
  const events: GameEvent[] = []

  let actual = clampYears(game, years)
  const speed = REALM_NUMBERS[game.realm.realmId]?.meditationPerYear ?? 0
  // 先按 0 年结算一次，拿到已晋升过小境界的状态和当前修炼状态
  const settled = meditate(game.realm, 0)

  // 打坐中触发的实物和被动功法：只有这次打坐真的会涨修为时才掷骰
  let g0 = game
  let boost = 1
  if (speed > 0 && settled.phase === 'cultivating' && actual > 0) {
    const rolled = rollPassives(game, 'meditation')
    g0 = rolled.game
    const n = countEffect(rolled.triggered, 'meditationExp')
    boost = 1 + ITEMS.meditationExpBonus * n
    for (const item of rolled.triggered) events.push({ kind: 'system', text: artifactEvent(item) })
  }

  if (speed > 0) {
    if (settled.phase === 'cultivating') {
      // 打坐到临破线就自动出关，不白白消耗寿元（速度提高后按提高后的速度算）
      actual = Math.min(actual, Math.ceil((vergeLine(settled.state) - settled.state.cultivation) / (speed * boost)))
    } else {
      actual = 0
    }
  }

  // 速度提高 = 等效年数变多；meditate 仍然最多涨到临破线
  const m = meditate(game.realm, actual * boost)

  if (speed === 0) {
    if (actual > 0) events.push({ kind: 'system', text: `闭关 ${actual} 年，此境界无法靠打坐增加修为` })
  } else if (settled.phase === 'verge') {
    events.push({ kind: 'system', text: '修为已达临破，无需再打坐，未消耗时间（需在外历练）' })
  } else if (settled.phase === 'full') {
    events.push({ kind: 'system', text: '修为已圆满，无需再打坐，未消耗时间，等待突破' })
  } else if (actual > 0) {
    const tail = m.phase === 'verge' ? '，已达临破，自动出关（需在外历练）' : ''
    events.push({ kind: 'system', text: `闭关打坐 ${actual} 年，修为 +${fmt(m.gained)}${tail}` })
  }

  // 打坐时小境界可能结算晋升：加运
  const lucky = luckFromAdvance(g0, game.realm, m.state, events)

  // 挂载的功法逐年修炼（包括打坐速度为 0、只过时间的境界）；不影响上面算出的修为
  const trained = trainTechniques({ ...lucky, realm: m.state }, actual)
  events.push(...trained.events)
  const next = elapse(trained.game, actual, events)
  return { game: next, events }
}

/** 尝试突破下一个大境界（不花时间）。roll 可注入，缺省取种子随机数。 */
export function breakthrough(game: GameState, options: { pillBonus?: number; roll?: number } = {}): ActionResult {
  assertAlive(game)
  let rng = game.rng
  let roll = options.roll
  if (roll === undefined) {
    const [v, nextState] = nextRandom(rng)
    roll = v
    rng = nextState
  }
  // TODO：进入道境所需步数以后由「道」模块决定，暂时固定为 DEFAULT_DAO_STEPS
  // 破境丹的加成和传入的丹药加成相加，不论成败都用掉
  const pillBonus = (options.pillBonus ?? 0) + game.buffs.breakthroughBonus
  const result = attemptBreakthrough(game.realm, roll, { pillBonus, daoSteps: DEFAULT_DAO_STEPS })
  const events: GameEvent[] = []
  let next: GameState = { ...game, rng, realm: result.state, buffs: { ...game.buffs, breakthroughBonus: 0 } }
  if (result.outcome === 'success') {
    events.push({ kind: 'system', text: `突破成功，晋入 ${formatRealm(result.state)}` })
    if (isDao(result.state)) next = { ...next, daoStepStartYear: game.time.year }
    next = luckFromAdvance(next, game.realm, result.state, events)
  } else if (result.outcome === 'dropped') {
    events.push({ kind: 'system', text: `突破失败，境界跌落至 ${formatRealm(result.state)}` })
  } else {
    events.push({ kind: 'system', text: '道境一步错，身死道消，回到神境初期' })
    delete next.daoStepStartYear
  }
  return { game: next, events }
}

/** 外部经验（战斗、奇遇等）。道境里小境界（步）变了，这一步的计时重新开始。 */
export function gainExternalExperience(game: GameState, amount: number, source: string): ActionResult {
  assertAlive(game)
  if (!(amount >= 0)) throw new Error('修为必须是非负数')
  const before = game.realm
  const r = gainExperience(before, amount)
  const events: GameEvent[] = [{ kind: 'system', text: `${source}所得，修为 +${fmt(amount)}` }]
  let next: GameState = { ...game, realm: r.state }
  if (r.stagesGained > 0) {
    events.push({ kind: 'system', text: `晋升 ${formatRealm(r.state)}` })
    if (isDao(r.state)) next = { ...next, daoStepStartYear: game.time.year }
    next = luckFromAdvance(next, before, r.state, events)
  }
  if (realmPhase(r.state) === 'full') events.push({ kind: 'system', text: '修为圆满，可以尝试突破' })
  return { game: next, events }
}

/** 实物发动的事件文字，如「玄龟甲发动：护住修为」；功法写成「《XX》运转：提高胜算」 */
export function artifactEvent(item: Triggered): string {
  const note = item.effect && item.effect in ARTIFACT_NOTES ? ARTIFACT_NOTES[item.effect as ArtifactEffect].event : '生效'
  return item.source === 'technique' ? `《${item.name}》运转：${note}` : `${item.name}发动：${note}`
}

/**
 * 使用消耗品（用一次就从行囊移除）：
 * - exp：加修为，走外部经验，可以越过临破；
 * - breakthrough：加到下一次突破的成功率加成，可叠加；
 * - heal：疗伤次数 +1，下一次落败不必养伤。
 * 实物、没有效果的物品不能使用。
 */
export function useItem(game: GameState, itemId: string): ActionResult {
  assertAlive(game)
  const item = game.inventory.find((i) => i.id === itemId)
  if (!item) throw new Error('行囊里没有这件物品')
  if (item.effect === 'technique') throw new Error(`${item.name}是功法，需要先参悟才能修炼`)
  if (item.category !== 'consumable') throw new Error(`${item.name}是实物，不能使用，它会在对应的场合自动生效`)
  const rest = game.inventory.filter((i) => i.id !== itemId)
  const base: GameState = { ...game, inventory: rest }

  if (item.effect === 'exp') {
    const amount = consumableValue(item, game.realm) ?? 0
    const r = gainExternalExperience(base, amount, '服用')
    return { game: r.game, events: [{ kind: 'system', text: `服下${item.name}，修为 +${fmt(amount)}` }, ...r.events.slice(1)] }
  }
  if (item.effect === 'breakthrough') {
    const bonus = consumableValue(item, game.realm) ?? 0
    const total = Math.round((game.buffs.breakthroughBonus + bonus) * 10_000) / 10_000
    const next: GameState = { ...base, buffs: { ...base.buffs, breakthroughBonus: total } }
    return { game: next, events: [{ kind: 'system', text: `服下${item.name}，下一次突破成功率 +${Math.round(bonus * 10_000) / 100}%` }] }
  }
  if (item.effect === 'heal') {
    const next: GameState = { ...base, buffs: { ...base.buffs, healCharges: base.buffs.healCharges + 1 } }
    return { game: next, events: [{ kind: 'system', text: `服下${item.name}，下一次落败不必养伤` }] }
  }
  throw new Error(`${item.name}没有效果，不能使用`)
}
