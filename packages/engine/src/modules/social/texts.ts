// 交际的文字部分：离线文案、AI 输出校验、提示词变量（接口约定见 docs/social.md）。
// 代码定好一切数值和胜负，这里只处理文字。不引用 social/meeting、social/people（避免循环依赖）。
import { z } from 'zod'
import type { GameState, PendingItem } from '../../game'
import { describePendingItem } from '../../game/loot'
import { isRecentName, recentClashMessage, recentPromptText } from '../../game/recent'
import { nextRandom } from '../../random'
import { MAP_SCALES, mapTierOf, originPromptText, placePromptText } from '../map'
import { REALMS, REALM_NUMBERS, formatRealm, getRealm, type RealmState } from '../realm'
import { pronounMismatch } from '../trade'
import {
  DISCUSS_NARRATIONS,
  FEMALE_NAMES,
  GIFT_NAMES,
  GIFT_NARRATIONS,
  OFFLINE_CLASHES,
  OFFLINE_FEUDS,
  MALE_NAMES,
  NOD_NARRATIONS,
  OFFLINE_CHOICES,
  OFFLINE_FIGHTS,
  OFFLINE_TIERS,
  PASS_NARRATIONS,
  PERSONALITIES,
  REUNION_CHANGES,
  REUNION_NARRATIONS,
  type OfflineTier,
} from './offline'
import type { FeudLines, FightLines, Meeting, MeetingText, Person, SocialState, Talent } from './types'

const pronounOf = (female: boolean) => (female ? '她' : '他')
const orderOf = (realmId: string) => getRealm(realmId)?.order ?? 1

/** 是不是熟人相遇（人脉里的人；生人的四档之外都是） */
const isKnown = (kind: Meeting['kind']) => kind !== 'choice' && kind !== 'pass' && kind !== 'nod' && kind !== 'fight'

/** 好友 / 一般 / 仇人（分界见 docs/social.md「熟人相遇」），只决定文字怎么写 */
function standingOf(favor: number): 'friend' | 'plain' | 'foe' {
  if (favor >= 20) return 'friend'
  return favor <= -60 ? 'foe' : 'plain'
}

// ---- 离线文案 ----

function pick<T>(list: readonly T[], rng: number): [T, number] {
  const [v, next] = nextRandom(rng)
  return [list[Math.min(list.length - 1, Math.floor(v * list.length))]!, next]
}

const tierOf = (realmId: string): OfflineTier => OFFLINE_TIERS.find((t) => orderOf(realmId) <= t.maxOrder)!

/** 境界有没有进展：大境界更高，或同一大境界里小境界更高 */
function realmAdvance(before: RealmState, now: RealmState): number {
  return orderOf(now.realmId) - orderOf(before.realmId) || now.stage - before.stage
}

