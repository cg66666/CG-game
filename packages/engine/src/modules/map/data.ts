// 地图数据【草稿，作者可改】：由 Claude 拟定，改这里的词和数字即可，不用动其他文件。
//
// - MAP_SCALES：区域级别（0–16）的名字与尺度；主角可见连续三级，最低一级是「地图档位」t（= 非过渡境界的个数，天人、假神两个过渡境界不扩地图，见 tree.ts 的 mapTierOf）。第 0 级是「地点」，第 k 级区域由若干个第 k−1 级区域组成。
// - MAP_TERRAINS / MAP_TERRAIN_GROUPS：地形灵感词。开局和细分时按级别抽，塞进提示词当灵感，让 AI 不总写同一种地貌。
// - MAP_INSPIRATIONS：最大一级区域的整体风貌灵感。
// - TRAVEL_EVENTS：游历事件的概率、类型权重、风险与收益推测的档位文字。
// 下游依赖：改了 MAP_SCALES 的 name / span / naming，要重读交际提示词（social/prompts/*.md）并更新其 synced 指纹（见 social/sync.ts，单测会提示）。

export const MAX_MAP_LEVEL = 16

export interface MapScale {
  name: string
  /** 大致尺度，给人看的说明 */
  span: string
  /** 这一级地名的起名风格与示例，填进提示词；越低越朴素，越高才越宏大 */
  naming: string
}

/** 第 k 级区域的名字与尺度：0 地点（最小单位，可前往），第 k 级由若干个第 k−1 级组成 */
export const MAP_SCALES: readonly MapScale[] = [
  { name: '地点', span: '村落、集镇、山谷、洞府等可以前往的具体去处', naming: '寻常百姓叫得出口的朴素地名，像柳家村、后山、清水溪、老鸦坡、石桥镇、山神庙' },
  { name: '乡野', span: '方圆数十里', naming: '乡、里、镇一级的地名，像清河乡、白石镇、牛头山一带' },
  { name: '郡县', span: '一座城池与其辖地，方圆数百里', naming: '县、郡一级的地名，像临安县、青阳郡、安平县' },
  { name: '州府', span: '数郡之地，方圆数千里', naming: '州、府一级的地名，像云州、江陵府、北原州' },
  { name: '王朝', span: '一国疆域，方圆数万里', naming: '国号或王朝名，一两个字加「国」「朝」，像周国、南楚、北燕' },
  { name: '大域', span: '横跨数国的广袤地域', naming: '地域总称，像中原、西荒、南疆、东海诸国' },
  { name: '洲', span: '一整块洲陆，横跨数个大域', naming: '洲名，像东胜洲、北俱洲、南离洲；名字简洁，不堆砌辞藻' },
  { name: '一界', span: '一整颗星球：诸洲四海，天穹之上有浮空岛，地底有幽深地脉', naming: '界名，两三个字加「界」，像人间界、青玄界、苍梧界；名字简洁，不堆砌辞藻' },
  { name: '天外', span: '一颗大日和环绕它的诸星：荒星、冰星、陨石带、上古战场遗骸', naming: '以那颗大日或星空景象为名，像赤阳天外、紫微天外；名字简洁，不堆砌辞藻' },
  { name: '星域', span: '数十上百颗大日汇聚之地，有修士星城、被宗门占据的星辰', naming: '星域名，像天狼星域、玄武星域；名字简洁，不堆砌辞藻' },
  { name: '星河', span: '亿万星辰汇成的一条星河，横亘星空，有星河古道相连', naming: '星河名，像银汉、落霞星河；名字简洁，不堆砌辞藻' },
  { name: '寰宇', span: '无数星河组成的一方宇宙，边际是一道虚空壁垒', naming: '寰宇名，像太初寰宇、玄黄寰宇；名字简洁，不堆砌辞藻' },
  { name: '上界', span: '寰宇之上的广阔大世界：大地无垠、灵气浓郁百倍，一方方寰宇像岛屿悬在它的天穹之下', naming: '上界名，像太玄上界、紫霄上界；名字简洁，不堆砌辞藻' },
  { name: '神域', span: '诸多上界环绕的神明疆域：神山、神国、神河，强者在此开辟道场', naming: '神域名，像东极神域、玄天神域；名字简洁，不堆砌辞藻' },
  { name: '古界', span: '太古遗落的大界群：神魔战场、崩碎的古天、沉睡的古老存在', naming: '古界名，带太古苍凉之感，像太古葬天界、荒古界；名字简洁，不堆砌辞藻' },
  { name: '诸天', span: '一重重天叠成的诸天，每一重天都是一片无垠天地', naming: '诸天之名，像九霄诸天；名字简洁，不堆砌辞藻' },
  { name: '混沌海', span: '诸天之外无边的混沌之海，诸天像岛屿一样浮沉，深处藏着开天辟地的原初之物', naming: '可以宏大，但仍要简洁，像鸿蒙混沌海；名字简洁，不堆砌辞藻' },
]

