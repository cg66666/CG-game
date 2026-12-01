// 地图的前端流程：
// 1. 天地初开 / 突破后扩展 / 道境身死回档后重新细分：按 mapTasks 依次调 AI，显示进度遮罩；没配置 LLM 或调用失败就用占位名继续；
// 2. 游历：前往 → 掷事件 → 无事 / 可避免事件（事件卡）/ 不可避免事件（直接开打）。
import { useEffect } from 'react'
import {
  applyChildren,
  applyNames,
  applyParent,
  currentLocation,
  mapSchemaFor,
  mapTasks,
  parsePrompt,
  planMapTask,
  renderPrompt,
  scaleName,
  travelTo,
  rollTravelEvent,
  type ActionResult,
  type CellsOut,
  type GameState,
  type MapTask,
  type ParentOut,
  type WorldOut,
} from '@cg-game/engine'
import type { ChatMessage, ModelTier } from '@cg-game/llm'
import { startBattle } from '../combat/flow'
import { useGameStore } from '../game/store'
import { checkReady, getLlmClient } from '../llm'
import { promptFiles } from '../prompts/files'

const store = () => useGameStore.getState()

interface LoadedPrompt {
  tier: ModelTier
  temperature: number | undefined
  body: string
}

const PROMPT_NAMES = ['world.md', 'region-children.md', 'region-parent.md'] as const

function loadMapPrompts(): Record<(typeof PROMPT_NAMES)[number], LoadedPrompt> {
  const out = {} as Record<(typeof PROMPT_NAMES)[number], LoadedPrompt>
  for (const name of PROMPT_NAMES) {
    const file = promptFiles.find((f) => f.moduleDir === 'map' && f.name === name)
    if (!file) throw new Error(`找不到地图提示词 ${name}`)
    const { meta, body } = parsePrompt(file.source)
    out[name] = { tier: meta.model ?? 'fast', temperature: meta.temperature, body }
  }
  return out
}