/** AI 超时或没配置时的文字。生人连姓名、身份、性格、外貌、手段一起填；熟人不改人物 */
export function offlineMeetingText(m: Omit<Meeting, 'text' | 'source'>, rng: number): { person: Person; text: MeetingText; rng: number } {
  let r = rng
  const draw = <T>(list: readonly T[]): T => {
    const [v, next] = pick(list, r)
    r = next
    return v
  }
  const ta = pronounOf(m.person.female)
  let person = m.person
  const fill = (s: string) => s.replaceAll('{ta}', ta).replaceAll('{name}', person.name).replaceAll('{title}', person.title)
  const tier = tierOf((isKnown(m.kind) ? m.reunion?.realmNow : undefined)?.realmId ?? m.person.realm.realmId)
  const [scene, mood] = draw(tier.scenes)

  // 熟人：不改人物
  if (isKnown(m.kind)) {
    const head = { scene, mood }
    const done = (text: MeetingText) => ({ person, text, rng: r })
    if (m.kind === 'discuss') return done({ ...head, narration: fill(draw(DISCUSS_NARRATIONS)) })
    if (m.kind === 'gift' && m.gift) {
      const gift = offlineGift(m.gift, draw(GIFT_NAMES[giftGroup(m.gift)]))
      return done({ ...head, narration: fill(draw(GIFT_NARRATIONS).replaceAll('{item}', gift.name)), gift })
    }
    if (m.kind === 'clash') {
      const c = OFFLINE_CLASHES[standingOf(m.favor)]
      const watch = m.fight?.watchWin ? c.lines.watch.win : m.fight?.watchDeath ? c.lines.watch.death : c.lines.watch.lose
      const { helpWin, helpFail, betray, betrayWin, betrayFail, kill, spare } = c.lines
      const raw = { helpWin, helpFail, watch, betray, betrayWin, betrayFail, kill, spare }
      const lines = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, fill(v)])) as unknown as FightLines
      return done({ ...head, narration: fill(c.narration), lines })
    }
    if (m.kind === 'provoke' || m.kind === 'ambush') {
      const f = draw(OFFLINE_FEUDS[m.kind])
      const feud = Object.fromEntries(Object.entries(f.lines).map(([k, v]) => [k, fill(v)])) as unknown as FeudLines
      return done({ ...head, narration: fill(f.narration), feud })
    }
    // 叙旧、买卖（买卖只要一段普通重逢，不写变化）
    const progressed = m.reunion && realmAdvance(m.reunion.realmBefore, m.reunion.realmNow) > 0 ? 'progressed' : 'same'
    const side = m.favor >= 0 ? 'friendly' : 'hostile'
    const narration = fill(draw(REUNION_NARRATIONS[side][progressed]))
    if (m.kind !== 'reunion') return done({ ...head, narration })
    return done({ ...head, narration, change: fill(draw(REUNION_CHANGES[progressed])) })
  }

  const name: string = draw(m.person.female ? FEMALE_NAMES : MALE_NAMES)
  const title = draw(tier.titles)
  const look = fill(draw(tier.looks))
  const personality = draw(PERSONALITIES)
  const first = draw(tier.abilities)
  const second = draw(tier.abilities)
  person = { ...m.person, name, title, look, personality, abilities: first === second ? [first] : [first, second] }

  const base = { scene, mood }
  if (m.kind === 'choice') {
    // 抉择的线索按性格写，性格跟着抉择走
    const c = draw(OFFLINE_CHOICES)
    person = { ...person, personality: c.personality }
    const text: MeetingText = {
      ...base,
      narration: fill(c.narration),
      choice: {
        prompt: fill(c.prompt),
        clue: fill(c.clue),
        options: c.options.map((o) => ({ text: fill(o.text), rating: o.rating, reason: fill(o.reason) })),
        reactions: { top: fill(c.reactions.top), mid: fill(c.reactions.mid), low: fill(c.reactions.low), bad: fill(c.reactions.bad) },
      },
    }
    return { person, text, rng: r }
  }
  if (m.kind === 'fight') {
    const f = draw(OFFLINE_FIGHTS)
    const l = f.lines
    const text: MeetingText = {
      ...base,
      narration: fill(f.narration),
      lines: {
        helpWin: fill(l.helpWin),
        helpFail: fill(l.helpFail),
        watch: fill(m.fight?.watchWin ? l.watch.win : l.watch.lose),
        betray: fill(l.betray),
        betrayWin: fill(l.betrayWin),
        betrayFail: fill(l.betrayFail),
        kill: fill(l.kill),
        spare: fill(l.spare),
      },
    }
    return { person, text, rng: r }
  }
  const narration = fill(draw(m.kind === 'nod' ? NOD_NARRATIONS : PASS_NARRATIONS))
  return { person, text: { ...base, narration }, rng: r }
}

const giftGroup = (p: PendingItem): keyof typeof GIFT_NAMES =>
  p.category === 'consumable' ? 'consumable' : p.effect === 'technique' ? 'technique' : 'artifact'

function offlineGift(p: PendingItem, base: { name: string; kind: string }): NonNullable<MeetingText['gift']> {
  return { name: base.name, kind: base.kind, description: `故人相赠的${base.kind}，${describePendingItem(p).effect}。` }
}

// ---- AI 输出校验 ----

const HAS_DIGIT = /[0-9０-９%％]/
const textField = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !HAS_DIGIT.test(s), { message: '不能含数字或百分号' })
    .refine((s) => !/[{}]/.test(s), { message: '不要写占位符，直接写成文字' })

const commonShape = {
  scene: textField(16).describe('这次相遇在所在地里的具体小场景'),
  mood: textField(10).describe('一个景物意象'),
  narration: textField(300).describe('开场叙事'),
}

const personShape = {
  name: textField(8, 2).describe('对方的姓名'),
  title: textField(24).describe('对方的身份或称号'),
  personality: textField(40).describe('性格，一句话'),
  look: textField(60).describe('外貌气派，一句话'),
  abilities: z.array(textField(30)).min(1).max(3).describe('对方动手时的手段'),
}

