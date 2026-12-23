// 自由行动的前端流程（规则见 docs/architecture.md「自由行动」）：
// 玩家写一句话 → 记一条行动 → AI 判断（events/prompts/act.md）→ 引擎核一遍（resolveAct）→
// 写一段叙事，或给一条提议等玩家点「就这么办」，或说明为什么做不了。
// 这一步本身不花时间、不改任何数值；点了提议才走现有功能，规则和直接点按钮一样。
import {
  ACT_INPUT_MAX,
  actPromptVars,
  actSchema,
  parsePrompt,
  renderPrompt,
  resolveAct,
  type ActOutput,
  type GameState,
} from '@cg-game/engine'
import type { ChatMessage } from '@cg-game/llm'
import { useGameStore } from '../game/store'
import { checkReady, getLlmClient } from '../llm'
import { localRegionId, wanderIn } from '../map/flow'
import { promptFiles } from '../prompts/files'
import type { NarrativeEntry } from '../shell/types'
import { visitMarket } from '../trade/flow'

/** 等 AI 多久 */
export const ACT_TIMEOUT_MS = 60_000
/** 「刚才的经过」最多取几条、合计多少字 */
const STORY_MAX_ENTRIES = 6
const STORY_MAX_CHARS = 800

const store = () => useGameStore.getState()
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** 第几次提交：开新游戏后旧请求回来时，不能动新请求的忙碌状态 */
let seq = 0

/** 现在能不能接受玩家的自由行动：正忙、坐化、战斗、交易、交际、有待选事件、游历中都不行 */
function idle(): boolean {
  const s = store()
  return !s.act?.busy && s.game.status !== 'dead' && !s.combat && !s.trade && !s.social && !s.pendingEvent && !s.wanderBusy && !s.mapProgress
}

/** 刚才的经过：最近几条旁白和行动（系统提示不算），按时间顺序 */
function recentStory(entries: readonly NarrativeEntry[]): string {
  const lines: string[] = []
  let length = 0
  for (let i = entries.length - 1; i >= 0 && lines.length < STORY_MAX_ENTRIES; i--) {
    const e = entries[i]!
    if (e.kind === 'system') continue
    const line = e.kind === 'action' ? `你：${e.text}` : e.text
    // 换行符也算进字数；最新一条单独就超长时只留它的结尾
    const room = STORY_MAX_CHARS - length - (lines.length > 0 ? 1 : 0)
    if (line.length > room) {
      if (lines.length === 0) lines.push(line.slice(-room))
      break
    }
    length += line.length + (lines.length > 0 ? 1 : 0)
    lines.push(line)
  }
  return lines.reverse().join('\n')
}

/** 问 AI 这句话是什么意思；没配置、超时、输出不合格都抛错 */
async function askAct(game: GameState, text: string, story: string): Promise<ActOutput> {
  const file = promptFiles.find((f) => f.moduleDir === 'events' && f.name === 'act.md')
  if (!file) throw new Error('找不到提示词 act.md')
  const { meta, body } = parsePrompt(file.source)
  const rendered = renderPrompt(body, actPromptVars(game, text, story))
  if (rendered.missing.length > 0) throw new Error(`提示词变量未填：${rendered.missing.join('、')}`)
  const messages: ChatMessage[] = [{ role: 'user', content: rendered.text }]

  const ctrl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort()
      reject(new Error(`超时（${Math.round(ACT_TIMEOUT_MS / 1000)} 秒）`))
    }, ACT_TIMEOUT_MS)
  })
  try {
    const r = await Promise.race([
      getLlmClient().generateObject({ tier: meta.model ?? 'fast', temperature: meta.temperature, label: 'events:act', messages, schema: actSchema, signal: ctrl.signal }),
      timeout,
    ])
    return r.object as ActOutput
  } finally {
    clearTimeout(timer)
  }
}

/** 没配置 AI 时返回原因 */
function notReadyReason(): string | null {
  const file = promptFiles.find((f) => f.moduleDir === 'events' && f.name === 'act.md')
  return file ? checkReady(parsePrompt(file.source).meta.model ?? 'fast') : null
}

/** 玩家在输入框里发了一句话 */
export async function submitAct(input: string): Promise<void> {
  const text = input.trim().slice(0, ACT_INPUT_MAX)
  if (!text || !idle()) return
  const { game, entries } = store()
  const story = recentStory(entries)
  store().appendEntry('action', text)
  // 上一条没点的提议作废
  store().setAct(null)

  const notReady = notReadyReason()
  if (notReady) {
    store().appendEntry('system', `无法推演：${notReady}。请先到设置页（#/settings）完成 LLM 配置。`)
    return
  }

  const mine = ++seq
  store().setAct({ busy: true, proposal: null })
  /** 中途开了新游戏或坐化了：结果丢掉 */
  const stale = () => mine !== seq || store().game.seed !== game.seed || store().game.status === 'dead'
  try {
    const output = await askAct(game, text, story)
    if (stale()) return
    const result = resolveAct(store().game, output)
    if (result.kind === 'story') store().appendEntry('narration', result.narration)
    else if (result.kind === 'refused') store().appendEntry('system', result.reason)
    else {
      const { kind: _, ...proposal } = result
      store().setAct({ busy: false, proposal })
      return
    }
    store().setAct(null)
  } catch (e) {
    if (stale()) return
    store().appendEntry('system', `推演未成：${errorMessage(e)}`)
    store().setAct(null)
  } finally {
    // 上面丢掉结果时也要解除忙碌（开新游戏已经清过；这里管坐化的情况）
    if (mine === seq && store().act?.busy) store().setAct(null)
  }
}

/** 「就这么办」：清掉提议，转去执行现有功能 */
export async function acceptAct(): Promise<void> {
  const proposal = store().act?.proposal
  if (!proposal || !idle()) return
  store().setAct(null)
  // 提议可能放了一阵（期间打过坐、挪过地方），按现在的情况再核一遍
  const checked = resolveAct(store().game, { intent: proposal.action, years: proposal.years })
  if (checked.kind === 'refused') {
    store().appendEntry('system', checked.reason)
    return
  }
  switch (proposal.action) {
    case 'wander': {
      const id = localRegionId(store().game)
      if (id) await wanderIn(id)
      return
    }
    case 'meditate':
      store().meditate(proposal.years ?? 1)
      return
    case 'breakthrough':
      store().breakthrough()
      return
    case 'market':
      await visitMarket()
      return
  }
}

/** 「作罢」 */
export function declineAct(): void {
  if (store().act?.proposal) store().setAct(null)
}
