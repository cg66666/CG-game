// 游历事件的两层概率表【草稿，作者可改】：游历 / 前往遇事时先掷「模块」，再在这个模块里按「内容表」掷具体内容（用户 2026-12-08 定）。
// 所有模块统一成这个结构：每个模块带 contents，每项内容可以再带子表（如奇遇·历险下面的寻宝、探险、天灾）。
//
// 第一层（模块，概率合计为 1；用户 2026-12-08 定，此前是奇遇 0.399、任务 0.308、交易 0.105、交际 0.075、宗门 0.063）：
//   奇遇 0.25、任务 0.35、交易 0.15、交际 0.10、宗门 0.10、战斗 0.05。
// 第二层起（内容，按权重抽，权重不必合计为 1；只在「可用」的内容里抽）：见下面 EVENT_TABLE 里每个模块的 contents。
//
// ★ 作者加内容 = ① 在这里对应模块（或内容）的 contents 里加一行 { id, name, weight, … }；
//                ② 需要引擎侧生成数据的，在 handlers 里加处理入口（events/index.ts 的 ENGINE_EVENT_HANDLERS 按模块分发，
//                   奇遇的内容在 events/encounter.ts 的 ENCOUNTER_HANDLERS 里按内容 id 分发）；只要出事件卡、不需要数据的可以不加；
//                ③ 前端加界面（apps/web/src/events/ 下这个模块的入口文件里按 event.path 分发）。
//   没接入界面的内容一律显示占位结果文字（「（历险·寻宝尚未接入，此事暂且略过）」），不花时间、不给奖励（用户定）。
//
// 抽取规则：不可用的内容（available 返回 false、权重为 0）不参与抽取；某一层的内容全都不可用时，这次按无事处理
// （游历继续，赶路当这次移动无事）。某一层只有一项可用内容时不消耗随机数；随机数全走 game.rng，可复现。
import type { GameState } from '../../game'
import { LUCK } from '../realm'
import { SOCIAL } from '../social/data'
import { effectiveFavor, outOfReach } from '../social/favor'

export const EVENT_TYPES = ['combat', 'encounter', 'quest', 'sect', 'trade', 'social'] as const

/** 模块（第一层）的 id；历史原因叫 EventType */
export type EventType = (typeof EVENT_TYPES)[number]

/**
 * 能不能避开（出事件卡的内容才看）：
 * - always：一定可避免（出现事件卡，玩家选「前去一探」或「绕道而行」）；
 * - never：一定不可避免（直接执行，叙事里先写一句预兆）；
 * - roll：按 TRAVEL_EVENTS.unavoidableChance 掷骰（战斗沿用现有规则）。
 */
export type AvoidMode = 'always' | 'never' | 'roll'

/** 一项内容（第二层及以下）。没写的字段按「上一层 → 默认值」继承：card 默认 true，avoidable 默认 'always'，omen 默认用上一层 / 模块的 */
export interface EventContentDef {
  /** 内容 id：同一层里不重复；完整路径如 encounter / adventure / treasure */
  id: string
  /** 名称：事件卡标题写作「【奇遇·历险·寻宝】」（某一层只有一项内容时不写这一层的名称） */
  name: string
  /** 抽取权重（同一层里按权重抽，不必合计为 1） */
  weight: number
  /** 要不要出事件卡：false 直接结算，不给玩家选择（机缘就是这样，也不写预兆）；默认 true */
  card?: boolean
  /** 出卡时能不能避开，见 AvoidMode；默认 'always' */
  avoidable?: AvoidMode
  /** 预兆文字（事件卡上显示）；不写则用上一层的，最后用模块的 */
  omen?: string
  /** 可用条件：返回 false 时这项内容不参与抽取（如机缘要运 > 0）；不写就是一直可用 */
  available?: (game: GameState) => boolean
  /** 名称不进事件卡标题（如交易的来人：劫匪假扮的不能在标题上露馅） */
  secret?: boolean
  /** 占位结果文字：不写则按路径生成「（历险·寻宝尚未接入，此事暂且略过）」，只有一项内容的模块用模块的占位文字 */
  placeholder?: string
  /** 子表：有子表的内容是容器，抽到它后再在子表里抽一次 */
  contents?: EventContentDef[]
}

/** 一个模块（第一层） */
export interface EventModuleDef {
  /** 名称，事件卡上写作「【交际】」 */
  name: string
  /** 概率（所有模块合计为 1） */
  chance: number
  /** 模块的预兆文字（内容没写自己的 omen 时用）；战斗没有，事件卡显示风险和收益推测 */
  omen: string
  /** 模块的占位结果文字：只有一项内容的模块还没接入时，选了「前去一探」（或不可避免）后追加到叙事里 */
  placeholder: string
  /** 内容表 */
  contents: EventContentDef[]
}

