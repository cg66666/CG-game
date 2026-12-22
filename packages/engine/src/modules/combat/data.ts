// 战斗数据【草稿】：由 Claude 拟定，作者可改。改这里的词和数字即可，不用动其他文件。
//
// - 词库：每场战斗用种子随机数从里面抽一个，塞进「生成敌人」的提示词当灵感，让 AI 不总写同一类敌人。
// - COMBAT：战斗数值，字段含义见各行注释。

export const ENEMY_KINDS = ['妖兽', '魔修', '散修', '傀儡', '邪灵', '古尸', '异虫', '剑修', '体修', '阵法师', '药人', '山精'] as const

export const TERRAINS = ['山林', '古墓', '荒原', '雪岭', '沼泽', '废城', '海岛', '峡谷', '溶洞', '古战场', '竹海', '荒漠'] as const

export const ELEMENTS = ['金', '木', '水', '火', '土', '风', '雷', '冰', '毒', '幻'] as const

/** 对手相对主角的强弱（按小境界偏移分档） */
export type Tier = 'weaker' | 'equal' | 'stronger' | 'muchStronger'

export const TIER_LABELS: Record<Tier, string> = { weaker: '弱于', equal: '相当于', stronger: '强于', muchStronger: '远强于' }

/** 偏移（敌人比主角高几个小境界，负数为低）→ 强弱档：小于 0 弱于，等于 0 相当于，1 强于，2 及以上远强于 */
export function tierOfOffset(offset: number): Tier {
  if (offset < 0) return 'weaker'
  if (offset === 0) return 'equal'
  return offset === 1 ? 'stronger' : 'muchStronger'
}

/** 评级的名字 */
export const RATING_LABELS: Record<number, string> = { 4: '上策', 3: '中策', 2: '下策', 1: '败招' }

export const COMBAT = {
  /** 一场里插入 0 / 1 / 2 次抉择的概率（用户 2026-12-04 定：每场战斗都要有抉择，0 次的权重为 0，1 次 0.7、2 次 0.3；战力碾压的战斗也照此安排） */
  choiceCountWeights: [0, 0.7, 0.3],
  /** 每次抉择是限时的概率 */
  timedChance: 0.5,
  /** 限时抉择的秒数 */
  timeLimitSeconds: 30,
  /**
   * 敌人比主角高几个小境界（负数为低）的概率；可以跨进相邻的大境界，到顶或到底就停住。
   * 胜率由主角战力与敌人战力的比值决定（见 modules/realm/attributes.ts 的 winChanceByPower：基础胜率 0.5 × r，大境界不同时再做除法（除以 3^|d|）），不再按强弱查表。
   */
  offsetWeights: [
    { offset: -1, weight: 0.25 },
    { offset: 0, weight: 0.4 },
    { offset: 1, weight: 0.2 },
    { offset: 2, weight: 0.1 },
    { offset: 3, weight: 0.05 },
  ],
  /**
   * 抉择对胜率的修正：胜率 = clamp(战力胜率 + 各次抉择的评级加成之和 + combatWin 加成, minWinChance, maxWinChance)；
   * 对方高 n 个大境界时，正向的评级加成（上策、中策）也除以 3^n，负向的（下策、败招）不除；战力对比胜率 ≥ 1 时直接判胜（抉择照常出现，只影响叙事和复盘；用户 2026-12-04 定每场都有抉择）。
   * 评级：4 上策、3 中策、2 下策、1 败招。
   */
  ratingBonus: { 4: 0.15, 3: 0.05, 2: -0.1, 1: -0.25 } as Record<number, number>,
  minWinChance: 0.05,
  /**
   * 逃跑（草稿）：战斗结果里有「成功逃遁」，出现方式两种——
   * 玩家在抉择时主动选「设法脱身」：成功率 = clamp(activeBase + 运 / 250, activeMin, activeMax)（运 50 时 60%），成功则战斗立刻结束，失败按选了评级最低的选项处理；
   * 最终掷骰输了以后自动逃掉：几率 = clamp(运 × autoOnLossPerLuck, 0, autoOnLossMax)（运 50 时 25%）。
   * 逃跑成功（不论主动还是自动）没有修为、没有战利品、不扣修为、不养伤，只扣运 luckCost（最低到 0）；和胜利、落败一样，战斗本身不耗时（yearsPerBattle 为 0）。
   */
  escape: {
    activeBase: 0.4,
    activeMin: 0.2,
    activeMax: 0.9,
    autoOnLossPerLuck: 1 / 200,
    autoOnLossMax: 0.5,
    luckCost: 5,
  },
  /** 胜率上限（草稿）：原来是 0.95，现在战力碾压时可以到 100% */
  maxWinChance: 1,
  /**
   * 战利品的品级（品级就是境界）：offset 是相对主角当前大境界往上数几个大境界（超出创世取创世），
   * chance 是掷到这一档的概率。只会得到品级不低于主角当前大境界的物品；判定时从最高的一档往下累加，都没落入就没有战利品。
   */
  lootGradeChances: [
    { offset: 0, chance: 0.25 },
    { offset: 1, chance: 0.03 },
    { offset: 2, chance: 0.01 },
    { offset: 3, chance: 0.001 },
  ],
  /** 胜利经验 = 当前小境界所需修为 × 比例（按敌人偏移，超出表的取最近一档）× 随机(0.8–1.2) */
  rewardRatios: [
    { offset: -1, ratio: 0.1 },
    { offset: 0, ratio: 0.2 },
    { offset: 1, ratio: 0.35 },
    { offset: 2, ratio: 0.5 },
    { offset: 3, ratio: 0.7 },
  ],
  /** 落败损失修为 = 当前小境界所需修为 × 此比例，最低到 0，不掉小境界 */
  defeatLossRatio: 0.2,
  /** 养伤年数 = 寿元 × 此比例，至少 1 年 */
  injuryLifespanRatio: 0.02,
  /** 寿命无限的境界养伤年数 */
  injuryYearsInfinite: 1000,
  /** 战斗本身花的年数（草稿）：现在是 0，战斗基本不耗时，胜利、逃遁、落败都不因为战斗本身推进时间；落败的养伤年数（injuryLifespanRatio）是落败的惩罚，另算 */
  yearsPerBattle: 0,
}

/** 某个偏移对应的胜利经验比例：超出表的取最近一档 */
export function rewardRatioFor(offset: number): number {
  const list = COMBAT.rewardRatios
  const clamped = Math.min(list[list.length - 1]!.offset, Math.max(list[0]!.offset, offset))
  return list.find((r) => r.offset === clamped)?.ratio ?? list[list.length - 1]!.ratio
}