const choiceSchema = z
  .object({
    prompt: textField(80),
    clue: textField(100),
    options: z
      .array(z.object({ text: textField(40), rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]), reason: textField(80) }))
      .min(3)
      .max(4),
    reactions: z.object({ top: textField(100), mid: textField(100), low: textField(100), bad: textField(100) }),
  })
  .refine((c) => c.options.some((o) => o.rating >= 3), { message: '至少要有一个评级 3 或 4 的选项', path: ['options'] })
  .refine((c) => c.options.some((o) => o.rating <= 2), { message: '至少要有一个评级 1 或 2 的选项', path: ['options'] })

const fightLinesSchema = z.object({
  helpWin: textField(140).describe('你出手相助且打赢：对手退败，对方道谢结识'),
  helpFail: textField(140).describe('你出手相助但没打赢：你和对方各自脱身'),
  watch: textField(140).describe('你袖手旁观到最后，胜负按本场给定的结果写'),
  betray: textField(140).describe('你落井下石：你向对方动手的那一刻'),
  betrayWin: textField(140).describe('落井下石你赢了：对方倒地'),
  betrayFail: textField(140).describe('落井下石你没打赢：对方记恨离去'),
  kill: textField(140).describe('你赢后斩杀对方'),
  spare: textField(140).describe('你赢后放走对方：对方怀恨离去'),
})

/** 生人相遇的输出全集（stranger.md 的 output）：哪些字段必填由 meetingSchemaFor 按档决定 */
export const strangerTextSchema = z.object({
  ...commonShape,
  ...personShape,
  choice: choiceSchema.optional(),
  lines: fightLinesSchema.optional(),
})

const giftSchema = z.object({
  name: textField(16).describe('所赠之物的名称'),
  kind: textField(4, 2).describe('种类，两到四个字，如「丹药」「玉佩」'),
  description: textField(80).describe('一句话写清外观和用途'),
})

/** 叙旧、论道、赠与的输出（reunion.md 的 output）：change 只有叙旧写，gift 只有赠与写 */
export const reunionTextSchema = z.object({
  ...commonShape,
  change: textField(80).optional().describe('这些年对方身上的变化，一句话'),
  gift: giftSchema.optional(),
})

const clashLinesSchema = z.object({
  helpWin: textField(140).describe('你出手相助且打赢：对手退败，故人的反应'),
  helpFail: textField(140).describe('你出手相助但没打赢：你和故人各自脱身'),
  watch: textField(140).describe('你袖手旁观到最后，结果按本场给定的写'),
  betray: textField(140).describe('你落井下石：你向故人动手的那一刻'),
  betrayWin: textField(140).describe('落井下石你赢了：对方倒地，还活着'),
  betrayFail: textField(140).describe('落井下石你没打赢：故人记恨离去'),
  kill: textField(140).describe('你赢后斩杀故人'),
  spare: textField(140).describe('你赢后放走故人'),
})

/** 熟人正与人交战的输出（clash.md 的 output） */
export const clashTextSchema = z.object({ ...commonShape, lines: clashLinesSchema })

const feudLinesSchema = z.object({
  win: textField(140).describe('你赢了，对方倒地，等你处置'),
  lose: textField(140).describe('你落败，对方扬长而去'),
  escape: textField(140).describe('你脱身离去，胜负未分'),
  kill: textField(140).describe('你赢后斩杀对方'),
  spare: textField(140).describe('你赢后放过对方'),
})

/** 挑衅、偷袭的输出（feud.md 的 output） */
export const feudTextSchema = z.object({ ...commonShape, feud: feudLinesSchema })

/** 校验通过后的输出：按种类缺一部分字段 */
type MeetingOutput = Partial<z.infer<typeof strangerTextSchema>> &
  z.infer<typeof commonSchema> & { change?: string; gift?: z.infer<typeof giftSchema>; feud?: FeudLines }
const commonSchema = z.object(commonShape)

type Issue = { field: string; message: string }

const DEATH = /身亡|身死|毙命|气绝|丧命|丧生|殒命|陨落|断气|没了气息|咽了气|没能起来|没有起来|死去|死在|死于|惨死/
/** 写没写「死了」：「险些丧命」这类没死成的说法不算 */
const writesDeath = (text: string) => DEATH.test(text.replace(/(险些|几乎|差点|差一点)[^，。！？]{0,4}?(身亡|身死|毙命|丧命|丧生|殒命|死)/g, ''))

