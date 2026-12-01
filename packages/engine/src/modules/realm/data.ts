// 境界体系：由项目作者定义，写死，不由 AI 生成。
// 描述文字是作者原话；小境界目前只有炼体、日月两境有划分，其余由作者之后逐个补充。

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
}

const LIANTI_STAGES = ['一', '二', '三', '四', '五', '六', '七', '八', '九'].map((n) => `炼体${n}境`)

/** 通用小境界：初期、中期、后期、巅峰、圆满（炼体、日月、道境除外） */
export const STANDARD_STAGES = ['初期', '中期', '后期', '巅峰', '圆满'] as const
const std = (name: string) => STANDARD_STAGES.map((s) => name + s)

export const REALMS: readonly RealmDef[] = [
  { id: 'lianti', order: 1, name: '炼体境', description: '炼体九境', stages: LIANTI_STAGES, flags: {} },
  { id: 'xingchen', order: 2, name: '星辰境', description: '', stages: std('星辰境'), flags: {} },
  { id: 'riyue', order: 3, name: '日月境', description: '内分月境与日境', stages: ['月境', '日境'], flags: {} },
  {
    id: 'tianren',
    order: 4,
    name: '天人境',
    description: '过渡境界，进入融天境前的中间境界，重要分水岭（原名半步融天境）',
    stages: std('天人境'),
    flags: { transitional: true, watershed: true },
  },
  { id: 'rongtian', order: 5, name: '融天境', description: '', stages: std('融天境'), flags: {} },
  { id: 'huatian', order: 6, name: '化天境', description: '', stages: std('化天境'), flags: {} },
  { id: 'tongtian', order: 7, name: '通天境', description: '', stages: std('通天境'), flags: {} },
  {
    id: 'tatian',
    order: 8,
    name: '踏天境',
    description: '需过雷劫才能进入',
    stages: std('踏天境'),
    flags: { tribulation: '雷劫' },
  },
  { id: 'cangqiong', order: 9, name: '苍穹境', description: '肉身巅峰', stages: std('苍穹境'), flags: {} },
  {
    id: 'lunhui',
    order: 10,
    name: '轮回境',
    description: '能孕育体内小世界，衍变万物，掌控轮回',
    stages: std('轮回境'),
    flags: {},
  },
  {
    id: 'jiashen',
    order: 11,
    name: '假神境',
    description: '神境之前的过渡境界',
    stages: std('假神境'),
    flags: { transitional: true },
  },
  {
    id: 'shen',
    order: 12,
    name: '神境',
    description: '掌控万物物质，万物皆你，你皆万物，寿命无限',
    stages: std('神境'),
    flags: { infiniteLifespan: true },
  },
  {
    id: 'dao',
    order: 13,
    name: '道境',
    description: '步步问道，一步错即死（死后回档到神境初期），每一步都有时间限制；步数由所修之道的强度决定',
    stages: [],
    flags: { dynamicSteps: true, stepTimeLimit: true, failureIsDeath: true },
  },
  {
    id: 'daowuya',
    order: 14,
    name: '道无涯',
    description: '成道身，寿命无限，掌控改动规则，可行时间长河，过去身未来身都是你',
    stages: std('道无涯'),
    flags: { infiniteLifespan: true },
  },
  { id: 'daozhu', order: 15, name: '道主', description: '万道之主，你即规则', stages: std('道主'), flags: {} },
  { id: 'chuangshi', order: 16, name: '创世', description: '念起万物生', stages: std('创世'), flags: {} },
]
