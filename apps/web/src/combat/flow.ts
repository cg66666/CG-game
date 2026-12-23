// 一场战斗的完整流程：定安排 → 生成敌人 → （叙事 → 抉择）× N → 判定 → 结局叙事 → 结算。
// 任何一步出错（含取消）都只追加一条系统提示，本次历练作废：不结算，不花时间。
import {
  ageOf,
  applyBattleResult,
  bestOption,
  choiceSchemaFor,
  enemyKindText,
  enemyRealmVars,
  enemySchemaFor,
  formatRealm,
  formatRealmStatus,
  artifactsPromptText,
  battlePowerText,
  lootPromptText,
  locationTerrainText,
  originPromptText,
  placePromptText,
  recentPromptText,
  rememberRecent,
  sceneEntry,
  rollPassives,
  ESCAPE_CHOICE_TEXT,
  OUTCOME_LABELS,
  RATING_LABELS,
  parsePrompt,
  planBattle,
  realmSystemText,
  renderPrompt,
  resolveBattle,
  rollActiveEscape,
  TIER_LABELS,
  timeoutAnswer,
  type BattleOutcome,
  type BattlePlan,
  type Choice,
  type ChoicePlan,
  type Enemy,
} from '@cg-game/engine'
import type { ChatMessage, LlmClient, ModelTier } from '@cg-game/llm'
import { useGameStore, type CombatChoiceUi, type CombatPhase } from '../game/store'
import { checkReady, getLlmClient } from '../llm'
import { promptFiles } from '../prompts/files'

interface LoadedPrompt {
  tier: ModelTier
  temperature: number | undefined
  body: string
}

const PROMPT_FILES = {
  enemy: 'enemy.md',
  narrateToChoice: 'narrate-to-choice.md',
  choice: 'choice.md',
  narrateEnding: 'narrate-ending.md',
} as const
type PromptKey = keyof typeof PROMPT_FILES

/** 读取并解析战斗提示词；档位和温度取各自的 frontmatter */
export function loadCombatPrompts(): Record<PromptKey, LoadedPrompt> {
  const out = {} as Record<PromptKey, LoadedPrompt>
  for (const key of Object.keys(PROMPT_FILES) as PromptKey[]) {
    const name = PROMPT_FILES[key]
    const file = promptFiles.find((f) => f.moduleDir === 'combat' && f.name === name)
    if (!file) throw new Error(`找不到战斗提示词 ${name}`)
    const { meta, body } = parsePrompt(file.source)
    out[key] = { tier: meta.model ?? 'fast', temperature: meta.temperature, body }
  }
  return out
}

/** 渲染提示词，变量缺失就报错（变量必须全部填上） */
function render(p: LoadedPrompt, vars: Record<string, string>): ChatMessage[] {
  const { text, missing } = renderPrompt(p.body, vars)
  if (missing.length > 0) throw new Error(`提示词变量未填：${missing.join('、')}`)
  return [{ role: 'user', content: text }]
}

const store = () => useGameStore.getState()

/** 更新战斗界面状态（只在这场战斗还是当前战斗时生效） */
function patchCombat(ctrl: AbortController, patch: { phase?: CombatPhase; choice?: CombatChoiceUi | undefined }) {
  useGameStore.setState((s) => (s.combat?.abort === ctrl ? { combat: { ...s.combat, ...patch } } : {}))
}

/** 流式叙事：追加一条 narration 条目，边生成边更新文字，返回完整文字 */
async function streamNarration(
  client: LlmClient,
  p: LoadedPrompt,
  vars: Record<string, string>,
  label: string,
  signal: AbortSignal,
): Promise<string> {
  const messages = render(p, vars)
  store().appendEntry('narration', '')
  let acc = ''
  const r = await client.streamText({
    tier: p.tier,
    temperature: p.temperature,
    label,
    messages,
    signal,
    onDelta: (d) => {
      acc += d
      store().updateLastEntry(acc)
    },
  })
  const text = r.text.trim()
  store().updateLastEntry(text)
  signal.throwIfAborted()
  return text
}

/** 随机打乱 0..n-1 的顺序（只影响界面上选项的排列，不动游戏随机数），避免 AI 总把上策放在第一个 */
function shuffledOrder(n: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j]!, order[i]!]
  }
  return order
}

/**
 * 等玩家选；选项在界面上打乱顺序显示，返回的 index 是原选项的下标（已换算）；
 * 限时的到点自动按超时处理（视为选了败招，不算逃跑）。
 * 界面上 AI 选项下面还有代码固定加的「设法脱身（逃跑）」按钮：选了返回 escape: true，index 是评级最低的选项（逃跑失败时按它处理），由调用方掷骰定成败。
 */