const placeholder = (name: string) => `（${name}模块尚未接入，此事暂且略过）`

/** 机缘的可用条件：没坐化且运大于 0（旧状态没有运按 LUCK.neutral）；用户定，运为 0 时机缘不可用 */
export const hasLuck = (game: Pick<GameState, 'status'> & Partial<Pick<GameState, 'luck'>>): boolean =>
  game.status !== 'dead' && (game.luck ?? LUCK.neutral) > 0

/** 人脉里有没有遇得到（活着、不在同行、不比主角低两个大境界）且有效好感符合条件的人（熟人内容的可用条件） */
const knows =
  (favorOk: (favor: number) => boolean) =>
  (game: GameState): boolean =>
    game.social.people.some((p) => !p.death && p.companionSince === undefined && !outOfReach(game, p) && favorOk(effectiveFavor(game, p)))

/** 两层概率表【草稿，作者可改】。可变对象：单测里会临时加一项假内容，用完还原 */
export const EVENT_TABLE: Record<EventType, EventModuleDef> = {
  // 战斗：用户 2026-12-04 定，概率从 0.263 降到 0.05（降下来的 0.213 给了任务）
  combat: {
    name: '战斗',
    chance: 0.05,
    omen: '',
    placeholder: placeholder('战斗'),
    contents: [
      // 遭遇战：现有战斗（events/combat.ts 生成战斗安排和风险、收益推测），能否避开沿用原规则（按 unavoidableChance 掷）
      { id: 'skirmish', name: '遭遇战', weight: 1, avoidable: 'roll' },
    ],
  },
  // 奇遇：合并了原来的寻宝、探险、奇遇、悟道、天灾（用户 2026-12-04 定）；内部分机缘 0.2083 与历险 0.7917（用户 2026-12-08 定：机缘先定 0.07、改 0.10，最后定为每次游历约 5%；0.2083 = 0.05 ÷（遇事 0.96 × 奇遇 0.25））
  encounter: {
    name: '奇遇',
    chance: 0.25,
    omen: '前方天地间似有异象，灵光隐隐，说不清是福是祸。',
    placeholder: placeholder('奇遇'),
    contents: [
      // 机缘：非交互，直接结算、不出事件卡（events/incident.ts）；运为 0 时不可用，此时奇遇 100% 是历险
      { id: 'fortune', name: '机缘', weight: 0.2083, card: false, available: hasLuck },
      // 历险：寻宝、探险、天灾合一，以后都是原创抉择长剧情，现在是占位（出事件卡和预兆，前去一探后显示占位结果）
      {
        id: 'adventure',
        name: '历险',
        weight: 0.7917,
        contents: [
          { id: 'treasure', name: '寻宝', weight: 0.475, omen: '山石间隐有宝光一闪而没，似有前人遗落之物。' },
          { id: 'explore', name: '探险', weight: 0.475, omen: '前方有一处人迹罕至的幽谷，雾气深处隐约传来异响。' },
          // 天灾：风险和收益都可能非常大，所以概率很低；沿用原规则不可避开（直接执行，叙事里先写预兆）
          { id: 'calamity', name: '天灾', weight: 0.05, avoidable: 'never', omen: '天色骤变，风雷隐隐，一场天地之威已近在眼前。' },
        ],
      },
    ],
  },
  // 任务：用户 2026-12-04 定，新增，先做成占位
  quest: {
    name: '任务',
    chance: 0.35,
    omen: '村口有人愁眉苦脸地四处张望，似在求助，想托人办一件事。',
    placeholder: placeholder('任务'),
    contents: [{ id: 'quest', name: '任务', weight: 1 }], // 待定义
  },
  // 宗门：原来的委托已经归入任务，这里只剩宗门本身
  sect: {
    name: '宗门',
    chance: 0.1,
    omen: '山道上有宗门弟子结伴路过，远处山门前似在招收新人。',
    placeholder: placeholder('宗门'),
    contents: [{ id: 'sect', name: '宗门', weight: 1 }], // 待定义
  },
  // 交易：内容就是来人（取代原来交易模块里的 TRADE.who），交易流程按抽到的内容决定来人（trade/data.ts 的 tradeWhoOfContent）。
  // 劫匪假扮、神秘商人各 0.1042 ≈ 每次游历 1.5% ÷（遇事 0.96 × 交易 0.15），普通行商吸收其余 0.7916（用户 2026-12-08 定，原来 0.90 / 0.05 / 0.05）。
  // 三项都标 secret：事件卡标题只写「【交易】」，不能让劫匪假扮的在标题上露馅；预兆也共用模块的。
  trade: {
    name: '交易',
    chance: 0.15,
    omen: '路旁有行商歇脚，摊上摆着些稀奇物件。',
    placeholder: placeholder('交易'),
    contents: [
      { id: 'merchant', name: '普通行商', weight: 0.7916, secret: true },
      { id: 'bandit', name: '劫匪假扮', weight: 0.1042, secret: true },
      { id: 'mystic', name: '神秘商人', weight: 0.1042, secret: true },
    ],
  },
  social: {
    name: '交际',
    chance: 0.1,
    omen: '前方有人在溪边烹茶，似在等人。',
    placeholder: placeholder('交际'),
    // 生人分四档（概率见 social/data.ts 的 SOCIAL.strangerWeights）；熟人权重 0：不参与抽取，是否遇到熟人由引擎入口
    // （social/events.ts）按好感和绑定地域掷，开发模式可以强制。都标 secret：事件卡标题只写「【交际】」。
    // 熟人下面的七项只用于开发模式强制：实际遇到哪一项也由引擎入口按好感和顺序掷（权重不起作用）。
    contents: [
      {
        id: 'stranger',
        name: '生人',
        weight: 1,
        secret: true,
        contents: [
          { id: 'choice', name: '策略选择', weight: SOCIAL.strangerWeights.choice, secret: true },
          { id: 'pass', name: '擦肩而过', weight: SOCIAL.strangerWeights.pass, secret: true },
          { id: 'nod', name: '点头之交', weight: SOCIAL.strangerWeights.nod, secret: true },
          { id: 'fight', name: '正与人交战', weight: SOCIAL.strangerWeights.fight, secret: true, omen: '前方传来金铁交击之声，似有人正在斗法。' },
        ],
      },
      {
        id: 'acquaintance',
        name: '熟人',
        weight: 0,
        secret: true,
        available: knows(() => true),
        contents: [
          { id: 'reunion', name: '叙旧', weight: 1, secret: true, available: knows((favor) => favor > SOCIAL.foeFavor) },
          { id: 'discuss', name: '论道', weight: 1, secret: true, available: knows((favor) => favor >= SOCIAL.discussFavor) },
          { id: 'gift', name: '赠与', weight: 1, secret: true, available: knows((favor) => favor >= SOCIAL.giftFavor) },
          { id: 'trade', name: '买卖与置换', weight: 1, secret: true, available: knows((favor) => favor >= SOCIAL.tradeFavor) },
          { id: 'clash', name: '正与人交战', weight: 1, secret: true, available: knows(() => true) },
          { id: 'provoke', name: '仇人挑衅', weight: 1, secret: true, available: knows((favor) => favor <= SOCIAL.foeFavor) },
          { id: 'ambush', name: '仇人偷袭', weight: 1, secret: true, avoidable: 'never', available: knows((favor) => favor <= SOCIAL.foeFavor) },
        ],
      },
    ],
  },
}

