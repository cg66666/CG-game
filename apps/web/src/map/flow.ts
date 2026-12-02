// 地图的前端流程：
// 1. 天地初开 / 突破后扩展 / 道境身死回档后补细分：按 mapTasks 的批次调 AI（先最高一级 1 次，再其余批次并发，上限 MAP_GEN.concurrency），
//    显示进度遮罩；没配置 LLM 或某批失败就用占位名继续，失败的批次留着，可以在地图面板单独重试；
// 2. 游历：前往 → 掷事件 → 无事 / 可避免事件（事件卡）/ 不可避免事件（直接开打）。
import { useEffect } from 'react'
import {
  MAP_GEN,
  applyDetails,
  applyTask,
  detailKey,
  detailNotices,
  fallbackItemData,
  finishItemIncident,
  detailTasks,
  detailsSchemaFor,
  EVENT_TABLE,
  currentLocation,
  geoMapOf,
  mapSchemaFor,
  mapTasks,
  parsePrompt,
  planDetailTask,
  planMapTask,
  recordDetailFailure,
  renderPrompt,
  rollTravelEvent,
  scaleName,
  scheduleDetailRetries,
  taskKey,
  travelTo,
  wander,
  type ActionResult,
  type DetailRequest,
  type DetailTask,
  type MapRequest,
  type TravelEvent,
  type MapTask,
} from '@cg-game/engine'
import type { ChatMessage, ModelTier } from '@cg-game/llm'
import { EVENT_RUNNERS } from '../events'
import { nameIncidentItem, narrateIncident } from '../events/incident'
import { useGameStore } from '../game/store'
import { checkReady, getLlmClient } from '../llm'
import { promptFiles } from '../prompts/files'

const store = () => useGameStore.getState()

interface LoadedPrompt {
  tier: ModelTier
  temperature: number | undefined
  body: string
}

type PromptFile = MapRequest['promptFile'] | DetailRequest['promptFile']
const PROMPT_NAMES: PromptFile[] = ['world.md', 'region-children.md', 'region-parent.md', 'region-subtree.md', 'locations-detail.md', 'regions-detail.md']

function loadMapPrompts(): Record<PromptFile, LoadedPrompt> {
  const out = {} as Record<PromptFile, LoadedPrompt>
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

/** 并发池：最多 limit 个同时跑，每个任务自己处理错误 */
async function runPool<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < items.length) await fn(items[next++]!)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

let running = false
let rerun = false

const hasMap = () => store().game.map !== undefined