const PLAYER_LOST = /你被[^，。！？]{0,8}(打倒|击倒|击败|打败|放倒)|你(落败|不敌|败下阵|败了|倒地)/
const PLAYER_WON = /(你|你们|二人)(得胜|取胜|胜了|赢了|大胜|占了上风)/

/** 指对方的几种说法（含姓名） */
const themOf = (name: string) => `(他|她|对方|此人${name ? `|${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` : ''})`

function matchIssues<T extends Record<string, string>>(prefix: string, lines: T, bad: [keyof T & string, RegExp, string][]): Issue[] {
  return bad.filter(([k, re]) => re.test(lines[k]!)).map(([field, , message]) => ({ field, message: `${prefix}.${field} ${message}` }))
}

/** 胜负、生死写反的粗查：各结局里不该出现的说法 */
function fightIssues(lines: z.infer<typeof fightLinesSchema>, m: Meeting): Issue[] {
  const them = themOf(m.person.name)
  const watchWin = m.fight?.watchWin ?? false
  const watchDeath = !watchWin && (m.fight?.watchDeath ?? false)
  const personLost = new RegExp(`${them}(落败|不敌|败下阵|败了|倒下|倒地|被[^，。！？]{0,6}(打倒|击倒|击败|打败))`)
  const personWon = new RegExp(`${them}(得胜|取胜|胜了|赢了|占了上风|击败|打倒|击倒|打败)`)
  const issues = matchIssues('lines', lines, [
    ['helpWin', PLAYER_LOST, '是你们打赢了，不能写你落败'],
    ['helpFail', PLAYER_WON, '是没打赢，不能写你们得胜'],
    ['betrayWin', PLAYER_LOST, '是你打赢了，不能写你落败'],
    ['betrayFail', new RegExp(`被你(打倒|击倒|击败|打败)|${them}(倒地|落败|败下阵)`), '是你没打赢，不能写对方被你打倒'],
    ['watch', watchWin ? personLost : personWon, watchWin ? '旁观的结果是对方打赢了，不能写成落败' : '旁观的结果是对方落败了，不能写成打赢'],
  ])
  if (writesDeath(lines.watch) !== watchDeath) {
    issues.push({
      field: 'watch',
      message: watchDeath ? 'lines.watch 对方这次当场身亡，必须写明' : 'lines.watch 这次没有人死，不能写身亡',
    })
  }
  if (writesDeath(lines.spare)) issues.push({ field: 'spare', message: 'lines.spare 是放走对方，不能写身亡' })
  if (m.kind === 'clash') {
    const meet = /结识|报上了?(姓名|名号)|请教[^，。！？]{0,4}(名号|姓名|高姓大名)/
    for (const [field, text] of Object.entries(lines)) {
      if (meet.test(text)) issues.push({ field, message: `lines.${field} 两人本就认识，不要写结识或通报姓名` })
    }
  }
  return issues
}

function feudIssues(feud: FeudLines, name: string): Issue[] {
  const them = themOf(name)
  const playerWins = new RegExp(`${PLAYER_WON.source}|被你[^，。！？]{0,4}(打倒|击倒|击败|打败|放倒)|${them}(倒地|落败|败下阵)`)
  const issues = matchIssues('feud', { ...feud }, [
    ['win', PLAYER_LOST, '是你打赢了，不能写你落败'],
    ['lose', playerWins, '是你落败了，不能写你得胜'],
    ['escape', playerWins, '是你脱身离去，不能写你得胜'],
  ])
  for (const field of ['win', 'spare'] as const) {
    if (writesDeath(feud[field])) issues.push({ field, message: `feud.${field} 这时对方还活着，不能写身亡` })
  }
  return issues
}

/** 把输出里的全部文字连同路径摊平 */
function allTexts(v: unknown, path: (string | number)[] = []): { path: (string | number)[]; text: string }[] {
  if (typeof v === 'string') return [{ path, text: v }]
  if (Array.isArray(v)) return v.flatMap((x, i) => allTexts(x, [...path, i]))
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => allTexts(x, [...path, k]))
  return []
}

