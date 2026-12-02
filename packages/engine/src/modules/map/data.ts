// 地图数据【草稿，作者可改】：由 Claude 拟定，改这里的词和数字即可，不用动其他文件。
//
// - MAP_SCALES：区域级别（0–16，和大境界序号对应）的名字与尺度。第 0 级是「地点」，第 k 级区域由若干个第 k−1 级区域组成。
// - MAP_TERRAINS / MAP_TERRAIN_GROUPS：地形灵感词。开局和细分时按级别抽，塞进提示词当灵感，让 AI 不总写同一种地貌。
// - MAP_INSPIRATIONS：最大一级区域的整体风貌灵感。
// - TRAVEL_EVENTS：游历事件的概率、类型权重、风险与收益推测的档位文字。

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
  { name: '地点', span: '村落、山谷、洞府、集镇等', naming: '寻常百姓叫得出口的朴素地名，像柳家村、后山、清水溪、老鸦坡、石桥镇、山神庙' },
  { name: '乡野', span: '方圆数十里', naming: '乡、里、镇一级的地名，像清河乡、白石镇、牛头山一带' },
  { name: '郡县', span: '方圆数百里', naming: '县、郡一级的地名，像临安县、青阳郡、安平县' },
  { name: '州府', span: '方圆数千里', naming: '州、府一级的地名，像云州、江陵府、北原州' },
  { name: '王朝疆域', span: '方圆数万里', naming: '国号或王朝名，一两个字加「国」「朝」，像周国、南楚、北燕' },
  { name: '大域', span: '横跨数国', naming: '地域总称，像中原、西荒、南疆、东海诸国' },
  { name: '一洲之地', span: '一整块洲陆', naming: '洲名，像东胜洲、北俱洲、南离洲' },
  { name: '大陆', span: '一整块大陆', naming: '大陆名，两三个字加「大陆」，像苍梧大陆' },
  { name: '四海八荒', span: '大陆与四海', naming: '海与荒的总称，像东海、北冥、西漠八荒' },
  { name: '一界', span: '一方世界', naming: '界名，像人间界、灵界、幽冥界' },
  { name: '诸界星域', span: '数界所在的星域', naming: '星域名，像紫微星域、天狼星域' },
  { name: '小千世界', span: '小千世界', naming: '世界名，简洁有力，像青冥界、赤霄界' },
  { name: '中千世界', span: '中千世界', naming: '世界名，简洁有力，可以略宏大' },
  { name: '大千世界', span: '大千世界', naming: '世界名，简洁有力，可以宏大' },
  { name: '诸天', span: '诸天', naming: '可以宏大，但仍要简洁' },
  { name: '万界', span: '万界', naming: '可以宏大，但仍要简洁' },
  { name: '混沌', span: '混沌', naming: '可以宏大，但仍要简洁' },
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
    levels: [4, 8],
    terrains: ['大泽', '沙海', '古战场', '废墟', '海域', '火山', '冰原', '群岛', '荒漠', '大河', '裂谷', '灵脉'],
  },
  {
    levels: [7, 12],
    terrains: ['魔渊', '仙山', '浮岛', '妖林', '死域', '天堑', '云海', '熔岩海', '雷泽', '幽冥', '龙脉', '剑冢', '天裂', '苍莽'],
  },
  {
    levels: [10, 16],
    terrains: ['星海', '虚空', '星域', '混沌海', '寂灭之地', '万界海', '道痕', '太虚', '虚空乱流', '因果之海'],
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
 * 游历（在某片最低一级区域里一直走，直到遇上第一件事为止）的数值【草稿】：
 * 每年遇事的概率 eventChancePerYear；一次游历最多 maxYears 年，都没遇事就以「游历多年，未遇奇事」结束。
 * 事件类型和可避免的比例沿用 TRAVEL_EVENTS。
 */
export const WANDER = { eventChancePerYear: 0.4, maxYears: 10 }

/**
 * 游历事件【草稿】
 *
 * 事件类型的概率、能不能避开、预兆文字都在事件表里（modules/events/data.ts 的 EVENT_TABLE）：
 * 战斗、交友、寻宝、探险、交易、委托、奇遇、宗门、悟道、天灾。现在只有战斗有实际内容，其余都是占位模块，触发后暂无内容
 * （只显示预兆文字，选了「前去一探」只追加一句占位结果，不花时间、不给奖励）；作者定义某个模块后再接入。
 * 这里只放：每次移动发生事件的概率、战斗「可避免」按 roll 时的不可避免比例，以及战斗事件的风险与收益推测档位。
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
  /** 每次移动发生事件的概率 */
  eventChance: 0.6,
  /** 事件不可避免的概率（只用于事件表里 avoidable 为 'roll' 的类型，目前是战斗） */
  unavoidableChance: 0.2,
  /** 推测偏差一档的概率 */
  estimateErrorChance: 0.25,

  /**
   * 风险档：按「主角战力 / 敌人战力」分档，ratio 不低于 minRatio 的最高一档。
   * 偏移（敌人比主角高几个小境界）另有下限：offset ≥ 2 至少「高」，offset ≥ 3 至少「极高」。
   */
  riskLevels: [
    { label: '低', hint: '林中气息平平，似是修为不及你之辈', minRatio: 1.3 },
    { label: '中', hint: '林中杀气隐隐，似是同阶修士', minRatio: 0.8 },
    { label: '高', hint: '前路隐有强横气息，对手恐怕高你一筹', minRatio: 0.45 },
    { label: '极高', hint: '一股令人胆寒的威压笼罩前路，远非你所能抗衡', minRatio: 0 },
  ],
  riskFloorByOffset: [
    { offset: 3, level: 3 },
    { offset: 2, level: 2 },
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
