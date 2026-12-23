// 交际流程（游历「交际」事件：生人相遇四档与熟人的各种内容，规则见 docs/social.md）。
// 掷出这次相遇（引擎 createMeeting，文字先用离线文案）→ AI 写文字（失败沿用离线文案）→ 写开场叙事 → 按内容分流：
// 擦肩而过 / 点头之交当场结束；叙旧 / 论道 / 赠与当场结算；抉择与正与人交战等玩家选；仇人挑衅 / 偷袭直接开打；
// 熟人买卖不调这里的 AI，转给交易流程。没动手为敌的熟人内容收场时，能邀同行或能赠礼就先停一停。
// 结束后这次游历才算完。好感、境界、生死全由引擎算，这里只管调用 AI、更新界面状态和往叙事里追加条目。
// 交际不耗时（战斗按战斗规则结算）。
import {
  RATING_LABELS,
  SOCIAL,
  applyMeetingText,
  betrayOpponent,
  canInvite,
  canPresent,
  createMeeting,
  dismissCompanion,
  givePresent,
  inviteCompanion,
  presentItemName,
  meetingPromptFile,
  meetingPromptVars,
  meetingSchemaFor,
  parsePrompt,
  planBetray,
  planFeud,
  planHelp,
  rememberMeeting,
  renderPrompt,
  settleBetray,
  settleChoice,
  settleDiscuss,
  settleFeud,
  settleGift,
  settleHelp,
  settleNod,
  settleReunion,
  settleTrade,
  settleWatch,
  type ActionResult,
  type BattleOutcome,
  type GameState,
  type Meeting,
  type MeetingKind,
  type MeetRating,
  type SocialEvent,
} from '@cg-game/engine'
import type { ChatMessage } from '@cg-game/llm'
import { startBattle, type KnownOpponent } from '../combat/flow'
import { useGameStore, type SocialUi } from '../game/store'
import { checkReady, getLlmClient } from '../llm'
import { promptFiles } from '../prompts/files'
import { runFriendTrade } from '../trade/flow'

const store = () => useGameStore.getState()
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

let seq = 0

// ---- 提示词与 AI 调用 ----

/** 调用日志里的标签 */
function meetingLabel(kind: MeetingKind): string {
  switch (kind) {
    case 'reunion':
    case 'discuss':
    case 'gift':
      return 'social:reunion'
    case 'clash':
      return 'social:clash'
    case 'provoke':
    case 'ambush':
      return 'social:feud'
    default:
      return 'social:stranger'
  }
}

/** 相遇文字：AI 写成就替换离线文案，失败（没配置、超时、输出不合格）返回原相遇和原因 */
async function writeMeeting(game: GameState, m: Meeting): Promise<{ meeting: Meeting; reason?: string }> {
  try {
    const name = meetingPromptFile(m)
    const file = promptFiles.find((f) => f.moduleDir === 'social' && f.name === name)
    if (!file) throw new Error(`找不到交际提示词 ${name}`)
    const { meta, body } = parsePrompt(file.source)
    const tier = meta.model ?? 'fast'
    const notReady = checkReady(tier)
    if (notReady) throw new Error(notReady)
    const { text, missing } = renderPrompt(body, meetingPromptVars(game, m))
    if (missing.length > 0) throw new Error(`提示词变量未填：${missing.join('、')}`)
    const messages: ChatMessage[] = [{ role: 'user', content: text }]

    const ctrl = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ctrl.abort()
        reject(new Error(`超时（${Math.round(SOCIAL.generateTimeoutMs / 1000)} 秒）`))
      }, SOCIAL.generateTimeoutMs)
    })
    try {
      const label = meetingLabel(m.kind)
      const schema = meetingSchemaFor(game, m)
      const r = await Promise.race([getLlmClient().generateObject({ tier, temperature: meta.temperature, label, messages, schema, signal: ctrl.signal }), timeout])
      return { meeting: applyMeetingText(m, r.object) }
    } finally {
      clearTimeout(timer)
    }
  } catch (e) {
    return { meeting: m, reason: errorMessage(e) }
  }
}

// ---- 界面状态 ----

const current = (): SocialUi | null => store().social
const isCurrent = (id: string) => store().social?.id === id

/** 等这场交际结束（收场、开新游戏都会清掉 social） */
function waitSocialEnd(id: string): Promise<void> {
  return new Promise((resolve) => {
    if (!isCurrent(id)) return resolve()
    const unsub = useGameStore.subscribe((s) => {
      if (s.social?.id !== id) {
        unsub()
        resolve()
      }
    })
  })
}