function waitForChoice(
  ctrl: AbortController,
  choice: Choice,
  cp: ChoicePlan,
): Promise<{ index: number; timedOut: boolean; escape: boolean }> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer)
      ctrl.signal.removeEventListener('abort', onAbort)
    }
    const finish = (index: number, timedOut: boolean, escape = false) => {
      cleanup()
      resolve({ index, timedOut, escape })
    }
    const onAbort = () => {
      cleanup()
      reject(ctrl.signal.reason ?? new DOMException('已取消', 'AbortError'))
    }
    if (ctrl.signal.aborted) return onAbort()
    ctrl.signal.addEventListener('abort', onAbort)

    const seconds = cp.timed ? cp.timeLimitSeconds : null
    let done = false
    // order[k] 是界面上第 k 个选项对应的原选项下标
    const order = shuffledOrder(choice.options.length)
    const ui: CombatChoiceUi = {
      prompt: choice.prompt,
      options: order.map((i) => choice.options[i]!.text),
      deadline: seconds === null ? null : Date.now() + seconds * 1000,
      totalSeconds: seconds,
      resolve: (index) => {
        if (done || index < 0 || index >= choice.options.length) return
        done = true
        finish(order[index]!, false)
      },
      escape: () => {
        if (done) return
        done = true
        finish(timeoutAnswer(choice), false, true)
      },
    }
    if (seconds !== null) {
      timer = setTimeout(() => {
        if (done) return
        done = true
        finish(timeoutAnswer(choice), true)
      }, seconds * 1000)
    }
    patchCombat(ctrl, { phase: 'choosing', choice: ui })
  })
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** 已知对手（如交易里抢夺的行商）：身份已经生成好，不再调用 enemy.md 现生成敌人；战利品由调用方另行结算 */
export interface KnownOpponent {
  name: string
  /** 称号或身份，如「行商」 */
  title: string
  /** 外貌与气息 */
  appearance: string
  /** 动手时的手段（1–3 样） */
  abilities: string[]
  /** 遭遇的具体小场景与景物意象（交易遭遇时 AI 写的）；没有就用所在地 */
  scene?: string
  mood?: string
}

/** 开战的选项 */
export interface StartBattleOptions {
  /** 预先定好的安排（游历事件选择参加后传入）；不传就在当前所在地现掷一场 */
  plan?: BattlePlan
  /** 已知对手：传了就跳过「生成敌人」，用它当敌人（plan 里的强弱照用，应当 hasLoot = false） */
  opponent?: KnownOpponent
  /** 战斗结算之后调用一次（没开打、出错或取消时不调用） */
  onSettled?: (info: { plan: BattlePlan; enemy: Enemy; outcome: BattleOutcome }) => void
}