/** 第 level 级地名的起名风格 */
export function namingOf(level: number): string {
  return MAP_SCALES[level]?.naming ?? '简洁朴素的地名'
}

/** 每个区域的格子数范围（含两端，随机） */
export const MAP_CELL_COUNT: readonly [number, number] = [6, 8]

/**
 * 地形灵感词，按区域级别分组：levels 是适用的区域级别范围（含两端），相邻两组有重叠。
 * 区域级别 k 的格子从 levels 覆盖 k 的各组里抽，越往上越宏大。
 */
export const MAP_TERRAIN_GROUPS: readonly { levels: readonly [number, number]; terrains: readonly string[] }[] = [
  {
    // 乡野里的地点：寻常去处
    levels: [1, 1],
    terrains: ['村落', '集镇', '田野', '山坡', '小溪', '竹林', '松林', '荒坡', '山洞', '渡口', '山神庙', '矿坑', '驿站', '果园', '水塘', '石桥', '猎户营地', '药圃'],
  },
  {
    levels: [2, 4],
    terrains: ['群山', '丘陵', '平原', '河谷', '湖泊', '密林', '沼泽', '草原', '海岸', '峡谷', '雪岭', '荒原', '竹海', '溶洞'],
  },
  {
    levels: [4, 7],
    terrains: ['大泽', '沙海', '古战场', '废墟', '海域', '火山', '冰原', '群岛', '荒漠', '大河', '裂谷', '灵脉'],
  },
  {
    levels: [5, 7],
    terrains: ['魔渊', '仙山', '浮岛', '妖林', '死域', '天堑', '云海', '熔岩海', '雷泽', '幽冥', '龙脉', '剑冢', '天裂', '苍莽'],
  },
  {
    levels: [8, 10],
    terrains: ['荒星', '冰星', '陨石带', '星城', '星辰古道', '上古战场遗骸', '星云', '星尘带', '虚空乱流', '星辰坟场', '死星'],
  },
  {
    levels: [11, 13],
    terrains: ['虚空壁垒', '无垠大地', '神山', '神国', '神河', '浮空大陆', '道场', '灵海', '天柱'],
  },
  {
    levels: [13, 16],
    terrains: ['神魔战场', '崩碎古天', '太古遗迹', '重天', '天梯', '混沌气海', '原初之地', '鸿蒙紫气'],
  },
]

/** 全部地形灵感词（去重） */
export const MAP_TERRAINS: readonly string[] = [...new Set(MAP_TERRAIN_GROUPS.flatMap((g) => g.terrains))]

/** 整体风貌灵感：开局生成最大一级区域时抽一个 */
export const MAP_INSPIRATIONS: readonly string[] = [
  '群山环抱、宗门林立',
  '蛮荒未开、妖兽横行',
  '河网密布、水族与舟楫并存',
  '古战场遗迹遍地、阴煞不散',
  '王朝更迭、烽烟未息',
  '大漠孤烟、绿洲星罗棋布',
  '雪原万里、冰宫隐于风雪',
  '灵脉纵横、世家盘踞',
  '海岛散落、海盗与散修混居',
  '仙魔遗迹交错、秘境频现',
  '妖族与人族杂居、界限模糊',
  '荒废的上古大阵笼罩，灵气时盛时衰',
]

/** 区域级别 k 可用的地形灵感词 */
export function terrainsForLevel(level: number): string[] {
  const list = MAP_TERRAIN_GROUPS.filter((g) => level >= g.levels[0] && level <= g.levels[1]).flatMap((g) => g.terrains)
  return list.length > 0 ? [...new Set(list)] : [...MAP_TERRAINS]
}

/** 占位名（还没拿到 AI 的名字时用） */
export const PLACEHOLDER = {
  region: '无名之地',
  /** 格子占位名 = 前缀 + 序号（一、二、三……） */
  cellPrefix: '无名之地·',
  ordinals: ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'],
  description: '',
}

/** 生成地图时 AI 批次的并发上限（开局先 1 次 world，再每个最高一级格子 1 次 subtree，这些并发跑） */
export const MAP_GEN = { concurrency: 4 }

/** 详细描述（懒加载）失败后的自动重试【草稿】：距上次失败超过 retryAfterMs 才重试，失败满 maxFailures 次停下，等玩家手动重试 */
export const MAP_DETAIL_RETRY = { retryAfterMs: 15_000, maxFailures: 3 }

