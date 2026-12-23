// 交际模块的公共类型（接口约定，见 docs/social.md）。只放类型，不放运行时代码，避免循环依赖。
import type { ItemData, PendingItem } from '../../game'
import type { RealmState } from '../realm'

/** 隐藏天资：0 平庸、1 寻常、2 出众、3 绝顶（倍数见 data.ts 的 SOCIAL.talents），对玩家不可见 */
export type Talent = 0 | 1 | 2 | 3

/** 一段往来：面板和提示词都用；text 是一句话，不写数字好感 */
export interface PersonDeed {
  year: number
  text: string
}

/** 人脉里的一个人物。好感、天资、是否已死但未听说，都不能显示给玩家 */
export interface Person {
  /** 如 p-3，由 SocialState.nextId 生成 */
  id: string
  name: string
  /** 身份或称号，如「青石镖局的趟子手」 */
  title: string
  /** 性格，一句话 */
  personality: string
  /** 外貌，一句话 */
  look: string
  /** 动手时的手段，1–3 样 */
  abilities: string[]
  female: boolean
  talent: Talent
  /** 推演到 updatedYear 时的真实境界（可能比玩家知道的新） */
  realm: RealmState
  /** 出生年，可以是负数；年龄 = 当年 − bornYear */
  bornYear: number
  /** 好感：无上下限，对玩家隐藏 */
  favor: number
  metYear: number
  /** 惰性补算到哪一年 */
  updatedYear: number
  /** 玩家最后一次见到他时的样子（面板显示这个，不显示 realm） */
  seen: { year: number; realm: RealmState }
  /** 相遇地：所在各级区域的 id（低 → 高）；placeText 是给人看的地名 */
  home: { regionIds: string[]; placeText: string }
  /** 已死的年份和缘由；没死不写 */
  death?: { year: number; reason: string }
  /** 玩家是否已听说死讯（没听说时面板照常显示） */
  deathKnown?: boolean
  /** 最近的往来，旧 → 新，最多 SOCIAL.deedLimit 条 */
  deeds: PersonDeed[]
  /** 正与主角同行：从哪一年开始；没有同行不写 */
  companionSince?: number
}

/** 由别的模块结下的仇人（如被抢夺后放走的行商）：addFoe 用它生成一个人物，其余字段由代码掷 */
export type FoeSeed = Pick<Person, 'name' | 'title' | 'personality' | 'look' | 'abilities' | 'female' | 'realm'>

/** 存档里的人脉（GameState.social） */
export interface SocialState {
  nextId: number
  people: Person[]
}

/** 生人相遇的四档（EVENT_TABLE.social 里 stranger 的子内容 id） */
export type StrangerKind = 'choice' | 'pass' | 'nod' | 'fight'
/**
 * 熟人相遇的内容（EVENT_TABLE.social 里 acquaintance 的子内容 id）：
 * 叙旧 / 论道 / 赠与 / 买卖与置换 / 他正与人交战 / 仇人挑衅 / 仇人偷袭
 */
export type AcquaintanceKind = 'reunion' | 'discuss' | 'gift' | 'trade' | 'clash' | 'provoke' | 'ambush'
export type MeetingKind = StrangerKind | AcquaintanceKind

/** 抉择评级：4 上策、3 中策、2 下策、1 败招（同战斗） */
export type MeetRating = 1 | 2 | 3 | 4

export interface MeetChoice {
  prompt: string
  clue: string
  options: { text: string; rating: MeetRating; reason: string }[]
  /** 对方对各评级的反应，一两句叙事 */
  reactions: { top: string; mid: string; low: string; bad: string }
}

/** 生人（fight）或熟人（clash）正与人交战：各走向的叙事，一两句 */
export interface FightLines {
  /** 相助得胜，对方道谢结识 */
  helpWin: string
  /** 相助但没打赢，各自脱身 */
  helpFail: string
  /** 旁观到最后（胜负由 MeetingFight.watchWin 定，写的就是那个结果） */
  watch: string
  /** 落井下石：你动手的那一刻 */
  betray: string
  /** 落井下石得胜后，对方倒地 */
  betrayWin: string
  /** 落井下石没打赢，对方记恨离去 */
  betrayFail: string
  kill: string
  spare: string
}

/** 仇人挑衅 / 偷袭：打完之后各结局的叙事，一两句（开打前的情形写在 narration 里） */
export interface FeudLines {
  /** 你赢了，对方倒地，等你处置 */
  win: string
  /** 你落败，对方出了口恶气，扬长而去 */
  lose: string
  /** 你脱身离去 */
  escape: string
  kill: string
  /** 放过对方，对方神色复杂地离去 */
  spare: string
}

/** 这次相遇的文字：离线文案先填好，AI 写成后整体替换 */
export interface MeetingText {
  /** 具体小场景（≤16 字）与景物意象（≤10 字），写进环境去重缓存 */
  scene: string
  mood: string
  /** 开场叙事 */
  narration: string
  /** kind = 'choice' 才有 */
  choice?: MeetChoice
  /** kind = 'fight' 或 'clash' 才有 */
  lines?: FightLines
  /** kind = 'provoke' 或 'ambush' 才有 */
  feud?: FeudLines
  /** kind = 'reunion' 才有：这些年对方身上的变化，一句话，写进往来 */
  change?: string
  /** kind = 'gift' 才有：所赠之物的名称、种类、描述 */
  gift?: ItemData
}

export interface MeetingFight {
  /** 与他交手的人 */
  foeRealm: RealmState
  /** 旁观时他赢没赢 */
  watchWin: boolean
  /** 旁观且他输了时会不会身亡（只有 clash 会为 true） */
  watchDeath?: boolean
}

export interface MeetingReunion {
  /** 距上次见面的年数 */
  years: number
  realmBefore: RealmState
  realmNow: RealmState
}

/** 一次相遇（只在内存里，不存档） */
export interface Meeting {
  kind: MeetingKind
  /** 生人是还没进人脉的骨架（id 为空字符串）；熟人是人脉里那个人的副本 */
  person: Person
  /** 这次相遇时主角的大境界 */
  playerRealmId: string
  /** 这次相遇时的有效好感（见 favor.ts），生人为 0；分档以它为准，之后战斗改了主角境界也不变 */
  favor: number
  /** 主角寻访来的（不是偶遇） */
  sought?: true
  text: MeetingText
  source: 'ai' | 'offline'
  /** kind = 'fight' 或 'clash' 才有 */
  fight?: MeetingFight
  /** 熟人的各种内容都有 */
  reunion?: MeetingReunion
  /** kind = 'gift' 才有：代码掷好的物品骨架 */
  gift?: PendingItem
}