/** 按路径找到的一项内容，字段已经按「上一层 → 默认值」继承好 */
export interface ResolvedContent {
  /** 路径上每一层的定义（第一项是第二层的内容） */
  chain: EventContentDef[]
  /** 最后一层（路径指到的那项） */
  def: EventContentDef
  card: boolean
  avoidable: AvoidMode
  omen: string
}

/** 按路径（第二层起的内容 id）找内容并继承字段；路径不存在（或为空）返回 null */
export function resolveEventContent(type: EventType, path: readonly string[] | undefined): ResolvedContent | null {
  const mod = EVENT_TABLE[type]
  if (!mod || !path || path.length === 0) return null
  const chain: EventContentDef[] = []
  let list: EventContentDef[] | undefined = mod.contents
  for (const id of path) {
    const c: EventContentDef | undefined = list?.find((x) => x.id === id)
    if (!c) return null
    chain.push(c)
    list = c.contents
  }
  const pick = <K extends 'card' | 'avoidable' | 'omen'>(k: K): EventContentDef[K] | undefined => {
    for (let i = chain.length - 1; i >= 0; i--) if (chain[i]![k] !== undefined) return chain[i]![k]
    return undefined
  }
  return { chain, def: chain[chain.length - 1]!, card: pick('card') ?? true, avoidable: pick('avoidable') ?? 'always', omen: pick('omen') ?? mod.omen }
}

/** 某一层里可用的内容：权重大于 0、available 为真（没写就是可用） */
export function availableContentsOf(list: readonly EventContentDef[], game: GameState): EventContentDef[] {
  return list.filter((c) => c.weight > 0 && (c.available ? c.available(game) : true))
}

