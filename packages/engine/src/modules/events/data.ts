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
// 人物属性「运」和它挂钩：运越高越容易发生；每触发一次降低运（不论好坏）。运以后怎么提升，作者再补充。运不计入战力。

export const INCIDENTS = {
  /** 运为 50 时，游历每年触发非交互小事件的概率；实际概率 = clamp(baseChancePerYear × 运 / 50, 0, maxChancePerYear)，运为 0 时不再触发 */
  baseChancePerYear: 0.25,
  maxChancePerYear: 0.5,
  /** 每触发一次，运减多少（不论好坏），最低到 LUCK.min */
  luckCostPerIncident: 3,
  /** 好事的比例 */
  goodRatio: 0.8,
  goodWeights: { exp: 0.45, breakthrough: 0.2, heal: 0.15, technique: 0.2 },
  badWeights: { expLoss: 0.5, delay: 0.5 },
  /** 好事·修为：当前小境界所需修为 × 此比例，算外部经验（可以越过临破） */
  expRatio: 0.1,
  /** 好事·突破：下次突破成功率加这么多，加进 buffs.breakthroughBonus */
  breakthroughBonus: 0.03,
  /** 好事·功法感悟：随机一部挂载中、未圆满的功法经验 +这么多；没有挂载的改成修为 */
  techniqueExp: 2,
  /** 小挫折·修为：损失当前小境界所需修为 × 此比例，最低到 0，不掉小境界 */
  expLossRatio: 0.05,
  /** 小挫折·耽搁：多花这么多年（走公共时间推进，会检查寿元和道境步时） */
  delayYears: 1,
}

export type IncidentResult = 'exp' | 'breakthrough' | 'heal' | 'technique' | 'expLoss' | 'delay'

/** 每种结果：好坏、给 AI 的结果一句话（outcome）、事件里的汇总文字；{n} {name} 由代码填 */
export const INCIDENT_RESULTS: Record<IncidentResult, { kind: 'good' | 'bad'; outcome: string; summary: string }> = {
  exp: { kind: 'good', outcome: '偶有所悟，修为小涨', summary: '途中偶得机缘，修为 +{n}' },
  breakthrough: { kind: 'good', outcome: '心境通透，于突破有益', summary: '心境通透，下次突破成功率 +{n}%' },
  heal: { kind: 'good', outcome: '得一剂疗伤良方', summary: '得疗伤良方，疗伤 +1' },
  technique: { kind: 'good', outcome: '对《{name}》忽有所悟', summary: '《{name}》感悟 +{n}' },
  expLoss: { kind: 'bad', outcome: '气机紊乱，修为稍损', summary: '途中气机紊乱，修为 -{n}' },
  delay: { kind: 'bad', outcome: '误入歧路，耽搁了时日', summary: '误入歧路，耽搁 {n} 年' },
}