/** 结束这场交际：可以再写一句叙事 */
function endMeeting(narration?: string): void {
  if (narration) store().appendEntry('narration', narration)
  store().setSocial(null)
}

/** 写回一次引擎结算；narration 写在结算事件之前。引擎抛错只追加一条提示，返回 false */
function settle(action: (game: GameState) => ActionResult, narration?: string): boolean {
  if (narration) store().appendEntry('narration', narration)
  try {
    store().commitResult(action(store().game))
    return true
  } catch (e) {
    store().appendEntry('system', errorMessage(e))
    return false
  }
}

/** 结算并收场 */
function settleAndEnd(action: (game: GameState) => ActionResult, narration?: string): void {
  settle(action, narration)
  endMeeting()
}

/**
 * 没动手为敌的内容结算后收场：熟人能邀同行（好感够、有名额、在世、还没同行）或能赠礼（今年还没送过、行囊不空）
 * 就停在收场画面，否则直接结束。生人（还没进人脉时 id 为空）不问。
 */
function settleAndWrapUp(id: string, m: Meeting, action: (game: GameState) => ActionResult, narration?: string): void {
  const ok = settle(action, narration)
  const { game } = store()
  if (ok && m.person.id && game.status !== 'dead' && (canInvite(game, m.person.id) || canPresent(game, m.person.id))) {
    store().patchSocial(id, { view: { kind: 'invite' }, busy: null })
    return
  }
  endMeeting()
}

// ---- 入口 ----

/**
 * 游历「交际」事件的入口（events/social.ts 调用）：玩家选了「前去一探」（或事件不可避免）后开始，这场交际结束才返回。
 * 交际期间 store.social 不为空，canTravelNow 和境界面板据此挡住游历、前往、打坐和突破。
 */
export async function runSocialMeeting(event: SocialEvent): Promise<void> {
  const st = store()
  if (st.social || st.trade || st.combat || st.game.status === 'dead') return
  let created: ReturnType<typeof createMeeting>
  try {
    created = createMeeting(st.game, event)
  } catch (e) {
    st.appendEntry('system', errorMessage(e))
    return
  }
  st.setGame(created.game)
  const id = `social-${Date.now().toString(36)}-${++seq}`
  const trading = created.meeting.kind === 'trade'
  st.setSocial({ id, meeting: trading ? created.meeting : null, view: { kind: 'wait' }, busy: trading ? null : '对方近前，正在生成……' })
  const ended = waitSocialEnd(id)

  if (trading) {
    await runTradeMeeting(id, created.meeting)
  } else {
    const written = await writeMeeting(created.game, created.meeting)
    if (isCurrent(id)) openMeeting(id, written.meeting, written.reason)
  }
  await ended
}

/** 熟人买卖：开场和买卖都在交易流程里（交易面板盖住交际面板），离开后回来记一笔往来 */
async function runTradeMeeting(id: string, m: Meeting): Promise<void> {
  let traded: boolean
  try {
    ;({ traded } = await runFriendTrade(m.person.id))
  } catch (e) {
    store().appendEntry('system', errorMessage(e))
    if (isCurrent(id)) endMeeting()
    return
  }
  if (!isCurrent(id) || deadAfterFight()) return
  settleAndWrapUp(id, m, (g) => settleTrade(g, m, traded))
}

/** 文字到手：记进去重缓存、写开场叙事，再按内容分流 */
function openMeeting(id: string, m: Meeting, reason: string | undefined): void {
  store().setGame(rememberMeeting(store().game, m))
  store().patchSocial(id, { meeting: m, busy: null, ...(reason ? { offlineReason: reason } : {}) })
  store().appendEntry('narration', m.text.narration)

  switch (m.kind) {
    case 'pass':
      return endMeeting()
    case 'nod':
      return settleAndEnd((g) => settleNod(g, m))
    case 'reunion':
      return settleAndWrapUp(id, m, (g) => settleReunion(g, m))
    case 'discuss':
      return settleAndWrapUp(id, m, (g) => settleDiscuss(g, m))
    case 'gift':
      return settleAndWrapUp(id, m, (g) => settleGift(g, m))
    case 'choice':
      // 缺抉择内容（不该发生）就当擦肩而过
      if (!m.text.choice) return endMeeting()
      return store().patchSocial(id, { view: { kind: 'choice', order: shuffledOrder(m.text.choice.options.length) } })
    case 'fight':
    case 'clash':
      if (!m.text.lines) return endMeeting()
      return store().patchSocial(id, { view: { kind: 'fight' } })
    case 'provoke':
    case 'ambush':
      if (!m.text.feud) return endMeeting()
      void runFeud(id, m, m.text.feud)
      return
    case 'trade':
      // 买卖不走这里（见 runTradeMeeting）
      return endMeeting()
  }
}