/** 按这场相遇的种类约束 AI 输出：必填字段、代词与性别一致、生人不重名、交战胜负不写反 */
export function meetingSchemaFor(game: GameState, m: Meeting): z.ZodType {
  const known = isKnown(m.kind)
  const shape = !known
    ? z.object({
        ...commonShape,
        ...personShape,
        ...(m.kind === 'choice' ? { choice: choiceSchema } : {}),
        ...(m.kind === 'fight' ? { lines: fightLinesSchema } : {}),
      })
    : z.object({
        ...commonShape,
        ...(m.kind === 'reunion' ? { change: textField(80) } : {}),
        ...(m.kind === 'gift' ? { gift: giftSchema } : {}),
        ...(m.kind === 'clash' ? { lines: clashLinesSchema } : {}),
        ...(m.kind === 'provoke' || m.kind === 'ambush' ? { feud: feudLinesSchema } : {}),
      })
  const social = (game as GameState & { social?: SocialState }).social
  return (shape as z.ZodType<MeetingOutput>).superRefine((v, ctx) => {
    for (const { path, text } of allTexts(v)) {
      if (pronounMismatch(text, m.person.female)) {
        ctx.addIssue({ code: 'custom', path, message: `对方是${m.person.female ? '女' : '男'}性，指代对方只能用「${pronounOf(m.person.female)}」` })
      }
    }
    if (!known && v.name) {
      if (isRecentName(v.name, game.recent?.characters) || isRecentName(v.name, social?.people.map((p) => p.name))) {
        ctx.addIssue({ code: 'custom', path: ['name'], message: recentClashMessage('characters', v.name) })
      }
    }
    if (m.kind === 'gift' && v.gift && isRecentName(v.gift.name, game.recent?.items)) {
      ctx.addIssue({ code: 'custom', path: ['gift', 'name'], message: recentClashMessage('items', v.gift.name) })
    }
    if ((m.kind === 'fight' || m.kind === 'clash') && v.lines) {
      for (const issue of fightIssues(v.lines, m)) ctx.addIssue({ code: 'custom', path: ['lines', issue.field], message: issue.message })
    }
    if ((m.kind === 'provoke' || m.kind === 'ambush') && v.feud) {
      for (const issue of feudIssues(v.feud, m.person.name)) ctx.addIssue({ code: 'custom', path: ['feud', issue.field], message: issue.message })
    }
  })
}

/** 用 AI 写成的文字替换离线文字（数值不变）。output 要先通过 meetingSchemaFor */
export function applyMeetingText(m: Meeting, output: unknown): Meeting {
  const v = output as MeetingOutput
  const text: MeetingText = { scene: v.scene, mood: v.mood, narration: v.narration }
  if (isKnown(m.kind)) {
    // 熟人身份不动，只换文字
    if (m.kind === 'reunion') text.change = v.change
    if (m.kind === 'gift') text.gift = v.gift
    if (m.kind === 'clash') text.lines = v.lines
    if (m.kind === 'provoke' || m.kind === 'ambush') text.feud = v.feud
    return { ...m, text, source: 'ai' }
  }
  if (m.kind === 'choice' && v.choice) text.choice = v.choice
  if (m.kind === 'fight' && v.lines) text.lines = v.lines
  const person: Person = {
    ...m.person,
    name: v.name!,
    title: v.title!,
    personality: v.personality!,
    look: v.look!,
    abilities: v.abilities!,
  }
  return { ...m, person, text, source: 'ai' }
}

// ---- 提示词变量 ----

/** 这次相遇用哪份提示词。买卖与置换（trade）的文字不调这里的 AI，返回值不会用到 */
export function meetingPromptFile(m: Meeting): 'stranger.md' | 'reunion.md' | 'clash.md' | 'feud.md' {
  if (!isKnown(m.kind)) return 'stranger.md'
  if (m.kind === 'clash') return 'clash.md'
  return m.kind === 'provoke' || m.kind === 'ambush' ? 'feud.md' : 'reunion.md'
}

const SOUGHT_NOTE = '这次不是偶遇：主角花了多年特意寻访，才找到对方，narration 要写出寻访所得的意味。'

/** 熟人相遇时「本场要写什么」（拼进 reunion.md / clash.md / feud.md） */
function knownFieldsText(game: GameState, m: Meeting): string {
  const body = knownKindText(game, m)
  return m.sought ? `${SOUGHT_NOTE}\n${body}` : body
}