/**
 * 跑地图任务：没有地图先建骨架，级别不对先同步整理（突破扩展 / 回档补细分），再按 mapTasks 的批次做：
 * - 最高一级区域（name）排第一，单独先跑——其余批次要用它定下的格子名；做完后其余批次并发跑，上限 MAP_GEN.concurrency；
 * - 没配置 LLM：什么都不调，保持占位名（任务留着，地图面板上「地名未生成，点此重试」）；
 * - 某一批失败：那一块保持占位名、named: false，其他批次照常；最高一级失败则停下；失败的批次以后可以单独重试；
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
  const failed = new Set<string>()
  let firstError: string | null = null
  let notReady: string | null = null
  try {
    const topBefore = geoMapOf(store().game)?.topLevel
    const first = mapTasks(store().game)
    store().setGame(first.game)
    // 向外扩展了：叙事里记一笔
    const topAfter = geoMapOf(first.game)?.topLevel
    if (topBefore !== undefined && topAfter !== undefined && topAfter > topBefore) {
      for (let l = topBefore + 1; l <= topAfter; l++) store().appendEntry('narration', `眼界大开，看到了更广阔的${scaleName(l)}。`)
    }
    if (first.tasks.length === 0) return

    let prompts: Record<PromptFile, LoadedPrompt> | null = null
    try {
      prompts = loadMapPrompts()
      for (const tier of new Set(Object.values(prompts).map((p) => p.tier))) notReady ??= checkReady(tier)
    } catch (e) {
      notReady = errorMessage(e)
    }
    if (notReady || !prompts) {
      store().appendEntry('system', `地名未能生成（${notReady}），暂用占位名。可先到设置页（#/settings）完成 LLM 配置，再在地图面板点「地名未生成，点此重试」。`)
      return
    }

    const title = reason === 'init' ? '天地初开' : reason === 'expand' ? '眼界大开' : '重绘山河'
    const total = first.tasks.length
    let done = 0
    store().setMapProgress({ title, done, total })
    const client = getLlmClient()

    const runOne = async (task: MapTask) => {
      if (store().game.seed !== seed) return
      try {
        const req = planMapTask(store().game, task)
        const p = prompts![req.promptFile]
        const r = await client.generateObject({
          tier: p.tier,
          temperature: p.temperature,
          label: `map:${task.kind}`,
          messages: render(p, req.vars),
          schema: mapSchemaFor(req.shape) as never,
        })
        if (store().game.seed !== seed) return
        store().setGame(applyTask(store().game, task, r.object as never))
      } catch (e) {
        if (store().game.seed !== seed) return
        failed.add(taskKey(task))
        firstError ??= errorMessage(e)
      }
      done++
      store().setMapProgress({ title, done, total })
    }

    for (let guard = 0; guard < 50; guard++) {
      if (store().game.seed !== seed) return
      const { game, tasks } = mapTasks(store().game)
      if (game !== store().game) store().setGame(game)
      const todo = tasks.filter((t) => !failed.has(taskKey(t)))
      if (todo.length === 0) break
      const topFirst = todo[0]!.kind === 'name'
      await runPool(topFirst ? [todo[0]!] : todo, MAP_GEN.concurrency, runOne)
      if (topFirst && failed.has(taskKey(todo[0]!))) break // 最高一级没名字，其余批次没有意义
    }
    if (failed.size > 0 && store().game.seed === seed) {
      store().appendEntry('system', `有 ${failed.size} 处地名未能生成（${firstError}），暂用占位名。可在地图面板点「地名未生成，点此重试」。`)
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

// ---- 详细描述的懒加载（不阻塞游戏） ----

let detailRunning = false
let detailRerun = false
let detailTimer: ReturnType<typeof setTimeout> | null = null
let notReadyNoted = false

/**
 * 检查一遍还缺的详细描述：按失败记录算出现在该做哪些（scheduleDetailRetries），
 * 失败满次数的第一次提示「打听未果」，并为还在等待重试的定一个定时检查。返回现在该做的任务；不该检查时返回 null。
 */
function checkDetailSchedule(): DetailTask[] | null {
  const st = store()
  if (!st.game.map || st.mapProgress || st.game.status === 'dead') return null
  const d = st.mapDetail
  const sched = scheduleDetailRetries(detailTasks(st.game), d.failed, Date.now())
  const notes = detailNotices({ run: [], exhausted: sched.exhausted }, d.failed, d.announced, d.exhaustedNotified)
  if (notes.exhausted) {
    store().appendEntry('system', notes.exhausted)
    store().patchMapDetail((x) => ({ ...x, exhaustedNotified: [...new Set([...x.exhaustedNotified, ...notes.exhaustedKeys])] }))
  }
  if (detailTimer !== null) clearTimeout(detailTimer)
  detailTimer = null
  if (sched.waitMs !== null) {
    detailTimer = setTimeout(() => {
      detailTimer = null
      void runDetailTasks()
    }, sched.waitMs + 50)
  }
  const busy = new Set(d.pending)
  return sched.run.filter((t) => !busy.has(detailKey(t)))
}

/**
 * 补详细描述：主角走到的地点（count 1）、第一次进入的郡县下面的乡野（一次一批），开局为起点生成一次，每个只生成一次。
 * 不阻塞游戏：叙事里每个任务只在第一次开始时加一条「你向当地人打听此地风物……」（自动重试不再重复），
 * 地图信息卡上显示「正在打听……」，生成完自动出现；
 * 失败的自动重试：距上次失败超过 MAP_DETAIL_RETRY.retryAfterMs 才重试，失败满 maxFailures 次停下并加一条「打听未果」，
 * 之后只能在信息卡 / 「当前所在」区块上手动重试（会把次数清零）。失败状态不存档。
 * 每次检查：抵达新地点、地图树变化、页面加载（含从设置页回来）、联网、定时到点。生成地图时先不做（地名要先命名）。
 */