// ---- 抉择 ----

/** 随机打乱选项顺序（只影响界面，不动游戏随机数） */
function shuffledOrder(n: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j]!, order[i]!]
  }
  return order
}

const REACTION_OF: Record<MeetRating, 'top' | 'mid' | 'low' | 'bad'> = { 4: 'top', 3: 'mid', 2: 'low', 1: 'bad' }

/** 选了界面上第 index 个应对：按暗藏的评级结算，对方反应之后复盘 */
export function socialPick(index: number): void {
  const s = current()
  const m = s?.meeting
  const choice = m?.text.choice
  if (!s || !m || !choice || s.busy || s.view.kind !== 'choice') return
  const option = choice.options[s.view.order[index] ?? -1]
  if (!option) return
  store().appendEntry('action', `你选择了：${option.text}`)
  try {
    const r = settleChoice(store().game, m, option.rating)
    store().appendEntry('narration', choice.reactions[REACTION_OF[r.rating]])
    store().commitResult({ game: r.game, events: r.events })
    const best = choice.options.reduce((a, b) => (b.rating > a.rating ? b : a))
    const raised = r.rating !== option.rating ? `，得助提为${RATING_LABELS[r.rating]}` : ''
    store().appendEntry('system', `抉择复盘：你选了「${option.text}」——${RATING_LABELS[option.rating]}${raised}（线索：${choice.clue}）；最佳：${best.text}（${RATING_LABELS[best.rating]}）`)
  } catch (e) {
    store().appendEntry('system', errorMessage(e))
  }
  endMeeting()
}

/** 拱手别过：不结识，不结算 */
export function socialLeave(): void {
  const s = current()
  if (!s || s.busy || s.view.kind !== 'choice') return
  store().appendEntry('action', '拱手别过')
  endMeeting('你朝对方拱了拱手，就此别过。')
}

// ---- 动手 ----

const SCATTER_TEXT = '这场架没能打起来，众人各自散去。'

/** 打一场：先写回安排时用掉的随机数再开战；没打起来或取消返回 null */
async function battle(
  id: string,
  plan: (game: GameState) => ReturnType<typeof planHelp>,
  opponent?: KnownOpponent,
): Promise<BattleOutcome | null> {
  let planned: ReturnType<typeof planHelp>
  try {
    planned = plan(store().game)
  } catch (e) {
    store().appendEntry('system', errorMessage(e))
    return null
  }
  store().setGame(planned.game)
  store().patchSocial(id, { busy: '交手中……' })
  return startBattle({ plan: planned.plan, opponent })
}

/** 打完之后坐化了：直接收场 */
function deadAfterFight(): boolean {
  if (store().game.status !== 'dead') return false
  store().setSocial(null)
  return true
}

/** 仇人挑衅 / 偷袭：直接开打；打赢了再决定斩杀还是放过，没打起来不结算 */
async function runFeud(id: string, m: Meeting, lines: NonNullable<Meeting['text']['feud']>): Promise<void> {
  const outcome = await battle(id, (g) => planFeud(g, m), betrayOpponent(m))
  if (!isCurrent(id)) return
  if (outcome === null) return endMeeting(`这一架终究没打起来，${m.person.name}悻悻离去。`)
  if (deadAfterFight()) return
  if (outcome === 'win') {
    store().appendEntry('narration', lines.win)
    store().patchSocial(id, { view: { kind: 'fate' }, busy: null })
    return
  }
  settleAndEnd((g) => settleFeud(g, m, outcome), outcome === 'defeat' ? lines.lose : lines.escape)
}

/** 取当前这场「正与人交战」；正忙或不在这一步返回 null */
function fighting(): { id: string; m: Meeting; lines: NonNullable<Meeting['text']['lines']> } | null {
  const s = current()
  const m = s?.meeting
  const lines = m?.text.lines
  if (!s || !m || !lines || s.busy || s.view.kind !== 'fight') return null
  return { id: s.id, m, lines }
}

/** 相助：和另一方打，打完按胜负结算好感 */
export async function socialHelp(): Promise<void> {
  const f = fighting()
  if (!f) return
  const { id, m, lines } = f
  store().appendEntry('action', '相助')
  const outcome = await battle(id, (g) => planHelp(g, m))
  if (!isCurrent(id)) return
  if (outcome === null) return endMeeting(SCATTER_TEXT)
  if (deadAfterFight()) return
  settleAndWrapUp(id, m, (g) => settleHelp(g, m, outcome), outcome === 'win' ? lines.helpWin : lines.helpFail)
}