function knownKindText(game: GameState, m: Meeting): string {
  const ta = pronounOf(m.person.female)
  if (m.kind === 'discuss') {
    return '这次是论道：写 scene、mood、narration。narration 写两人坐而论道、主角有所感悟，不写具体招式功法的传授。不写 change、gift；不让对方当场赠送或动手。'
  }
  if (m.kind === 'gift' && m.gift) {
    const d = describePendingItem(m.gift)
    return [
      `这次${ta}要送主角一件东西：写 scene、mood、narration、gift。narration 写叙话并把东西交到主角手上。不写 change。`,
      `所赠之物：品级 ${d.grade}，类别 ${d.category}，效果 ${d.effect}，出自${originPromptText(game, m.gift.grade)}。`,
      'gift.name 十个字以内、不要书名号，不和「近来写过的」物品同名；gift.kind 两到四个字；gift.description 一句话写清外观和用途，必须符合上面的品级、类别和效果，不写数值。赠与只限这一件。',
    ].join('\n')
  }
  if (m.kind === 'clash') {
    const standing = { friend: '你们是好友', plain: '你们交情平平', foe: '你们是仇人，对方见到你并不情愿' }[standingOf(m.favor)]
    const foe = m.fight ? `交手的另一方是${formatRealm(m.fight.foeRealm)}。` : ''
    const result = m.fight?.watchWin
      ? `${ta}打赢了，对手败走`
      : m.fight?.watchDeath
        ? `${ta}落败，当场身亡，lines.watch 必须明白写出${ta}身死`
        : `${ta}输了，负伤逃走，没有死`
    return `${standing}。${foe}lines.watch 的结果已经定了：${result}。`
  }
  if (m.kind === 'provoke') return '这次是对方当面挑衅：写 scene、mood、narration、feud。narration 写对方拦住你、出言相逼、即将动手的情形。'
  if (m.kind === 'ambush') return '这次是对方暗中偷袭：写 scene、mood、narration、feud。narration 写对方骤然发难、你刚刚避过第一击的情形。'
  return '这次是叙旧：写 scene、mood、narration、change。narration 写认出彼此和叙旧；change 一句话写对方这些年身上的变化，要和境界变化一致（没有突破就不要写突破）。不写 gift；不让对方当场赠送或动手。'
}

/**
 * 好感换成给提示词的态度描述（不含数字，不给玩家看）。favor 是有效好感，baseFavor 是本来的好感：
 * 本来有旧怨、只是慑于主角的修为才收起敌意的单独写。
 */
export function attitudeText(favor: number, baseFavor: number = favor): string {
  if (baseFavor < 0 && favor >= 0) return '与你有过旧怨，如今慑于你的修为才收起敌意，言语恭敬而小心'
  if (favor <= -50) return '对你恨意很深，强压着怒气，随时可能翻脸'
  if (favor < 0) return '对你心存芥蒂，语气冷淡带刺'
  if (favor < 10) return '记得有你这么个人，客气而生疏'
  if (favor < 40) return '对你颇有好感，言语热络'
  if (favor < 100) return '把你当作信得过的朋友，说话不见外'
  return '视你为生死之交，重逢时真情流露'
}

/** 天资只给侧面描述，不直说高低 */
const TALENT_HINTS: Record<Talent, string> = {
  0: '行功时常要停下来慢慢调匀气息，手上的本事全靠一遍遍熬出来',
  1: '一招一式规规矩矩，是按部就班练出来的路数',
  2: '随手的小动作里透着举一反三的机灵，旁人费力的事做来轻巧',
  3: '气机浑然天成，像是天地都肯迁就几分，自己却不以为意',
}

/** 年龄只给观感：按年龄占本境界寿元的比例（寿元不限的按假神境寿元算） */
function ageImpression(game: GameState, p: Person): string {
  const lifespan = REALM_NUMBERS[p.realm.realmId]?.lifespan ?? REALM_NUMBERS.jiashen!.lifespan!
  const ratio = (game.time.year - p.bornYear) / lifespan
  if (ratio < 0.25) return '看着年纪尚轻，眉眼间还有几分锐气'
  if (ratio < 0.5) return '看着正当盛年'
  if (ratio < 0.75) return '眉宇间已见风霜，行事老练'
  return '暮气渐生，神态里带着岁月的沉缓'
}