export async function runDetailTasks(): Promise<void> {
  if (detailRunning) {
    detailRerun = true
    return
  }
  const tasks = checkDetailSchedule()
  if (!tasks || tasks.length === 0) return
  detailRunning = true
  const seed = store().game.seed
  try {
    let prompts: Record<PromptFile, LoadedPrompt> | null = null
    let notReady: string | null = null
    try {
      prompts = loadMapPrompts()
      for (const tier of new Set(Object.values(prompts).map((p) => p.tier))) notReady ??= checkReady(tier)
    } catch (e) {
      notReady = errorMessage(e)
    }
    if (notReady || !prompts) {
      // 没配置好不算失败，不记次数；提示一次，配置好后（回到游戏页、或信息卡上点重试）自然会做
      if (!notReadyNoted) {
        notReadyNoted = true
        store().appendEntry('system', `无法打听当地风物（${notReady}）。可先到设置页（#/settings）完成 LLM 配置。`)
      }
      return
    }
    notReadyNoted = false

    const d0 = store().mapDetail
    const notes = detailNotices({ run: tasks, exhausted: [] }, d0.failed, d0.announced, d0.exhaustedNotified)
    const keys = tasks.map(detailKey)
    store().patchMapDetail((x) => ({
      ...x,
      pending: [...new Set([...x.pending, ...keys])],
      announced: [...new Set([...x.announced, ...notes.startKeys])],
    }))
    if (notes.start) store().appendEntry('narration', '你向当地人打听此地风物……')

    const client = getLlmClient()
    await runPool(tasks, MAP_GEN.concurrency, async (task) => {
      const key = detailKey(task)
      let error: string | null = null
      try {
        const req = planDetailTask(store().game, task)
        const p = prompts![req.promptFile]
        const r = await client.generateObject({
          tier: p.tier,
          temperature: p.temperature,
          label: `map:detail-${task.kind}`,
          messages: render(p, req.vars),
          schema: detailsSchemaFor(req.count) as never,
        })
        if (store().game.seed !== seed) return
        store().setGame(applyDetails(store().game, task, r.object as never))
      } catch (e) {
        error = errorMessage(e)
      } finally {
        if (store().game.seed === seed) {
          store().patchMapDetail((x) => {
            const { [key]: _gone, ...rest } = x.failed
            void _gone
            return {
              ...x,
              pending: x.pending.filter((k) => k !== key),
              failed: error === null ? rest : recordDetailFailure(x.failed, key, Date.now(), error),
            }
          })
        }
      }
    })
  } finally {
    detailRunning = false
    if (store().game.seed === seed) checkDetailSchedule() // 失败满次数的提示、等待重试的定时
    if (detailRerun) {
      detailRerun = false
      void runDetailTasks()
    }
  }
}

/** 手动重试一个详细描述（键见引擎的 detailKey）：失败次数清零，重新开始 */
export function retryDetail(key: string): void {
  store().patchMapDetail((d) => {
    const { [key]: _gone, ...rest } = d.failed
    void _gone
    return { ...d, failed: rest, exhaustedNotified: d.exhaustedNotified.filter((k) => k !== key) }
  })
  notReadyNoted = false
  void runDetailTasks()
}

/** 保持地图和境界同步：没有地图时天地初开，境界变了（突破、道境身死回档）时扩展或补细分 */
export function useMapSync() {
  const hasMapNow = useGameStore((s) => s.game.map !== undefined)
  const realmId = useGameStore((s) => s.game.realm.realmId)
  const seed = useGameStore((s) => s.game.seed)
  useEffect(() => {
    void runMapTasks()
  }, [hasMapNow, realmId, seed])

  // 详细描述：页面加载（含从设置页回来）、走到新地点、地名生成完（树变了）、生成地图结束时检查有没有缺的；联网时也查一次
  const root = useGameStore((s) => s.game.map?.root)
  const locationId = useGameStore((s) => s.game.map?.locationCellId)
  const generating = useGameStore((s) => s.mapProgress !== null)
  useEffect(() => {
    if (!generating) void runDetailTasks()
  }, [root, locationId, generating])
  useEffect(() => {
    const onOnline = () => void runDetailTasks()
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [])
}

// ---- 游历 ----

/** 能不能前往：不在战斗、没有待选事件、不在生成地图、没坐化、有地图 */
export function canTravelNow(s: ReturnType<typeof useGameStore.getState>): boolean {
  return !s.combat && !s.pendingEvent && !s.mapProgress && !s.wanderBusy && s.game.status === 'alive' && s.game.map !== undefined
}

/** 前往任意一个最低一级的地点：移动（按距离花年数，得保底经验）→ 掷事件 → 无事 / 事件卡 / 直接开打 */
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
  // 路上坐化（寿元耗尽）后不再掷途中事件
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
  store().appendEntry('narration', unavoidableText(ev))
  await runEvent(ev)
}

