// 境界数值【草稿】：由 Claude 拟定，等作者修改。改这里的数字即可，不用动其他文件。
//
// 字段说明：
// - lifespan：该境界的寿元上限（年）；null 表示寿命无限
// - cultivation：每个小境界需要积累的修为。有小境界时一项对应一个小境界；没有小境界时只有一项，表示整个大境界
// - cultivationPerStep：仅道境使用，每一步需要的修为（步数由所修之道的强度决定）
// - stepTimeLimitYears：仅道境使用，每一步的时间限制（年），超时即死
// - meditationPerYear：打坐每年获得的修为
// - breakthroughRate：从本境界突破到下一个大境界的基础成功率（0–1）；最后一个境界为 null
// - maxRate：服用丹药加成后，突破成功率最多能到多少；最后一个境界为 null
//
// 规则：
// - 打坐卡每个小境界：修为达到当前小境界需求的 VERGE_RATIO（默认 60%）就进入「临破」状态，
//   临破时打坐不再增加修为，剩下的经验只能从外部取得（战斗、奇遇等）。所以只靠打坐，大小境界都突破不了。
//   另外每个有寿元上限的境界，「打坐速度 × 寿元」都小于该境界所需的总修为，单测会检查这两条。
// - 打坐速度（用户 2026-12-09 定，数值草稿）：「一辈子都在打坐能攒到本境界总修为的比例」随寿元递减，
//   按 log10(寿元) 线性从炼体 30% 降到苍穹 5%（炼体寿元 2026-12-10 改为 150 后按 30% 重算为每年 24；星辰 26.8%、日月 23.2%、天人 21.2%、融天 18.5%、化天 15.3%、通天 11.8%、踏天 8.5%），
//   速度 = 比例 × 本境界总修为 ÷ 寿元，取最接近的偶数（使游历保底经验 = 速度 × 0.5 为整数）。原来各境界都约 50%。游历的保底经验是打坐速度 × TRAVEL_EVENTS.meditationRatio（0.5），跟着一起降。
// - 轮回境及以上无法靠打坐增加修为（打坐速度为 0），经验全部来自外部。
// - 外部经验补满后，大境界内的小境界自动晋升（多出的经验带到下一个小境界）；
//   最后一个小境界补满后为「待突破」，经验不再累积，等待按成功率突破大境界。
// - 小境界：炼体九境、日月的月境日境、道境的动态步数之外，其余境界都分初期、中期、后期、巅峰、圆满五段，
//   修为按 12% / 15% / 19% / 24% / 30% 拆分该境界的总量。
// - 丹药加成直接加到基础成功率上，但不超过 maxRate。
// - 突破大境界失败不会死，而是掉境界：按 failDrop 掉几个小境界（只在本大境界内掉，最低到第一个小境界），修为清零。
//   境界越高掉得越多。
// - 例外：道境一步错即死，死后回档到神境初期（修为清零）。
// - 寿元耗尽即坐化，游戏结束。
// - 同一大境界内的小境界修为满了就自动晋升，不掷成功率；只有跨大境界时才按成功率判定。

/** 临破线：修为达到当前小境界需求的这个比例即进入临破，打坐不再增加修为。必须小于 1 */
export const VERGE_RATIO = 0.6

export interface RealmNumbers {
  lifespan: number | null
  cultivation: number[]
  cultivationPerStep?: number
  stepTimeLimitYears?: number
  meditationPerYear: number
  /** 突破大境界失败后掉几个小境界（只在本大境界内掉，最低到第一个小境界）；道境和创世为 null */
  failDrop: number | null
  breakthroughRate: number | null
  maxRate: number | null
}

