// 交易数据【草稿】：规则和数值照交易演示页（demo.local/trade-demo.html，作者审过），作者可改。改这里的数字和文字即可，不用动其他文件。
//
// 第一期只有游历「交易」事件里的路遇行商：普通行商、劫匪假扮的行商（黑吃黑）、神秘商人。
// 地图市集、拍卖会、截杀、败敌赎命留到第二期。

import type { ArtifactEffect, ConsumableEffect } from '../../game/items'

/** 来人：普通行商 / 劫匪假扮（黑吃黑）/ 神秘商人 / 熟人（交际模块的买卖与置换，见 friend.ts）/ 市集铺子（见 market.ts）；后两种不在交易内容表里 */
export type TradeWho = 'normal' | 'bandit' | 'mystic' | 'friend' | 'market'
/** 行商的真实强弱（相对主角）：弱一境 / 同境界 / 强一境（一境 = 一个小境界，对应战斗的 offset −1 / 0 / +1） */
export type TradeStrength = 'weak' | 'even' | 'strong'
/** 行商的身家档位 */
export type WealthTier = 'poor' | 'common' | 'rich' | 'wealthy'
/** 货物的定价类别：消耗品 / 实物 / 功法（功法是实物里 effect = 'technique' 的那种） */
export type GoodsKind = 'consumable' | 'artifact' | 'technique'
/** 买入还是卖出 */
export type TradeSide = 'buy' | 'sell'

export const TRADE = {
  // 来人的概率不在这里：用户 2026-12-08 定，交易的内容表就是来人（events/data.ts 的 EVENT_TABLE.trade.contents：
  // 普通行商 merchant 0.7916、劫匪假扮 bandit 0.1042、神秘商人 mystic 0.1042，后两者每次游历各约 1.5%），游历 / 赶路掷事件时已经抽好，交易流程按 tradeWhoOfContent 取来人。
  /** 身家档位：概率与倍数（行商身家 = 主角境界平均身家 × 倍数 × …） */
  wealthTiers: [
    { tier: 'poor', label: '贫寒', chance: 0.1, factor: 0.2 },
    { tier: 'common', label: '寻常', chance: 0.6, factor: 1 },
    { tier: 'rich', label: '富足', chance: 0.25, factor: 5 },
    { tier: 'wealthy', label: '豪富', chance: 0.05, factor: 30 },
  ] as const satisfies readonly { tier: WealthTier; label: string; chance: number; factor: number }[],
  /** 强弱：同境界 60%，弱一境 20%，强一境 20% */
  strength: { even: 0.6, weak: 0.2, strong: 0.2 } satisfies Record<TradeStrength, number>,
  /** 风险推测的准确率：其余时候说成相邻一档（同境界说成弱或强各一半） */
  guessAccuracy: 0.8,
  /** 普通行商的货物件数（含两端） */
  goodsCount: [3, 5] as const,
  /** 每件货是高一个境界（下一个大境界，含过渡境界）的概率，其余同境界 */
  higherGradeChance: 0.2,
  /** 货物类别的权重（再受 ITEMS 限制：炼体只有消耗品，苍穹以上没有功法、改成实物） */
  goodsWeights: { consumable: 0.6, artifact: 0.3, technique: 0.1 } satisfies Record<GoodsKind, number>,
  /** 估值 = 品级平均身家 × 类别比例（区间内随机）× U(jitter)，取 3 位有效数字 */
  valueRatios: { consumable: [0.02, 0.05], artifact: [0.3, 0.6], technique: [0.5, 1] } satisfies Record<GoodsKind, readonly [number, number]>,
  valueJitter: [0.8, 1.2] as const,
  // 【草稿，作者可改】用户 2026-12-10 定：每件物品放进行囊时就写入对玩家不可见的估值，「按数值与境界的货币关系定价」。
  // 评分 s（0–1）决定估值落在 valueRatios 区间的哪个位置：ratio = lo + (hi − lo) × clamp(s ± valueScoreNoise)，再乘平均身家和 valueJitter。
  /** 数值评分（0–1）：效果越强（越值钱）评分越高 */
  valueScores: {
    consumable: { heal: 0.2, exp: 0.5, breakthrough: 0.8 },
    artifact: { socialFavor: 0.3, combatGuard: 0.35, combatExp: 0.4, attrPower: 0.5, meditationExp: 0.6, combatWin: 0.7 },
  } satisfies { consumable: Record<ConsumableEffect, number>; artifact: Record<ArtifactEffect, number> },
  /** 功法评分 = (1 − w) × 效果评分（按功法的具体效果查 artifact 表）+ w × 适合度归一（适合度在 TECHNIQUES.compatibilityRange 里的位置） */
  techniqueCompatWeight: 0.5,
  /** 评分的随机浮动 ±此值 */
  valueScoreNoise: 0.1,
  /** 卖给商人得估值的这一比例 */
  sellRatio: 0.5,
  /** 神秘商人：货物件数、价格倍数（货物品级是高一个大境界，跳过过渡境界；不能讨价，只卖不收，不能抢夺） */
  mystic: { goodsCount: 3, priceFactor: 1.5 },
  /** 本场能否讨价的概率 */
  haggleChance: 0.33,
  /** 讨价的效果（倍数乘在价格上）：评级 4 上策、3 中策、2 下策；1 败招时一半概率涨价 / 压价，一半这件不卖 / 不收 */
  haggle: {
    buy: { 4: 0.8, 3: 0.9, 2: 1 } as Record<number, number>,
    sell: { 4: 1.2, 3: 1.1, 2: 1 } as Record<number, number>,
    /** 败招：涨价（买入）/ 压价（卖出）的倍数 */
    badBuy: 1.1,
    badSell: 0.9,
    /** 败招时掷到 < 此值是涨价 / 压价，否则这件不卖 / 不收 */
    badPriceChance: 0.5,
  },
  /** 抢夺得胜：除全部货物外，夺得行商身家 = 主角境界平均身家 × 档位倍数 × U(robWealth) */
  robWealth: [0.2, 0.4] as const,
  /** 黑吃黑得胜：夺得劫匪身家 = 主角境界平均身家 × 档位倍数 × 此值 */
  banditWealth: 1,
  /** 抢夺 / 黑吃黑落败：扣下身上每种货币的这一比例（向下取整） */
  loseShare: 0.3,
  /** 男女各半 */
  femaleChance: 0.5,
  /** AI 生成遭遇文字的超时（毫秒），超时退回离线词池 */
  generateTimeoutMs: 25_000,
}