/** 事件分发：按类型找到前端入口（apps/web/src/events/），处理完这件事，这次游历 / 赶路就结束 */
export async function runEvent(ev: TravelEvent): Promise<void> {
  await EVENT_RUNNERS[ev.type]({ event: ev, appendEntry: store().appendEntry })
}

/** 不可避免的事件开始时写进叙事的话：战斗是伏击，其他类型写预兆（如天灾） */
function unavoidableText(ev: TravelEvent): string {
  if (ev.type === 'combat') return ev.context === 'wander' ? '游历途中遭遇伏击，避无可避。' : '途中遭遇伏击，避无可避。'
  return `【${EVENT_TABLE[ev.type].name}】${ev.omen}`
}

/**
 * 游历：在一片最低一级区域（乡野）里一直走，直到遇上第一件事为止（见引擎 wander）。
 * 不在这片区域里会先赶路；遇事时可避免的显示事件卡，不可避免的直接开战；没遇事（或坐化）就结束。
 * 战斗中、事件待选、生成地图中不能游历。
 */
export async function wanderIn(regionId: string): Promise<void> {
  const st = store()
  if (!canTravelNow(st)) return
  let r: ReturnType<typeof wander>
  try {
    r = wander(st.game, regionId)
  } catch (e) {
    st.appendEntry('system', errorMessage(e))
    return
  }
  store().commitResult({ game: r.game, events: r.events })
  // 游历中的非交互小事件：写在游历汇总之后、交互事件卡之前；按顺序流式写一段经历，再追加汇总事件
  if (r.incidents.length > 0) {
    const seed = r.game.seed
    store().setWanderBusy(true)
    try {
      const previous: string[] = []
      for (const incident of r.incidents) {
        let inc = incident
        // 收获是实物：先让 AI 起名（失败用占位名），再放进行囊，然后才写经历（经历里写得到的物品）
        if (inc.pendingItem) {
          const named = (await nameIncidentItem(inc)) ?? fallbackItemData(inc.pendingItem)
          if (store().game.seed !== seed) return
          const done = finishItemIncident(store().game, inc, named)
          store().setGame(done.game)
          inc = done.incident
        }
        const text = await narrateIncident(inc, seed, previous)
        if (text) previous.push(text)
        if (store().game.seed !== seed) return
        for (const e of inc.events) store().appendEntry(e.kind === 'narration' ? 'narration' : 'system', e.text)
      }
    } finally {
      store().setWanderBusy(false)
    }
  }
  if (r.game.status === 'dead' || !r.event) return
  if (r.event.avoidable) {
    store().setPendingEvent(r.event)
    return
  }
  store().appendEntry('narration', unavoidableText(r.event))
  await runEvent(r.event)
}

/** 当前所在的最低一级区域（乡野）的 id；没有地图返回 undefined */
export function localRegionId(game: ReturnType<typeof useGameStore.getState>['game']): string | undefined {
  return currentLocation(game)?.region.id
}

/** 选择「前去一探」：按事件类型分发到对应的入口（战斗用事件里定好的安排开战，其余是占位模块，只追加一句占位结果） */
export async function acceptEvent(): Promise<void> {
  const ev = store().pendingEvent
  if (!ev) return
  store().setPendingEvent(null)
  store().appendEntry('action', '前去一探')
  await runEvent(ev)
}

/** 选择「绕道而行」：事件作废（战斗安排的随机数已经用掉，不会重来同一场） */
export function avoidEvent(): void {
  const ev = store().pendingEvent
  if (!ev) return
  store().setPendingEvent(null)
  const name = currentLocation(store().game)?.cell.name ?? '目的地'
  store().appendEntry('action', '绕道而行')
  store().appendEntry(
    'narration',
    ev.type === 'combat'
      ? ev.context === 'wander'
        ? `你察觉前路有异，转而避开，这次游历就到此为止，停在${name}。`
        : `你察觉前路有异，转而绕道，平安抵达${name}。`
      : ev.context === 'wander'
        ? `你不为所动，转身离去，这次游历就到此为止，停在${name}。`
        : `你不为所动，继续赶路，平安抵达${name}。`,
  )
}