/**
 * 事件路径的名称（不带模块名），如「历险·寻宝」：某一层只有一项内容时不写这一层，secret 的不写。
 * 路径不存在时返回空字符串。
 */
export function contentPathTitle(type: EventType, path: readonly string[] | undefined): string {
  const r = resolveEventContent(type, path)
  if (!r) return ''
  const names: string[] = []
  let list = EVENT_TABLE[type].contents
  for (const c of r.chain) {
    if (list.length > 1 && !c.secret) names.push(c.name)
    list = c.contents ?? []
  }
  return names.join('·')
}

/** 事件卡标题，如「【奇遇·历险·寻宝】」「【任务】」「【交易】」；旧存档里没有路径的事件只写模块名 */
export function eventTitle(ev: { type: EventType; path?: readonly string[] }): string {
  const sub = contentPathTitle(ev.type, ev.path)
  return `【${EVENT_TABLE[ev.type].name}${sub ? `·${sub}` : ''}】`
}

/** 开发模式「强制内容」下拉框的一项：key 是「模块/内容/子内容」，label 是「历险·天灾」这类完整路径名称 */
export interface EventContentOption {
  key: string
  type: EventType
  path: string[]
  label: string
  /** 有子表的容器（强制它表示「子内容照常随机」） */
  container: boolean
}

/** 列出一个模块的全部内容（容器和它的子内容都列，容器表示「子内容随机」），按表里的顺序 */
export function listEventContents(type: EventType): EventContentOption[] {
  const out: EventContentOption[] = []
  const walk = (list: readonly EventContentDef[], path: string[], names: string[]) => {
    for (const c of list) {
      const p = [...path, c.id]
      const n = [...names, c.name]
      out.push({ key: [type, ...p].join('/'), type, path: p, label: n.join('·'), container: !!c.contents })
      if (c.contents) walk(c.contents, p, n)
    }
  }
  walk(EVENT_TABLE[type].contents, [], [])
  return out
}

/** 解析「模块/内容/子内容」形式的 key；不认识的返回 null */
export function parseEventContentKey(key: unknown): { type: EventType; path: string[] } | null {
  if (typeof key !== 'string') return null
  const [type, ...path] = key.split('/')
  if (!(EVENT_TYPES as readonly string[]).includes(type ?? '') || path.length === 0) return null
  return resolveEventContent(type as EventType, path) ? { type: type as EventType, path } : null
}

// ---- 奇遇·机缘与「运」【草稿，作者可改】 ----
//
// 机缘是奇遇里的一种内容（上面 EVENT_TABLE.encounter 的 fortune）：不需要主角选择，由 AI 自由发挥写成一段经历（提示词 prompts/incident.md）；
// 结果由代码定好：大部分是好事，少部分是小挫折。
// 人物属性「运」和它挂钩：运为 0 时机缘不可用；每触发一次降低运，按收获不同扣不同的运（见 INCIDENT_RESULTS 的 luckCost）。
// 机缘多久发生一次不看运，由两层表决定（奇遇 0.25 × 机缘 0.2083，每次游历约 5%）。
// 运靠修为精进（game/luck.ts）和机缘的「转运」结果增加；以后任务完成也会加运。运为 0 时靠修为精进恢复。运不计入战力。

export const INCIDENTS = {
  /** 好事·修为：当前小境界所需修为 × 此比例，算外部经验（可以越过临破） */
  expRatio: 0.1,
  /** 好事·突破：下次突破成功率加这么多，加进 buffs.breakthroughBonus */
  breakthroughBonus: 0.03,
  /** 好事·功法感悟：随机一部挂载中、未圆满的功法经验 +这么多；没有挂载的改成修为 */
  techniqueExp: 2,
  /** 好事·实物：品级比主角当前大境界高一个的概率（其余同大境界；超出创世时取创世） */
  itemHigherGradeChance: 0.05,
  /** 好事·属性淬炼：战力永久提升 当前大境界第一个小境界的基础值 × 此比例（至少 1） */
  powerBonusRatio: 0.01,
  /** 好事·悟道（加成高、概率低）：修为 + 当前小境界所需修为 × 此比例，算外部经验（可以越过临破）；用户 2026-12-08 定 */
  enlightenmentExpRatio: 0.5,
  /** 好事·悟道：下次突破成功率再加这么多，加进 buffs.breakthroughBonus；用户 2026-12-08 定 */
  enlightenmentBreakthroughBonus: 0.1,
  /** 小挫折·修为：损失当前小境界所需修为 × 此比例，最低到 0，不掉小境界 */
  expLossRatio: 0.05,
  /** 小挫折·耽搁：多花这么多年（走公共时间推进，会检查寿元和道境步时） */
  delayYears: 1,
  /** 好事·转运【草稿】：运加这么多（最高 LUCK.max）；运已满时这种结果改成修为 */
  luckGain: 10,
}