async function runBattle(
  ctrl: AbortController,
  prompts: Record<PromptKey, LoadedPrompt>,
  given: BattlePlan | undefined,
  opponent: KnownOpponent | undefined,
  onSettled: StartBattleOptions['onSettled'],
): Promise<BattleOutcome> {
  const signal = ctrl.signal
  const client = getLlmClient()

  // 1. 定好这一场的安排；随机数状态立即写回，作废后再来也不会重复同一场。
  // 游历事件的安排在掷事件时已经定好、随机数也已写回，这里直接用；主动历练取当前所在格子的地形
  const planned = given ? { plan: given, game: store().game } : planBattle(store().game, { terrain: locationTerrainText(store().game) })
  if (!given) store().setGame(planned.game)
  const plan: BattlePlan = planned.plan
  const { game } = planned
  const base = {
    realmSystem: realmSystemText(),
    playerRealm: formatRealmStatus(game.realm),
    playerAge: String(ageOf(game.time)),
    terrain: plan.terrain,
    tier: TIER_LABELS[plan.tier],
    // 实力对比：主角战力（含属性实物）与敌人战力的比值
    power: battlePowerText(game, plan),
  }

  // 2. 生成敌人（已知对手直接用，不再生成）
  patchCombat(ctrl, { phase: 'preparing' })
  const enemyRealmText = formatRealm(plan.enemyRealm)
  const generateEnemy = async (): Promise<Enemy> => {
    const er = await client.generateObject({
      tier: prompts.enemy.tier,
      temperature: prompts.enemy.temperature,
      label: 'combat:enemy',
      messages: render(prompts.enemy, {
        realmSystem: base.realmSystem,
        playerRealm: base.playerRealm,
        enemyRealm: enemyRealmText,
        tier: base.tier,
        kind: enemyKindText(plan),
        ...enemyRealmVars(plan),
        terrain: plan.terrain,
        element: plan.element,
        loot: lootPromptText(plan),
        // 按境界关联地域：敌人按敌人境界、战利品按品级；环境按所在地点
        here: placePromptText(game),
        enemyOrigin: originPromptText(game, plan.enemyRealm.realmId),
        lootOrigin: plan.lootGrade ? originPromptText(game, plan.lootGrade) : '无',
        recent: recentPromptText(game.recent, plan.hasLoot ? ['scenes', 'characters', 'items'] : ['scenes', 'characters']),
      }),
      schema: enemySchemaFor(plan.hasLoot, { characters: game.recent?.characters, items: plan.hasLoot ? game.recent?.items : [] }),
      signal,
    })
    signal.throwIfAborted()
    return er.object
  }
  const placeName = plan.terrain.replace(/（.*$/, '') || plan.terrain
  const enemy: Enemy = opponent
    ? {
        name: opponent.name,
        title: opponent.title,
        appearance: opponent.appearance,
        abilities: opponent.abilities.length > 0 ? opponent.abilities.slice(0, 3) : ['随身兵刃'],
        scene: opponent.scene || placeName,
        mood: opponent.mood ?? '',
      }
    : await generateEnemy()
  // 新出现的环境、人物、物品写进去重缓存（已知对手在交易遭遇时已经记过）
  if (!opponent) {
    store().setGame(
      rememberRecent(store().game, {
        scenes: [sceneEntry(enemy.scene, enemy.mood)],
        characters: [enemy.name],
        items: plan.hasLoot ? [enemy.loot?.name] : [],
      }),
    )
  }
  const sceneText = enemy.mood ? `${enemy.scene}，${enemy.mood}` : enemy.scene
  store().appendEntry('system', `遭遇 ${enemy.name}（${enemy.title}，${enemyRealmText}）`)
  const enemyText = `${enemy.name}，${enemy.title}，${enemyRealmText}。${enemy.appearance.replace(/[。.]+$/, '')}。能力：${enemy.abilities.join('；')}`

  // 3. 叙事与抉择（选了低评级、超时都不中断，后面的抉择照常出现，最后一起掷骰）
  const story: string[] = []
  const choiceLines: string[] = []
  const answers: { rating: number; best: number }[] = []
  // 结局叙事之后的复盘，每次抉择一行
  const reviewLines: string[] = []
  // 主动逃跑成功：战斗立刻结束，后面的抉择不再出现
  let escaped = false
  const storyText = () => (story.length > 0 ? story.join('\n\n') : '（无）')

  for (const cp of plan.choices) {
    patchCombat(ctrl, { phase: 'narrating', choice: undefined })
    const segment = await streamNarration(
      client,
      prompts.narrateToChoice,
      {
        realmSystem: base.realmSystem,
        playerRealm: base.playerRealm,
        playerAge: base.playerAge,
        enemy: enemyText,
        terrain: base.terrain,
        scene: sceneText,
        story: storyText(),
        tier: base.tier,
        power: base.power,
      },
      'combat:narrate',
      signal,
    )
    story.push(segment)

    const cr = await client.generateObject({
      tier: prompts.choice.tier,
      temperature: prompts.choice.temperature,
      label: 'combat:choice',
      messages: render(prompts.choice, {
        playerRealm: base.playerRealm,
        enemy: enemyText,
        story: storyText(),
        timed: cp.timed ? '限时' : '不限时',
      }),
      schema: choiceSchemaFor(cp.timed),
      signal,
    })
    signal.throwIfAborted()
    const choice = cr.object

    const picked = await waitForChoice(ctrl, choice, cp)
    const option = choice.options[picked.index]!
    if (picked.escape) {
      // 玩家选了「设法脱身」：用游戏随机数掷主动逃跑成功率（随机数立即写回）
      const roll = rollActiveEscape(store().game)
      store().setGame(roll.game)
      const best = bestOption(choice)
      const head = `局面：${choice.prompt}；线索：${choice.clue}；你选择了：${ESCAPE_CHOICE_TEXT}`
      if (roll.success) {
        store().appendEntry('action', `你选择了：${ESCAPE_CHOICE_TEXT}，脱身成功`)
        choiceLines.push(`${head}（成功）`)
        reviewLines.push(`抉择复盘：你选择${ESCAPE_CHOICE_TEXT}——成功`)
        story.push(`（你选择了：${ESCAPE_CHOICE_TEXT}，成功脱身）`)
        escaped = true
        break
      }
      // 失败：这次抉择按选了评级最低的选项处理，战斗继续
      store().appendEntry('action', `你选择了：${ESCAPE_CHOICE_TEXT}，脱身未成`)
      answers.push({ rating: option.rating, best: best.rating })
      choiceLines.push(`${head}（未成，视为败招）`)
      reviewLines.push(`抉择复盘：你选择${ESCAPE_CHOICE_TEXT}——未成`)
      story.push(`（你选择了：${ESCAPE_CHOICE_TEXT}，脱身未成）`)
      continue
    }
    store().appendEntry('action', picked.timedOut ? '时间已到，你来不及抉择' : `你选择了：${option.text}`)
    const best = bestOption(choice)
    answers.push({ rating: option.rating, best: best.rating })
    const label = RATING_LABELS[option.rating]
    const bestText = `最佳：${best.text}（${RATING_LABELS[best.rating]}）`
    choiceLines.push(
      picked.timedOut
        ? `局面：${choice.prompt}；线索：${choice.clue}；超时未选，视为选了：${option.text}（${label}）`
        : `局面：${choice.prompt}；线索：${choice.clue}；你选择了：${option.text}（评级：${label}；理由：${option.reason}）`,
    )
    reviewLines.push(
      picked.timedOut
        ? `抉择复盘：超时未选，视为选了「${option.text}」——${label}（线索：${choice.clue}）；${bestText}`
        : `抉择复盘：你选了「${option.text}」——${label}（线索：${choice.clue}）；${bestText}`,
    )
    // 让后文知道玩家做了什么
    story.push(`（${picked.timedOut ? `你来不及抉择，被迫${option.text}` : `你选择了：${option.text}`}）`)
  }

  // 4. 判定结果，写结局
  patchCombat(ctrl, { phase: 'ending', choice: undefined })
  // 这一战触发的实物和被动功法（各自独立掷骰），再按它们的加成判定结果
  const rolled = rollPassives(store().game, 'combat')
  // 主动逃跑成功的直接是「成功逃遁」；其余按胜率掷骰（输了还可能自动逃掉）
  const resolved: { outcome: BattleOutcome; game: typeof rolled.game } = escaped
    ? { outcome: 'escape', game: rolled.game }
    : resolveBattle(plan, answers, rolled.game, rolled.triggered)
  await streamNarration(
    client,
    prompts.narrateEnding,
    {
      realmSystem: base.realmSystem,
      playerRealm: base.playerRealm,
      playerAge: base.playerAge,
      enemy: enemyText,
      terrain: base.terrain,
      scene: sceneText,
      story: storyText(),
      choices: choiceLines.length > 0 ? choiceLines.join('\n') : '（无）',
      outcome: OUTCOME_LABELS[resolved.outcome],
      power: base.power,
      artifacts: artifactsPromptText(rolled.triggered, resolved.outcome),
    },
    'combat:ending',
    signal,
  )
  // 选完当时不提示评级，结局叙事出来之后再复盘
  for (const line of reviewLines) store().appendEntry('system', line)

  // 5. 结算
  // 战利品只有「有」才算数；遭遇提示里不透露有没有
  store().commitResult(applyBattleResult(resolved.game, plan, resolved.outcome, plan.hasLoot ? enemy.loot : undefined, rolled.triggered))
  onSettled?.({ plan, enemy, outcome: resolved.outcome })
  return resolved.outcome
}