export const REALM_NUMBERS: Record<string, RealmNumbers> = {
  lianti: {
    lifespan: 150, // 用户 2026-12-10 由 100 改为 150
    cultivation: [100, 160, 260, 420, 670, 1070, 1720, 2750, 4400],
    meditationPerYear: 24,
    failDrop: 1,
    breakthroughRate: 0.3,
    maxRate: 0.8,
  },
  xingchen: { lifespan: 300, cultivation: [6_000, 7_500, 9_500, 12_000, 15_000], meditationPerYear: 44, failDrop: 1, breakthroughRate: 0.2, maxRate: 0.7 },
  riyue: { lifespan: 1_000, cultivation: [150_000, 250_000], meditationPerYear: 92, failDrop: 1, breakthroughRate: 0.12, maxRate: 0.6 },
  // 天人境是分水岭：突破到融天境最难，丹药能补的也有限
  tianren: { lifespan: 2_000, cultivation: [180_000, 230_000, 290_000, 360_000, 450_000], meditationPerYear: 160, failDrop: 2, breakthroughRate: 0.03, maxRate: 0.4 },
  rongtian: { lifespan: 5_000, cultivation: [600_000, 750_000, 950_000, 1_200_000, 1_500_000], meditationPerYear: 186, failDrop: 2, breakthroughRate: 0.08, maxRate: 0.5 },
  huatian: { lifespan: 15_000, cultivation: [2_400_000, 3_000_000, 3_800_000, 4_800_000, 6_000_000], meditationPerYear: 204, failDrop: 2, breakthroughRate: 0.06, maxRate: 0.45 },
  // 通天境突破到踏天境要渡雷劫
  tongtian: { lifespan: 50_000, cultivation: [9_600_000, 12_000_000, 15_000_000, 19_000_000, 24_000_000], meditationPerYear: 188, failDrop: 3, breakthroughRate: 0.03, maxRate: 0.3 },
  tatian: { lifespan: 150_000, cultivation: [36_000_000, 45_000_000, 57_000_000, 72_000_000, 90_000_000], meditationPerYear: 170, failDrop: 3, breakthroughRate: 0.04, maxRate: 0.35 },
  cangqiong: { lifespan: 500_000, cultivation: [140_000_000, 180_000_000, 230_000_000, 290_000_000, 360_000_000], meditationPerYear: 120, failDrop: 3, breakthroughRate: 0.03, maxRate: 0.3 },
  lunhui: { lifespan: 2_000_000, cultivation: [600_000_000, 750_000_000, 950_000_000, 1_200_000_000, 1_500_000_000], meditationPerYear: 0, failDrop: 4, breakthroughRate: 0.02, maxRate: 0.25 },
  jiashen: { lifespan: 5_000_000, cultivation: [2_400_000_000, 3_000_000_000, 3_800_000_000, 4_800_000_000, 6_000_000_000], meditationPerYear: 0, failDrop: 4, breakthroughRate: 0.01, maxRate: 0.2 },
  shen: { lifespan: null, cultivation: [12_000_000_000, 15_000_000_000, 19_000_000_000, 24_000_000_000, 30_000_000_000], meditationPerYear: 0, failDrop: 4, breakthroughRate: 0.008, maxRate: 0.15 },
  dao: {
    lifespan: null,
    cultivation: [],
    cultivationPerStep: 300_000_000_000,
    stepTimeLimitYears: 1_000_000,
    meditationPerYear: 0,
    failDrop: null,
    breakthroughRate: 0.005,
    maxRate: 0.1,
  },
  daowuya: { lifespan: null, cultivation: [240_000_000_000, 300_000_000_000, 380_000_000_000, 480_000_000_000, 600_000_000_000], meditationPerYear: 0, failDrop: 4, breakthroughRate: 0.002, maxRate: 0.05 },
  daozhu: { lifespan: null, cultivation: [1_200_000_000_000, 1_500_000_000_000, 1_900_000_000_000, 2_400_000_000_000, 3_000_000_000_000], meditationPerYear: 0, failDrop: 4, breakthroughRate: 0.001, maxRate: 0.03 },
  chuangshi: { lifespan: null, cultivation: [12_000_000_000_000, 15_000_000_000_000, 19_000_000_000_000, 24_000_000_000_000, 30_000_000_000_000], meditationPerYear: 0, failDrop: null, breakthroughRate: null, maxRate: null },
}