/**
 * 游历（在某片最低一级区域里一直走，直到遇上第一件事为止）的数值【草稿，作者可改】（用户 2026-12-08 定）：
 * - 每步仍是 1 年，时间只精确到年；一次游历只触发一件事（用户 2026-12-04 定），遇到就停；不再单独掷机缘——机缘是奇遇的一种内容，
 *   正式事件按两层表先掷模块、再在模块里抽内容时才抽到（运为 0 时机缘不可用，奇遇全是历险；某模块内容全不可用时这一年按无事处理继续游历）。
 * - 上限 maxYears = max(1, round(当前境界寿元 × lifespanRatio))；寿元不限的境界（神境及以上）沿用假神境的寿元。按当前境界的寿元算，不是剩余寿命。
 * - 每年遇事概率随上限调整：p = 1 − noEventChance^(1/maxYears)，使「走到上限都没遇事」的概率恰为 noEventChance（4%；用户 2026-12-08 先定 1%，后提到 4%）。
 * - 都没遇事就以「游历多年，未遇奇事」结束。公式见 wander.ts 的 wanderMaxYears / wanderEventChancePerYear / wanderMeanYears。
 * 事件类型和可避免的比例沿用 TRAVEL_EVENTS。赶路（前往某地）等同于游历（用户 2026-12-08 定）：每次移动遇事的概率同样是 1 − noEventChance（见下面的 travelEventChance）；赶路的每格年数不受这里影响。
 */
export const WANDER = {
  /** 上限年数占当前境界寿元的比例 */
  lifespanRatio: 0.02,
  /** 走满上限都没遇事的概率（0 = 每年必遇事，1 = 永不遇事） */
  noEventChance: 0.04,
}

/** 赶路（前往某地）每次移动遇事的概率：等同于游历，没遇事的概率同为 WANDER.noEventChance（用户 2026-12-08 定，原来是固定 0.6） */
export function travelEventChance(): number {
  return Math.min(1, Math.max(0, 1 - WANDER.noEventChance))
}

/**
 * 游历事件【草稿】
 *
 * 模块和内容的概率、能不能避开、预兆文字都在两层表里（modules/events/data.ts 的 EVENT_TABLE，用户 2026-12-08 定）：
 * 第一层是战斗、奇遇、任务、宗门、交易、交际，第二层起是各模块的内容（如奇遇 → 机缘 / 历险 → 寻宝、探险、天灾）。
 * 现在战斗、交易、机缘有实际内容，历险、任务、宗门、交际是占位（只显示预兆文字，选了「前去一探」只追加一句占位结果，不花时间、不给奖励）。
 * 这里只放：战斗「可避免」按 roll 时的不可避免比例（每次移动遇事的概率见上面的 travelEventChance，等同于游历），以及战斗事件的风险与收益推测档位。
 */
export const TRAVEL_EVENTS = {
  /**
   * 路程：每走「一格」花的年数，按大境界序号查表（修为高了移动也快，所以几乎不随境界变化）。取 maxOrder 不小于主角大境界序号的第一档。
   * 「一格」= 最低一级相邻格子中心的平均间距；年数 = max(1, round(两地直线距离 / 一格 × 每格年数))。
   */
  yearsPerHop: [
    { maxOrder: 5, years: 1 }, // 炼体 – 融天
    { maxOrder: 11, years: 2 }, // 化天 – 假神
    { maxOrder: 16, years: 3 }, // 神境 – 创世
  ],
  /** 游历的保底经验 = 打坐速度 × 此比例 × 路程年数，和打坐一样最多涨到临破线（轮回境及以上打坐速度为 0，没有保底） */
  meditationRatio: 0.5,
  /** 事件不可避免的概率（只用于事件表里 avoidable 为 'roll' 的类型，目前是战斗；用户 2026-12-04 定：25% 的场次开场不能避开） */
  unavoidableChance: 0.25,
  /** 推测偏差一档的概率 */
  estimateErrorChance: 0.25,

  /**
   * 风险档：按「战力对比胜率」p（含大境界除法，不含抉择和宝物加成，可以 ≥ 1）分档，p 不低于 minChance 的最高一档。
   * p ≥ 1 的战斗会直接写成胜利的故事，所以是「无」。
   */
  riskLevels: [
    { label: '无', hint: '气息微弱，不是你一合之敌', minChance: 1 },
    { label: '低', hint: '林中气息平平，似是修为不及你之辈', minChance: 0.6 },
    { label: '中', hint: '林中杀气隐隐，似是同阶修士', minChance: 0.35 },
    { label: '高', hint: '前路隐有强横气息，对手恐怕高你一筹', minChance: 0.15 },
    { label: '极高', hint: '一股令人胆寒的威压笼罩前路，远非你所能抗衡', minChance: 0 },
  ],

  /** 收益档：按偏移（≤ 0 寻常，1 可观，≥ 2 丰厚）定基础档，有战利品再升一档 */
  rewardLevels: [
    { label: '寻常', hint: '多半只是寻常的收获' },
    { label: '可观', hint: '或许能有不小的收获' },
    { label: '丰厚', hint: '若能得手，收获不菲' },
  ],
  rewardByOffset: [
    { offset: 2, level: 2 },
    { offset: 1, level: 1 },
  ],
  lootBump: 1,
  lootHint: '隐有宝光',
} as const