/**
 * 开始一场战斗：游历事件（传入预先定好的 plan）；不传 plan 时在当前所在地现掷一场（目前界面里没有这个入口）。
 * 已在战斗中、事件待选择中、生成地图中、已坐化、设置不可用时不开打。
 * 返回这一战的结果（胜利 / 成功逃遁 / 落败，已经结算过）；没开打、出错或取消返回 null（这时什么也没结算）。
 * 传 opponent 时用这个已知对手，不再生成敌人（交易里抢夺行商、黑吃黑用）。
 */
export async function startBattle(options: StartBattleOptions = {}): Promise<BattleOutcome | null> {
  const st = store()
  if (st.combat || st.pendingEvent || st.mapProgress || st.game.status === 'dead') return null

  let prompts: Record<PromptKey, LoadedPrompt>
  try {
    prompts = loadCombatPrompts()
  } catch (e) {
    st.appendEntry('system', `无法开战：${errorMessage(e)}`)
    return null
  }
  // 已知对手不用「生成敌人」的提示词
  const used = options.opponent ? (Object.keys(prompts) as PromptKey[]).filter((k) => k !== 'enemy').map((k) => prompts[k]) : Object.values(prompts)
  for (const tier of new Set(used.map((p) => p.tier))) {
    const notReady = checkReady(tier)
    if (notReady) {
      st.appendEntry('system', `无法开战：${notReady}。请先到设置页（#/settings）完成 LLM 配置。`)
      return null
    }
  }

  const ctrl = new AbortController()
  st.setCombat({ phase: 'preparing', abort: ctrl })
  try {
    return await runBattle(ctrl, prompts, options.plan, options.opponent, options.onSettled)
  } catch (e) {
    // 开新游戏打断的：状态已清空，不再追加提示
    if (store().combat?.abort !== ctrl) return null
    const msg = ctrl.signal.aborted ? '已取消' : errorMessage(e)
    store().appendEntry('system', `推演失败：${msg}，本次历练作废`)
    return null
  } finally {
    if (store().combat?.abort === ctrl) store().setCombat(null)
  }
}