/** 旁观：胜负早已掷好；生人什么也不发生，熟人改好感、他可能当场身亡 */
export function socialWatch(): void {
  const f = fighting()
  if (!f) return
  const { id, m, lines } = f
  store().appendEntry('action', '旁观')
  settleAndWrapUp(id, m, (g) => settleWatch(g, m), lines.watch)
}

/** 落井下石：对手就是此人；打赢了再决定斩杀还是放走 */
export async function socialBetray(): Promise<void> {
  const f = fighting()
  if (!f) return
  const { id, m, lines } = f
  store().appendEntry('action', '落井下石')
  store().appendEntry('narration', lines.betray)
  const outcome = await battle(id, (g) => planBetray(g, m), betrayOpponent(m))
  if (!isCurrent(id)) return
  if (outcome === null) return endMeeting(SCATTER_TEXT)
  if (deadAfterFight()) return
  if (outcome === 'win') {
    store().appendEntry('narration', lines.betrayWin)
    store().patchSocial(id, { view: { kind: 'fate' }, busy: null })
    return
  }
  settleAndEnd((g) => settleBetray(g, m, outcome), lines.betrayFail)
}

/** 得胜后处置对方（落井下石或挑衅、偷袭）：斩杀，或放走 / 放过 */
export function socialDecide(fate: 'kill' | 'spare'): void {
  const s = current()
  const m = s?.meeting
  if (!s || !m || s.busy || s.view.kind !== 'fate') return
  const feud = m.kind === 'provoke' || m.kind === 'ambush'
  const lines = feud ? m.text.feud : m.text.lines
  if (!lines) return
  store().appendEntry('action', fate === 'kill' ? '斩杀' : feud ? '放过' : '放走')
  settleAndEnd((g) => (feud ? settleFeud(g, m, 'win', fate) : settleBetray(g, m, 'win', fate)), fate === 'kill' ? lines.kill : lines.spare)
}

// ---- 同行 ----

/** 取当前这场停在收场画面（邀其同行 / 赠礼 / 就此别过）的相遇 */
function inviting(): Meeting | null {
  const s = current()
  if (!s || !s.meeting || s.busy || s.view.kind !== 'invite') return null
  return s.meeting
}

/** 邀其同行：对方必定答应 */
export function socialInvite(): void {
  const m = inviting()
  if (!m) return
  store().appendEntry('action', '邀其同行')
  const narration = canInvite(store().game, m.person.id) ? `你开口相邀，${m.person.name}欣然应下，与你结伴而行。` : undefined
  settleAndEnd((g) => inviteCompanion(g, m.person.id), narration)
}

/** 行囊里这件东西在「赠…」行动条目里的叫法 */
function giftName(itemId: string): string | null {
  const item = store().game.inventory.find((i) => i.id === itemId)
  return item ? presentItemName(item) : null
}

/** 相遇收场时赠礼：送完仍停在收场画面（好感够了就能接着邀） */
export function socialPresent(itemId: string): void {
  const m = inviting()
  const name = giftName(itemId)
  if (!m || name === null) return
  store().appendEntry('action', `赠${name}`)
  settle((g) => givePresent(g, m.person.id, itemId))
}

/** 人脉面板上给同行者赠礼：不响应的时机同「道别」 */
export function companionPresent(personId: string, itemId: string): void {
  const st = store()
  if (st.combat || st.trade || st.social || st.pendingEvent || st.game.status === 'dead') return
  const person = st.game.social.people.find((p) => p.id === personId)
  const name = giftName(itemId)
  if (!person || person.companionSince === undefined || name === null) return
  st.appendEntry('action', `赠${name}`)
  settle((g) => givePresent(g, personId, itemId))
}

/** 就此别过：不邀 */
export function socialPart(): void {
  const m = inviting()
  if (!m) return
  store().appendEntry('action', '就此别过')
  endMeeting(`你与${m.person.name}就此别过。`)
}

/** 人脉面板上的「道别」：战斗、交易、交际、有待选事件、坐化时不响应 */
export function socialDismiss(personId: string): void {
  const st = store()
  if (st.combat || st.trade || st.social || st.pendingEvent || st.game.status === 'dead') return
  const person = st.game.social.people.find((p) => p.id === personId)
  if (!person) return
  st.appendEntry('action', `与${person.name}道别`)
  settle((g) => dismissCompanion(g, personId))
}
