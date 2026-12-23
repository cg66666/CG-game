// 自由行动：玩家在行动区写一句想做的事，AI 判断它是哪一类（规则见 docs/architecture.md「自由行动」）。
// 听得出是已有功能的，只给一条提议，玩家点了才由前端转去执行现有功能；其余只写一段叙事接住，不花时间、不改任何数值。
// 这里管输出校验、提示词变量（prompts/act.md）和能不能做的判断，全部是纯函数，不改 GameState。
// 顶层不使用从别的模块引进来的值：本文件经 events/index 被地图模块引用，避免加载顺序出问题。
import { z } from 'zod'
import { clampYears, type GameState } from '../../game'
import { MAP_SCALES, mapTierOf, placePromptText } from '../map'
import { REALM_NUMBERS, breakthroughChance, failBreakthrough, formatRealmStatus, getRealm, realmPhase } from '../realm'
import { companionsOf } from '../social/companions'
import { isMarketHere } from '../trade'

/** story 只写叙事；其余四类对应现有功能 */
export const ACT_INTENTS = ['story', 'wander', 'meditate', 'breakthrough', 'market'] as const
export type ActIntent = (typeof ACT_INTENTS)[number]
export type ActAction = Exclude<ActIntent, 'story'>

/** 玩家输入最长字数 */
export const ACT_INPUT_MAX = 100

const narrationSchema = z
  .string()
  .trim()
  .min(20, { message: 'narration 至少 20 字' })
  .max(300, { message: 'narration 最多 300 字' })
  .refine((s) => !/[0-9０-９]/.test(s), { message: 'narration 不能含阿拉伯数字' })
  .refine((s) => !/[{}｛｝]/.test(s), { message: 'narration 不要写花括号占位符，直接写成文字' })

/** act.md 的 output */
export const actSchema = z
  .object({
    intent: z.enum(ACT_INTENTS).describe('这句话属于哪一类；拿不准一律 story'),
    years: z.number().int().positive().optional().describe('只有 meditate 用：玩家说了打坐几年才写，没说不写'),
    narration: z.string().trim().optional().describe('只有 story 写：接住玩家这句话的一段叙事，20–300 字'),
  })
  .superRefine((v, ctx) => {
    // 别的类别用不到 narration：模型顺手写了空的或不合格的也不计较，免得白白重试
    if (v.intent !== 'story') return
    if (!v.narration) return ctx.addIssue({ code: 'custom', path: ['narration'], message: 'intent 为 story 时必须写 narration' })
    for (const issue of narrationSchema.safeParse(v.narration).error?.issues ?? []) ctx.addIssue({ code: 'custom', path: ['narration'], message: issue.message })
  })

export type ActOutput = z.infer<typeof actSchema>

/** 给玩家确认的提议 */
export interface ActProposal {
  action: ActAction
  /** 打坐年数（只有打坐有） */
  years?: number
  /** 提议文字 */
  text: string
}

export type ActResult = { kind: 'story'; narration: string } | ({ kind: 'proposal' } & ActProposal) | { kind: 'refused'; reason: string }

/** act.md 的全部变量。text 是玩家的话，story 是刚才的经过（前端从叙事条目里拼，可以为空） */
export function actPromptVars(game: GameState, text: string, story: string): Record<string, string> {
  const realm = getRealm(game.realm.realmId)
  const scale = MAP_SCALES[Math.min(mapTierOf(realm?.order ?? 1), MAP_SCALES.length - 1)]!
  const companions = companionsOf(game)
    .map((p) => `${p.name}（${p.title}）`)
    .join('、')
  return {
    playerRealm: formatRealmStatus(game.realm),
    realmDescription: realm?.description ?? '',
    here: placePromptText(game),
    mapLayer: scale.name,
    mapSpan: scale.span,
    companions: companions || '独自一人',
    market: isMarketHere(game) ? '此地有市集' : '此地没有市集',
    breakthrough: realmPhase(game.realm) === 'full' ? '修为已圆满，可以尝试突破' : '修为尚未圆满，还不能突破',
    story: story.trim() || '（无）',
    text,
  }
}

const refused = (reason: string): ActResult => ({ kind: 'refused', reason })

/** 打坐提议：年数缺省 1，按寿元和道境步时限截断；打不了坐就说明原因（原因和境界面板一致） */
function meditateResult(game: GameState, years: number): ActResult {
  if ((REALM_NUMBERS[game.realm.realmId]?.meditationPerYear ?? 0) === 0) return refused('此境界无法靠打坐增加修为')
  const phase = realmPhase(game.realm)
  if (phase === 'verge') return refused('已达临破，打坐无法再精进，需在外历练补足修为')
  if (phase === 'full') return refused('修为已圆满，等待突破')
  const actual = clampYears(game, years)
  if (actual <= 0) return refused('时日无多，已无法再闭关')
  return { kind: 'proposal', action: 'meditate', years: actual, text: `闭关打坐 ${actual} 年？` }
}

/** 突破提议：把失败的后果写进提议（按引擎的失败规则） */
function breakthroughResult(game: GameState): ActResult {
  if (realmPhase(game.realm) !== 'full') return refused('修为尚未圆满，还不能突破')
  if (breakthroughChance(game.realm.realmId) === null) return refused('已是最高境界')
  const fail = failBreakthrough(game.realm)
  const cost =
    fail.outcome === 'daoDeath' ? '身死道消，回到神境初期' : fail.outcome === 'dropped' && fail.stagesLost > 0 ? '境界会跌落，修为清零' : '修为清零'
  return { kind: 'proposal', action: 'breakthrough', text: `尝试突破？若不成，${cost}` }
}

/**
 * 把校验过的 AI 输出变成结果：叙事、提议，或做不了的原因。不改 game。
 * 前端执行提议前也用它再核一次（提议可能放久了，情况已经变了）。
 */
export function resolveAct(game: GameState, output: ActOutput): ActResult {
  if (game.status === 'dead') return refused('已坐化')
  switch (output.intent) {
    case 'story':
      return output.narration ? { kind: 'story', narration: output.narration } : refused('没有推演出经过')
    case 'wander':
      return { kind: 'proposal', action: 'wander', text: '在附近游历一番？' }
    case 'meditate':
      return meditateResult(game, output.years ?? 1)
    case 'breakthrough':
      return breakthroughResult(game)
    case 'market':
      return isMarketHere(game) ? { kind: 'proposal', action: 'market', text: '去逛市集？' } : refused('此地没有市集')
  }
}
