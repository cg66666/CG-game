// 交际模块的数值（规则见 docs/social.md）。改这里的数字即可，不用动其他文件。
// 标【草稿】的由 Claude 拟定、作者可改；标日期的是作者定的。
// 本文件不引用任何运行时代码：事件表（modules/events/data.ts）会引用它，避免循环依赖。

export const SOCIAL = {
  /** 生人四档在内容表里的权重（作者 2026-12-22 定）：策略选择、擦肩而过、点头之交、正与人交战 */
  strangerWeights: { choice: 0.1, pass: 0.4, nod: 0.4, fight: 0.1 },
  /** 熟人相遇概率 = 基础 + |好感| × 每点增量，不超过上限（作者 2026-12-03 定） */
  meetBaseChance: 0.05,
  meetChancePerFavor: 0.0025,
  meetMaxChance: 0.2,

  /** 生人的大境界：同大境界 / 低一个 / 高一个的概率（跳过过渡境界，没有就取同境界）【草稿】 */
  realmDiff: { same: 0.7, lower: 0.15, higher: 0.15 },
  /** 生人当前小境界的修为：所需修为的 0 到此比例【草稿】 */
  cultivationMaxRatio: 0.9,
  /** 生人是女性的概率【草稿】 */
  femaleChance: 0.5,
  /** 隐藏天资（下标即 Talent）：修炼速度倍数与抽到的权重【草稿】 */
  talents: [
    { factor: 0.5, weight: 0.3 },
    { factor: 1, weight: 0.45 },
    { factor: 1.5, weight: 0.2 },
    { factor: 3, weight: 0.05 },
  ],
  /** 生人年龄 = 本境界寿元 × 此范围内的随机数【草稿】 */
  ageRatio: [0.15, 0.6] as const,
  /** 生人最小年龄【草稿】 */
  minAge: 16,
  /** 寿元不限的境界，算年龄、修炼速度、意外概率时按这个境界的寿元【草稿】 */
  endlessLifespanAs: 'jiashen',

  /** 抉择上策的好感【草稿】（作者 2026-12-22 未反对，下面两项同） */
  favorChoiceTop: 20,
  /** 抉择中策的好感范围（含两端）【草稿】 */
  favorChoiceMid: [10, 15] as const,
  /** 抉择下策的好感范围；对方高至少一个大境界时下策不结识【草稿】 */
  favorChoiceLow: [0, 5] as const,
  /** 点头之交的好感范围（作者 2026-12-22 定） */
  favorNod: [0, 10] as const,
  /** 叙旧一次增加的好感（作者 2026-12-03 定） */
  favorReunion: 1,

  /** 相助得胜的好感【草稿】 */
  favorHelpWin: 25,
  /** 相助但没打赢（落败或脱身）的好感【草稿】 */
  favorHelpFail: 10,
  /** 落井下石后放走他的好感【草稿】 */
  favorBetraySpare: -20,
  /** 落井下石没打赢的好感【草稿】 */
  favorBetrayFail: -20,
  /** 交手的另一方与此人同境界位置的概率（上下浮动至多 foeStageSpread 个小境界），其余高一个大境界【草稿】 */
  foeSameChance: 0.85,
  foeStageSpread: 1,
  /** 相助时此人出的力 = 他的战力 × 此比例（作者 2026-12-03 定） */
  allyPowerRatio: 0.7,
  /** 落井下石时对手（他）的战力比例【草稿】 */
  betrayPowerRatio: 0.7,

  /** 推演：打坐加历练，用寿元的这个比例修满本境界（天资 1 倍时）【草稿】 */
  cultivationLifeShare: 0.6,
  /** 推演：炼体境每年意外身死的概率；其他境界按寿元折算（× 炼体寿元 ÷ 本境界寿元）【草稿】 */
  accidentPerYear: 0.003,
  /** 推演：分段计算的段数上限（保险，正常远用不到）【草稿】 */
  maxSegments: 2_000,

  /** 游历 / 赶路结束时，对每个已死未知且在绑定地域内的熟人听到死讯的概率【草稿】 */
  hearDeathChance: 0.3,
  /** 绑定地域级别 = mapTierOf(此人大境界序号) + 此值【草稿】 */
  homeLevelAboveTier: 2,

  /** 每人保留的往来条数【草稿】 */
  deedLimit: 8,
  /** AI 生成相遇文字的超时（毫秒），超时用离线文案【草稿】 */
  generateTimeoutMs: 25_000,

  // ---- 二期：熟人相遇按下面的顺序判定，前面的中了就不看后面的（作者 2026-12-03 定） ----
  /** 任何熟人正与人交战的概率（作者 2026-12-03 定） */
  clashChance: 0.1,
  /** 好感 ≤ 此值为仇人：遇到必为挑衅或偷袭（作者 2026-12-03 定） */
  foeFavor: -60,
  /** 仇人是挑衅的概率，其余是偷袭【草稿】 */
  provokeChance: 0.6,
  /** 论道：好感门槛与概率（作者 2026-12-03 定） */
  discussFavor: 80,
  discussChance: 0.05,
  /** 论道所得 = 当前小境界所需修为 × 此比例（作者 2026-12-03 定） */
  discussExpRatio: 0.3,
  /** 赠与：好感门槛，概率 = 基础 + (好感 − 门槛) × 每点增量，不超过上限（作者 2026-12-03 定） */
  giftFavor: 40,
  giftBaseChance: 0.03,
  giftChancePerFavor: 0.002,
  giftMaxChance: 0.1,
  /** 买卖与置换：好感门槛与概率（作者 2026-12-03 定） */
  tradeFavor: 20,
  tradeChance: 0.25,

  // ---- 二期：熟人正与人交战（作者 2026-12-03 定） ----
  /** 好感 ≥ 此值算好友（≤ foeFavor 算仇人，其间算一般） */
  friendFavor: 20,
  /** 各走向的好感变化：好友 / 一般 / 仇人；相助没打赢也加【草稿】 */
  clashFavor: {
    help: { friend: 10, normal: 15, foe: 40 },
    watch: { friend: -5, normal: 0, foe: 0 },
    /** 落井下石：放走或没打赢 */
    betray: { friend: -60, normal: -30, foe: -10 },
  },
  /** 旁观且他输了时当场身亡的概率 */
  clashDeathChance: 0.3,

  // ---- 二期：仇人（作者 2026-12-03 定） ----
  /** 挑衅绕道扣运【草稿】 */
  provokeAvoidLuck: 5,
  /** 打赢挑衅 / 偷袭后放过他的好感 */
  favorFeudSpare: 20,

  // ---- 二期：同行（作者 2026-12-03 定） ----
  /** 好感 ≥ 此值可以邀其同行 */
  companionFavor: 60,
  /** 同行人数上限 */
  companionMax: 2,
  /** 同行者出的力 = 他的战力 × 此比例 */
  companionPowerRatio: 0.7,
  /** 每次游历 / 赶路结束时自行离开的概率 = 基础 × (1 − 好感 / 100)，不低于下限 */
  companionLeaveBase: 0.2,
  companionLeaveMin: 0.02,

  /** 被抢后放走（或抢夺时没打赢而脱身）的行商记入人脉时的好感（作者 2026-12-03 定） */
  favorMerchantFoe: -80,

  // ---- 三期（作者 2026-12-23 定） ----
  /** 主角修为比对方高时，每高一个小境界有效好感加这么多【草稿】 */
  favorPerStage: 5,
  /** 修为差加成的上限【草稿】 */
  favorLeadMax: 40,
  /** 主角高至少一个大境界时有效好感的下限（作者 2026-12-23 定） */
  favorMajorFloor: 60,
  /** 比主角低这么多个大境界及以上的人偶遇不到，只能寻访（作者 2026-12-23 定） */
  unreachableGap: 2,
  /** 寻访耗时 = 主角本境界寿元 × 此比例，至少 1 年【草稿】 */
  seekLifespanRatio: 0.01,

  // ---- 赠礼（主角送人，present.ts） ----
  /** 比值 = 物品估值 ÷ 对方当前大境界的平均身家；好感 += 1 + round(比值 × 此系数)，再夹到下面的上下限【草稿】 */
  presentFavorRatio: 20,
  presentFavorMin: 1,
  presentFavorMax: 15,
  /** 反应文字分档：好感增量达到第一个数是中档，达到第二个数是上档【草稿】 */
  presentReactionTiers: [5, 10] as const,
}
