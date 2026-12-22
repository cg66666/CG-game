// 境界体系：由项目作者定义，写死，不由 AI 生成。
// 描述文字由作者口述、Claude 润色（作者可直接改），会拼进提示词（realmSystemText）；小境界目前只有炼体、日月两境有划分，其余由作者之后逐个补充。
// 下游依赖：改了境界的 id / 序号 / 名称 / 描述 / flags，要重读交际提示词（social/prompts/*.md）并更新其 synced 指纹（见 social/sync.ts，单测会提示）。

export interface RealmFlags {
  /** 过渡境界 */
  transitional?: boolean
  /** 重要分水岭 */
  watershed?: boolean
  /** 进入本境界前需要渡的劫，如「雷劫」 */
  tribulation?: string
  /** 寿命无限 */
  infiniteLifespan?: boolean
  /** 小境界（步）数量不固定：道境的步数由所修之道的强度决定 */
  dynamicSteps?: boolean
  /** 每一步有时间限制 */
  stepTimeLimit?: boolean
  /** 一步走错即死 */
  failureIsDeath?: boolean
}

export interface RealmDef {
  /** 唯一标识（拼音） */
  id: string
  /** 第几大境界，从 1 开始 */
  order: number
  name: string
  /** 作者给的描述 */
  description: string
  /** 小境界名称，按从低到高排列；空数组表示暂未划分（道境为动态步数，也是空数组） */
  stages: string[]
  flags: RealmFlags
  /** 货币与身家【草稿】：通行货币是 CURRENCY_NAMES 的第几种，平均身家以该货币计（交易模块用它定价） */
  wealth: RealmWealth
}

/**
 * 货币【草稿】：6 种，从低到高；相邻两种 1:10000，高级可以拆成低级，低级不能向上兑换。
 * 每个大境界通行哪一种、平均身家多少写在各境界的 wealth 里（分段草稿：炼体 银两；星辰–天人 灵石；融天–化天 灵晶；通天–踏天 星髓；苍穹–轮回 神晶；假神及以上 道晶）。
 */
export const CURRENCY_NAMES = ['银两', '灵石', '灵晶', '星髓', '神晶', '道晶'] as const

/**
 * 一个大境界的货币与身家【草稿】
 *
 * 下游联动（改了 average / currency，下面这些跟着变；用户 2026-12-10 定）：
 * - 物品估值（trade/value.ts）：估值 = 身家倍数 × 品级所在境界的平均身家，现算不存，改了全部物品（含存档里已有的）联动重新定价；
 * - 行商身家与抢夺 / 黑吃黑所得（trade/index.ts）：按 wealthLiang 现算；
 * - 熟人买卖的买卖价与置换（trade/acquaintance.ts）：基于物品估值；
 * - 新游戏和旧存档迁移的初始钱包（trade/money.ts 的 initialWallet）：只在创建时写入钱包一次，钱包是实际钱数，不随身家改动。
 */
export interface RealmWealth {
  /** 通行货币：CURRENCY_NAMES 的下标（0 银两 … 5 道晶） */
  currency: number
  /** 这一境界修士的平均身家，以通行货币计（可以是小数，如 0.5 灵石） */
  average: number
}

const LIANTI_STAGES = ['一', '二', '三', '四', '五', '六', '七', '八', '九'].map((n) => `炼体${n}境`)

/** 通用小境界：初期、中期、后期、巅峰、圆满（炼体、日月、道境除外） */
export const STANDARD_STAGES = ['初期', '中期', '后期', '巅峰', '圆满'] as const
const std = (name: string) => STANDARD_STAGES.map((s) => name + s)