/** 强弱 → 战斗的小境界偏移 */
export const STRENGTH_OFFSET: Record<TradeStrength, number> = { weak: -1, even: 0, strong: 1 }

/** 风险推测（按钮旁显示） */
export const STRENGTH_GUESS_LABELS: Record<TradeStrength, string> = { weak: '不堪一击', even: '旗鼓相当', strong: '深不可测' }
/** 给提示词的外表印象 */
export const STRENGTH_GUESS_TEXT: Record<TradeStrength, string> = { weak: '看起来不堪一击', even: '与你旗鼓相当', strong: '气息深不可测' }
/** 给提示词的真实强弱 */
export const STRENGTH_REAL_LABELS: Record<TradeStrength, string> = { weak: '弱你一个小境界', even: '与你同境界', strong: '强你一个小境界' }

/** 交易内容 id（events/data.ts 的 EVENT_TABLE.trade.contents）→ 来人 */
export const TRADE_WHO_BY_CONTENT: Record<string, TradeWho> = { merchant: 'normal', bandit: 'bandit', mystic: 'mystic' }

/** 事件里抽到的交易内容（event.path[0]）→ 来人；不认识或没有（旧存档）按普通行商 */
export const tradeWhoOfContent = (id: string | undefined): TradeWho => TRADE_WHO_BY_CONTENT[id ?? ''] ?? 'normal'

/** 来人 → 交易内容 id（开发模式把「交易：来人」映射成强制交易模块的内容时用） */
export const tradeContentOfWho = (who: TradeWho): string => Object.keys(TRADE_WHO_BY_CONTENT).find((k) => TRADE_WHO_BY_CONTENT[k] === who) ?? 'merchant'

export const WHO_LABELS: Record<TradeWho, string> = { normal: '普通行商', bandit: '劫匪假扮的行商', mystic: '神秘商人', friend: '熟人', market: '市集铺子' }

export const GOODS_KIND_LABELS: Record<GoodsKind, string> = { consumable: '消耗品', artifact: '实物', technique: '功法' }

/** 讨价评级的名字（和战斗抉择同一套：4 上策、3 中策、2 下策、1 败招） */
export const HAGGLE_RATING_LABELS: Record<number, string> = { 4: '上策', 3: '中策', 2: '下策', 1: '败招' }