function render(p: LoadedPrompt, vars: Record<string, string>): ChatMessage[] {
  const { text, missing } = renderPrompt(p.body, vars)
  if (missing.length > 0) throw new Error(`提示词变量未填：${missing.join('、')}`)
  return [{ role: 'user', content: text }]
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** 用 AI 结果（或占位名）把一个任务写进状态 */
function applyTask(game: GameState, task: MapTask, result: unknown): GameState {
  if (task.kind === 'name') return applyNames(game, task.regionId, result as WorldOut | CellsOut | ParentOut | undefined)
  if (task.kind === 'parent') return applyParent(game, task.level, result as ParentOut | undefined)
  return applyChildren(game, task.level, result as CellsOut | undefined)
}

/** 向外扩展成功（或用了占位名）后，叙事里记一笔 */
function announce(task: MapTask) {
  if (task.kind === 'parent') store().appendEntry('narration', `眼界大开，看到了更广阔的${scaleName(task.level)}。`)
}

let running = false
let rerun = false

const hasMap = () => store().game.map !== undefined

/**
 * 跑地图任务：没有地图先建骨架，再按 mapTasks 依次做；每做完一个重新算任务（任务之间有依赖）。
 * - 没配置 LLM：缺的区域用占位名建好，命名任务留着（地图面板上「地名未生成，点此重试」）；
 * - 某个任务失败：缺的区域用占位名建好，停下，保持 named: false，以后可以重试；
 * - 中途开了新游戏（种子变了）就静默放弃。
 * reason 只影响遮罩上的标题。
 */
export async function runMapTasks(reason: 'init' | 'expand' | 'retry' = hasMap() ? 'expand' : 'init'): Promise<void> {
  if (running) {
    rerun = true
    return
  }
  running = true
  const seed = store().game.seed
  try {
    const first = mapTasks(store().game)
    store().setGame(first.game)
    if (first.tasks.length === 0) return

    let prompts: ReturnType<typeof loadMapPrompts> | null = null
    let notReady: string | null = null
    try {
      prompts = loadMapPrompts()
      for (const tier of new Set(Object.values(prompts).map((p) => p.tier))) notReady ??= checkReady(tier)
    } catch (e) {
      notReady = errorMessage(e)
    }

    const title = reason === 'init' ? '天地初开' : reason === 'expand' ? '眼界大开' : '重绘山河'
    const total = first.tasks.length
    let done = 0
    if (!notReady) store().setMapProgress({ title, done, total })
    const client = notReady ? null : getLlmClient()

    for (let guard = 0; guard < 30; guard++) {
      if (store().game.seed !== seed) return
      const { game, tasks } = mapTasks(store().game)
      if (game !== store().game) store().setGame(game)
      const task = tasks[0]
      if (!task) break

      if (notReady || !client || !prompts) {
        // 没有 AI：缺的区域先用占位名建好，命名留着
        if (task.kind === 'name') break
        store().setGame(applyTask(game, task, undefined))
        announce(task)
        continue
      }

      try {
        const req = planMapTask(game, task)
        const p = prompts[req.promptFile]
        const r = await client.generateObject({
          tier: p.tier,
          temperature: p.temperature,
          label: `map:${task.kind}`,
          messages: render(p, req.vars),
          schema: mapSchemaFor(req.shape) as never,
        })
        if (store().game.seed !== seed) return
        store().setGame(applyTask(store().game, task, r.object))
        announce(task)
        done++
        store().setMapProgress({ title, done, total })
      } catch (e) {
        if (store().game.seed !== seed) return
        notReady = `生成失败：${errorMessage(e)}`
        // 缺的区域用占位名建好，让游戏能继续
        if (task.kind !== 'name') {
          store().setGame(applyTask(store().game, task, undefined))
          announce(task)
        }
        break
      }
    }
    if (notReady && store().game.seed === seed) {
      store().appendEntry('system', `地名未能生成（${notReady}），暂用占位名。可在地图面板点「地名未生成，点此重试」，或先到设置页（#/settings）完成 LLM 配置。`)
    }
  } finally {
    running = false
    store().setMapProgress(null)
    if (rerun) {
      rerun = false
      void runMapTasks()
    }
  }
}

/** 当前地图里是否还有没生成名字的区域 */
export function hasUnnamedRegion(game: GameState): boolean {
  return game.map?.regions.some((r) => !r.named) ?? false
}

/** 保持地图和境界同步：没有地图时天地初开，境界变了（突破、道境身死回档）时扩展或重新细分 */
export function useMapSync() {
  const hasMapNow = useGameStore((s) => s.game.map !== undefined)
  const realmId = useGameStore((s) => s.game.realm.realmId)
  const seed = useGameStore((s) => s.game.seed)
  useEffect(() => {
    void runMapTasks()
  }, [hasMapNow, realmId, seed])
}

// ---- 游历 ----

/** 能不能前往：不在战斗、没有待选事件、不在生成地图、没坐化、有地图 */
export function canTravelNow(s: ReturnType<typeof useGameStore.getState>): boolean {
  return !s.combat && !s.pendingEvent && !s.mapProgress && s.game.status === 'alive' && s.game.map !== undefined
}

/** 前往 R_o 里的一个格子：移动（花路程年数，得保底经验）→ 掷事件 → 无事 / 事件卡 / 直接开打 */
export async function travel(cellId: string): Promise<void> {
  const st = store()
  if (!canTravelNow(st)) return
  let moved: ActionResult
  try {
    moved = travelTo(st.game, cellId)
  } catch (e) {
    st.appendEntry('system', errorMessage(e))
    return
  }
  st.commitResult(moved)
  // 路上坐化（寿元耗尽）或道境身死回档后不再掷途中事件
  if (store().game.status === 'dead') return
  const rolled = rollTravelEvent(store().game)
  store().setGame(rolled.game)
  const name = currentLocation(rolled.game)?.cell.name ?? '目的地'
  const ev = rolled.event
  if (!ev) {
    store().appendEntry('narration', `一路平安，抵达${name}。`)
    return
  }
  if (ev.avoidable) {
    store().setPendingEvent(ev)
    return
  }
  store().appendEntry('narration', '途中遭遇伏击，避无可避。')
  await startBattle({ plan: ev.plan })
}

/** 选择「前去一探」：用事件里定好的安排进入战斗 */
export async function acceptEvent(): Promise<void> {
  const ev = store().pendingEvent
  if (!ev) return
  store().setPendingEvent(null)
  store().appendEntry('action', '前去一探')
  await startBattle({ plan: ev.plan })
}

/** 选择「绕道而行」：事件作废（战斗安排的随机数已经用掉，不会重来同一场） */
export function avoidEvent(): void {
  const ev = store().pendingEvent
  if (!ev) return
  store().setPendingEvent(null)
  const name = currentLocation(store().game)?.cell.name ?? '目的地'
  store().appendEntry('action', '绕道而行')
  store().appendEntry('narration', `你察觉前路有异，转而绕道，平安抵达${name}。`)
}