export const REALMS: readonly RealmDef[] = [
  { id: 'lianti', order: 1, wealth: { currency: 0, average: 500 }, name: '炼体境', description: '修行的起点。吐纳天地灵气，以武学之法千锤百炼己身，灵气只在体内流转、尚不能离体。初入时力胜常人，渐至皮如牛革、骨似精钢；臻至炼体九境，凡俗刀枪难伤分毫，一拳一腿力敌十人，沙场上可独战百人，足以开宗立派，为一代武学宗师，在凡人眼中已是传说般的人物', stages: LIANTI_STAGES, flags: {} },
  { id: 'xingchen', order: 2, wealth: { currency: 1, average: 5 }, name: '星辰境', description: '丹田灵气如星辰点点汇聚，终于能离体外放、化为法术：御风而行、遁地潜踪、掌心生火、指尖凝霜，从此脱出凡俗武夫之列，踏入真正的修仙之门，凡人敬称仙师。修至巅峰，灵气如满天星斗，举手间可敌千人', stages: std('星辰境'), flags: {} },
  { id: 'riyue', order: 3, wealth: { currency: 1, average: 500 }, name: '日月境', description: '内分月境与日境。体内灵气由点成环，如日月轮转、生生不息，法术不再是零星手段，而能连绵施展、威能倍增，飞天遁地来去无踪。月境阴柔绵长，日境炽烈霸道；修至日境，一人便可破万军，镇守一方', stages: ['月境', '日境'], flags: {} },
  {
    id: 'tianren',
    order: 4, wealth: { currency: 1, average: 5_000 },
    name: '天人境',
    description: '过渡境界，也是修行路上的重要分水岭（原名半步融天境）。第一次感应到天地之力的存在：风的走向、地的脉动、雷的呼吸皆可隐约察觉，却还无法为己所用。实力略胜星辰、日月，无数修士困于此境，终生不得寸进',
    stages: std('天人境'),
    flags: { transitional: true, watershed: true },
  },
  { id: 'rongtian', order: 5, wealth: { currency: 2, average: 50 }, name: '融天境', description: '将天地之力一丝丝引入己身，与自身灵气相融，从此借天地之力为己用。肉身开始蜕去凡胎，法术带上天地之威，一招一式不再只凭自身修为。修至巅峰，覆灭一座城池轻而易举', stages: std('融天境'), flags: {} },
  { id: 'huatian', order: 6, wealth: { currency: 2, average: 5_000 }, name: '化天境', description: '化天地之力为己用，不再只是借取，而能随心转化为自身之力。肉身与法术皆生质变：断肢可续、血肉可塑，举手之间风云变色、山河动摇。修至巅峰，可移山倒海，覆灭一方郡府', stages: std('化天境'), flags: {} },
  { id: 'tongtian', order: 7, wealth: { currency: 3, average: 50 }, name: '通天境', description: '与天地相通，神念可达九霄之外，能行至天外之地，踏足凡人无法想象的绝域。修至巅峰，可改易地脉、倾覆山河，灭一国轻而易举，是天下屈指可数的存在', stages: std('通天境'), flags: {} },
  {
    id: 'tatian',
    order: 8, wealth: { currency: 3, average: 5_000 },
    name: '踏天境',
    description: '需渡天地雷劫方可踏入。此境要与天争战：于雷劫之中以身抗天，胜者令天地臣服，初窥万物本源。对天地之力不再是借用，而是凌驾于天地之上、随意调遣，一言一行、一举一动皆蕴天地之威，所过之处风雷自随。修至巅峰，灭一洲轻而易举',
    stages: std('踏天境'),
    flags: { tribulation: '雷劫' },
  },
  { id: 'cangqiong', order: 9, wealth: { currency: 4, average: 50 }, name: '苍穹境', description: '世间肉身的极限。以本源之力为刀，将本源纹路一道道刻入血肉筋骨，肉身即是神兵、即是法宝，苍穹之下再无可惧之物。修至巅峰，肉身强横胜过星球，徒手撼动星辰，毁灭一颗星球轻而易举', stages: std('苍穹境'), flags: {} },
  {
    id: 'lunhui',
    order: 10, wealth: { currency: 4, average: 5_000 },
    name: '轮回境',
    description: '能孕育体内小世界，衍变万物，掌控轮回',
    stages: std('轮回境'),
    flags: {},
  },
  {
    id: 'jiashen',
    order: 11, wealth: { currency: 5, average: 5 },
    name: '假神境',
    description: '神境之前的过渡境界',
    stages: std('假神境'),
    flags: { transitional: true },
  },
  {
    id: 'shen',
    order: 12, wealth: { currency: 5, average: 500 },
    name: '神境',
    description: '掌控万物物质，万物皆你，你皆万物，寿命无限',
    stages: std('神境'),
    flags: { infiniteLifespan: true },
  },
  {
    id: 'dao',
    order: 13, wealth: { currency: 5, average: 50_000 },
    name: '道境',
    description: '步步问道，一步错即死（死后回档到神境初期），每一步都有时间限制；步数由所修之道的强度决定',
    stages: [],
    flags: { dynamicSteps: true, stepTimeLimit: true, failureIsDeath: true },
  },
  {
    id: 'daowuya',
    order: 14, wealth: { currency: 5, average: 5_000_000 },
    name: '道无涯',
    description: '成道身，寿命无限，掌控改动规则，可行时间长河，过去身未来身都是你',
    stages: std('道无涯'),
    flags: { infiniteLifespan: true },
  },
  { id: 'daozhu', order: 15, wealth: { currency: 5, average: 500_000_000 }, name: '道主', description: '万道之主，你即规则', stages: std('道主'), flags: {} },
  { id: 'chuangshi', order: 16, wealth: { currency: 5, average: 50_000_000_000 }, name: '创世', description: '念起万物生', stages: std('创世'), flags: {} },
]
