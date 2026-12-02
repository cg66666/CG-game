// 游历事件类型表【草稿，作者可改】：游历遇事时先按这张表掷出类型，每种类型的概率、能不能避开、预兆文字、占位结果文字都在这里。
//
// 现在只有战斗有实际内容，其余都是占位模块：触发后只显示预兆文字，选了「前去一探」只往叙事里追加占位结果文字，不花时间、不给奖励。
// 作者定义某个模块后，在 engine 侧的 ENGINE_EVENT_HANDLERS（events/index.ts）和前端的 EVENT_RUNNERS（apps/web/src/events/）里接入即可。

export const EVENT_TYPES = ['combat', 'social', 'treasure', 'explore', 'trade', 'quest', 'encounter', 'sect', 'enlightenment', 'calamity'] as const

export type EventType = (typeof EVENT_TYPES)[number]

/**
 * 能不能避开：
 * - always：一定可避免（出现事件卡，玩家选「前去一探」或「绕道而行」）；
 * - never：一定不可避免（直接执行）；
 * - roll：按 TRAVEL_EVENTS.unavoidableChance 掷骰（战斗沿用现有规则）。
 */
export type AvoidMode = 'always' | 'never' | 'roll'

export interface EventTypeDef {
  /** 名称，事件卡上写作「【交友】」 */
  name: string
  /** 概率（所有类型合计为 1） */
  chance: number
  avoidable: AvoidMode
  /** 预兆文字（事件卡上显示）；战斗没有，事件卡显示风险和收益推测 */
  omen: string
  /** 占位结果文字：模块还没接入时，选了「前去一探」（或不可避免）后追加到叙事里 */
  placeholder: string
}

const placeholder = (name: string) => `（${name}模块尚未接入，此事暂且略过）`

export const EVENT_TABLE: Record<EventType, EventTypeDef> = {
  combat: { name: '战斗', chance: 0.25, avoidable: 'roll', omen: '', placeholder: placeholder('战斗') },
  social: { name: '交友', chance: 0.12, avoidable: 'always', omen: '前方有人在溪边烹茶，似在等人。', placeholder: placeholder('交友') },
  treasure: { name: '寻宝', chance: 0.12, avoidable: 'always', omen: '草丛间隐隐有灵光闪动。', placeholder: placeholder('寻宝') },
  explore: { name: '探险', chance: 0.1, avoidable: 'always', omen: '山壁上露出一道幽深的裂隙，似有洞府。', placeholder: placeholder('探险') },
  trade: { name: '交易', chance: 0.1, avoidable: 'always', omen: '路旁有行商歇脚，摊上摆着些稀奇物件。', placeholder: placeholder('交易') },
  quest: { name: '委托', chance: 0.09, avoidable: 'always', omen: '村口有人愁眉苦脸地四处张望，似在求助。', placeholder: placeholder('委托') },
  encounter: { name: '奇遇', chance: 0.06, avoidable: 'always', omen: '林间传来若有若无的琴音。', placeholder: placeholder('奇遇') },
  sect: { name: '宗门', chance: 0.06, avoidable: 'always', omen: '山道上有宗门弟子张贴告示。', placeholder: placeholder('宗门') },
  enlightenment: { name: '悟道', chance: 0.05, avoidable: 'always', omen: '云海翻涌，天地间似有某种韵律。', placeholder: placeholder('悟道') },
  calamity: { name: '天灾', chance: 0.05, avoidable: 'never', omen: '天色骤变，狂风卷着砂石扑面而来。', placeholder: placeholder('天灾') },
}

// ---- 游历中的非交互小事件与「运」【草稿，作者可改】 ----
//
// 游历逐年有几率发生一件不需要主角选择的小事，由 AI 自由发挥写成一段经历（提示词 prompts/incident.md）；结果由代码定好：大部分是好事，少部分是小挫折。
// 人物属性「运」和它挂钩：运越高越容易发生；每触发一次降低运，按收获不同扣不同的运（见 INCIDENT_RESULTS 的 luckCost）。运以后怎么提升，作者再补充。运不计入战力。

export const INCIDENTS = {
  /** 运为 50 时，游历每年触发非交互小事件的概率；实际概率 = clamp(baseChancePerYear × 运 / 50, 0, maxChancePerYear)，运为 0 时不再触发 */
  baseChancePerYear: 0.25,
  maxChancePerYear: 0.5,
  /** 好事的比例（其余是小挫折）；好事和小挫折里各结果的权重、扣运都在 INCIDENT_RESULTS */
  goodRatio: 0.8,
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
  /** 小挫折·修为：损失当前小境界所需修为 × 此比例，最低到 0，不掉小境界 */
  expLossRatio: 0.05,
  /** 小挫折·耽搁：多花这么多年（走公共时间推进，会检查寿元和道境步时） */
  delayYears: 1,
}

export type IncidentResult = 'exp' | 'breakthrough' | 'heal' | 'technique' | 'item' | 'attr' | 'expLoss' | 'delay'

/** 一种结果的定义 */
export interface IncidentResultDef {
  kind: 'good' | 'bad'
  /** 权重：好事、小挫折各自在内部按权重抽（权重不必合计为 1） */
  weight: number
  /**
   * 每触发一次扣多少运（最低扣到 LUCK.min）：不同收获扣不同的运。实物按品级分两档（同大境界 / 高一个大境界），其余是固定数。
   */
  luckCost: number | { sameGrade: number; higherGrade: number }
  /** 给 AI 的结果一句话；{n} {name} {kind} 由代码填 */
  outcome: string
  /** 事件里的汇总文字（代码会在后面补上「（运 −N）」）；{n} {name} {grade} {kind} 由代码填 */
  summary: string
}

/** 每种结果：好坏、权重、扣运、给 AI 的结果一句话、事件里的汇总文字；作者可以直接改这张表 */
export const INCIDENT_RESULTS: Record<IncidentResult, IncidentResultDef> = {
  exp: { kind: 'good', weight: 0.33, luckCost: 3, outcome: '偶有所悟，修为小涨', summary: '途中偶得机缘，修为 +{n}' },
  technique: { kind: 'good', weight: 0.12, luckCost: 3, outcome: '对《{name}》忽有所悟', summary: '《{name}》感悟 +{n}' },
  heal: { kind: 'good', weight: 0.08, luckCost: 2, outcome: '得一剂疗伤良方', summary: '得疗伤良方，疗伤 +1' },
  breakthrough: { kind: 'good', weight: 0.12, luckCost: 4, outcome: '心境通透，于突破有益', summary: '心境通透，下次突破成功率 +{n}%' },
  item: {
    kind: 'good',
    weight: 0.2,
    luckCost: { sameGrade: 6, higherGrade: 10 },
    outcome: '拾得一件「{name}」（{kind}）',
    summary: '游历拾得：{name}（{grade}·{kind}）',
  },
  attr: { kind: 'good', weight: 0.15, luckCost: 8, outcome: '筋骨淬炼，战力小有精进', summary: '机缘淬炼，战力 +{n}（永久）' },
  expLoss: { kind: 'bad', weight: 0.5, luckCost: 1, outcome: '气机紊乱，修为稍损', summary: '途中气机紊乱，修为 -{n}' },
  delay: { kind: 'bad', weight: 0.5, luckCost: 1, outcome: '误入歧路，耽搁了时日', summary: '误入歧路，耽搁 {n} 年' },
}