export type IncidentResult = 'exp' | 'luck' | 'breakthrough' | 'heal' | 'technique' | 'item' | 'attr' | 'enlightenment' | 'expLoss' | 'delay'

/** 一种结果的定义 */
export interface IncidentResultDef {
  kind: 'good' | 'bad'
  /** 在机缘里的占比：所有结果一起按权重抽一次（全部合计为 1，即权重就是这种结果在机缘里的绝对占比） */
  weight: number
  /**
   * 每触发一次扣多少运（最低扣到 LUCK.min）：不同收获扣不同的运。实物按品级分两档（同大境界 / 高一个大境界），其余是固定数。
   */
  luckCost: number | { sameGrade: number; higherGrade: number }
  /** 给 AI 的结果一句话；{n} {m} {name} {kind} 由代码填 */
  outcome: string
  /** 事件里的汇总文字（代码会在后面补上「（运 −N）」）；{n} {m} {name} {grade} {kind} 由代码填 */
  summary: string
}

/**
 * 机缘内部占比（用户 2026-12-08 定）：悟道 3%、小挫折 5%（修为稍损 2.5%、耽搁一年 2.5%），
 * 其余 92% 在其他好事之间分（修为 0.25、转运 0.08【草稿】、功法感悟 0.12、疗伤 0.08、突破 0.12、实物 0.2、属性淬炼 0.15，合计 1）。
 * 改占比：改下面 OTHER_GOOD_SHARE 和各项乘的比例即可，所有 weight 合计应为 1。
 */
const OTHER_GOOD_SHARE = 0.92

/** 每种结果：好坏、占比、扣运、给 AI 的结果一句话、事件里的汇总文字；作者可以直接改这张表 */
export const INCIDENT_RESULTS: Record<IncidentResult, IncidentResultDef> = {
  exp: { kind: 'good', weight: OTHER_GOOD_SHARE * 0.25, luckCost: 3, outcome: '偶有所悟，修为小涨', summary: '途中偶得机缘，修为 +{n}' },
  // 转运【草稿】：不扣运，运加 INCIDENTS.luckGain
  luck: { kind: 'good', weight: OTHER_GOOD_SHARE * 0.08, luckCost: 0, outcome: '时来运转，冥冥中气运渐起', summary: '时来运转，运 +{n}' },
  technique: { kind: 'good', weight: OTHER_GOOD_SHARE * 0.12, luckCost: 3, outcome: '对《{name}》忽有所悟', summary: '《{name}》感悟 +{n}' },
  heal: { kind: 'good', weight: OTHER_GOOD_SHARE * 0.08, luckCost: 2, outcome: '得一剂疗伤良方', summary: '得疗伤良方，疗伤 +1' },
  breakthrough: { kind: 'good', weight: OTHER_GOOD_SHARE * 0.12, luckCost: 4, outcome: '心境通透，于突破有益', summary: '心境通透，下次突破成功率 +{n}%' },
  item: {
    kind: 'good',
    weight: OTHER_GOOD_SHARE * 0.2,
    luckCost: { sameGrade: 6, higherGrade: 10 },
    outcome: '拾得一件「{name}」（{kind}）',
    summary: '途中拾得：{name}（{grade}·{kind}）', // 游历和赶路都会出（用户 2026-12-10：原「游历拾得」）
  },
  attr: { kind: 'good', weight: OTHER_GOOD_SHARE * 0.15, luckCost: 8, outcome: '筋骨淬炼，战力小有精进', summary: '机缘淬炼，战力 +{n}（永久）' },
  // 悟道：好事里加成高、概率低的一种（用户 2026-12-08 定）
  enlightenment: {
    kind: 'good',
    weight: 0.03,
    luckCost: 15,
    outcome: '豁然悟道，修为大进、心境通透',
    summary: '悟道：修为 +{n}，下次突破成功率 +{m}%',
  },
  expLoss: { kind: 'bad', weight: 0.025, luckCost: 1, outcome: '气机紊乱，修为稍损', summary: '途中气机紊乱，修为 -{n}' },
  delay: { kind: 'bad', weight: 0.025, luckCost: 1, outcome: '误入歧路，耽搁了时日', summary: '误入歧路，耽搁 {n} 年' },
}