function yearsText(years: number): string {
  if (years < 2) return '不久'
  if (years < 10) return '数年'
  if (years < 100) return '数十年'
  if (years < 1000) return '数百年'
  if (years < 10000) return '数千年'
  return '漫长得难以计数的岁月'
}

function realmChangeText(before: RealmState, now: RealmState): string {
  const d = realmAdvance(before, now)
  if (orderOf(now.realmId) > orderOf(before.realmId)) return `跨过了大境界：当年是${formatRealm(before)}，如今是${formatRealm(now)}`
  if (d > 0) return `有所精进：当年是${formatRealm(before)}，如今是${formatRealm(now)}`
  if (d < 0) return `修为跌落：当年是${formatRealm(before)}，如今只剩${formatRealm(now)}`
  return `没有突破，仍是${formatRealm(now)}`
}

/** 对方与主角大境界的高下（过渡境界也算一层，只给方向） */
function gapText(playerRealmId: string, otherRealmId: string): string {
  const d = orderOf(otherRealmId) - orderOf(playerRealmId)
  if (d > 0) return '境界在你之上'
  if (d < 0) return '境界在你之下'
  return '与你同在一个大境界'
}

const WRITE_PERSON = 'scene、mood、narration、name、title、personality、look、abilities'

/** 本场要写哪些字段（生人） */
function fieldsText(m: Meeting): string {
  const ta = pronounOf(m.person.female)
  if (m.kind === 'choice') return `这是一次结交的抉择。写 ${WRITE_PERSON}、choice。narration 写到对方注意到你、等你应对为止。不写 lines。`
  if (m.kind === 'fight') {
    const foe = m.fight ? `交手的另一方是${formatRealm(m.fight.foeRealm)}。` : ''
    const result = m.fight?.watchWin ? `${ta}打赢了，对手败走` : `${ta}输了，负伤逃走`
    return `对方正与人交手。写 ${WRITE_PERSON}、lines。narration 写你撞见这场争斗、尚未插手的情形。${foe}lines.watch 的结果已经定了：${result}，必须照此写。不写 choice。`
  }
  if (m.kind === 'nod') return `这是一次点头之交。写 ${WRITE_PERSON}。narration 写一段完整的短暂相处，以和气作别收尾。不写 choice、lines。`
  return `这是一次擦肩而过。写 ${WRITE_PERSON}。narration 写一段打了个照面便各走各路的情形，不通姓名、不交谈深入。不写 choice、lines。`
}

/** 提示词（meetingPromptFile 指定的那一份）的全部变量 */
export function meetingPromptVars(game: GameState, m: Meeting): Record<string, string> {
  const player = REALMS.find((r) => r.id === m.playerRealmId)
  const scale = MAP_SCALES[Math.min(mapTierOf(orderOf(m.playerRealmId)), MAP_SCALES.length - 1)]!
  const known = isKnown(m.kind)
  const otherRealm = known ? m.reunion?.realmNow ?? m.person.realm : m.person.realm
  const common: Record<string, string> = {
    playerRealm: formatRealm(game.realm),
    realmDescription: player?.description ?? '',
    mapLayer: scale.name,
    mapSpan: scale.span,
    here: placePromptText(game),
    otherOrigin: originPromptText(game, otherRealm.realmId),
    otherRealm: formatRealm(otherRealm),
    otherRealmDescription: getRealm(otherRealm.realmId)?.description ?? '',
    realmGap: gapText(m.playerRealmId, otherRealm.realmId),
    gender: m.person.female ? '女' : '男',
    pronoun: pronounOf(m.person.female),
    talentHint: TALENT_HINTS[m.person.talent],
    ageHint: ageImpression(game, m.person),
    recent: recentPromptText(game.recent, !known ? ['scenes', 'characters'] : m.kind === 'gift' ? ['scenes', 'items'] : ['scenes']),
  }
  if (!known) return { ...common, fields: fieldsText(m) }
  const p = m.person
  return {
    ...common,
    name: p.name,
    title: p.title,
    personality: p.personality,
    look: p.look,
    abilities: p.abilities.join('、'),
    attitude: attitudeText(m.favor, p.favor),
    years: yearsText(m.reunion?.years ?? 0),
    realmChange: realmChangeText(m.reunion?.realmBefore ?? p.seen.realm, otherRealm),
    deeds: p.deeds.map((d) => d.text).join('；') || '（没有）',
    fields: knownFieldsText(game, m),
  }
}
