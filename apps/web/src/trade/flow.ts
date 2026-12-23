// 交易流程：游历「交易」事件里的路遇行商，和交际里熟人的买卖与置换（runFriendTrade）。
// 掷来人与货物（引擎 createEncounter / createFriendEncounter）→ AI 写文字（失败退回离线文案）→ 玩家买、卖、置换、讨价、抢夺或绕开 → 离开后返回。
// 数值全由引擎算，这里只管调用 AI、更新界面状态和往叙事里追加条目。交易不耗时（抢夺、黑吃黑的战斗按战斗规则结算）。
import {
  TRADE,
  HAGGLE_RATING_LABELS,
  addFoe,
  ambushOnBuy,
  applyEncounterText,
  applyFriendText,
  applyMarketText,
  attitudeText,
  buyGood,
  canRob,
  checkBuy,
  checkSell,
  checkSwap,
  createEncounter,
  createFriendEncounter,
  effectiveFavor,
  encounterOpponent,
  encounterPromptVars,
  encounterTextSchemaFor,
  enterMarket,
  friendPromptVars,
  friendTextSchemaFor,
  haggleBlockReason,
  haggleChoiceSchemaFor,
  hagglePromptVars,
  isMarketHere,
  locationTerrainText,
  marketNeedsText,
  marketPromptVars,
  marketTextSchemaFor,
  merchantFoe,
  offlineHaggleChoice,
  rememberEncounter,
  parsePrompt,
  pendingOf,
  planBattle,
  renderPrompt,
  resolveHaggle,
  saveMarketEncounter,
  sellItem,
  settleBanditWin,
  settleRobWin,
  settleTradeLoss,
  swapGood,
  type BattleOutcome,
  type FoeSeed,
  type FriendTextOutput,
  type GameState,
  type HaggleChoice,
  type PendingItem,
  type TradeEncounter,
  type TradeOpponent,
  type TradeSide,
  type TradeWho,
} from '@cg-game/engine'
import type { ChatMessage, ModelTier } from '@cg-game/llm'
import { startBattle } from '../combat/flow'
import { activeDev } from '../devmode/settings'
import { useGameStore, type TradeButton, type TradeUi, type TradeView } from '../game/store'
import { checkReady, getLlmClient } from '../llm'
// 循环导入（map/flow → events → 本文件）：canTravelNow 只在函数体里用
import { canTravelNow } from '../map/flow'
import { promptFiles } from '../prompts/files'

const store = () => useGameStore.getState()
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

let seq = 0
/** 最近一场做成过买卖（买、卖、换任一）的交易 id */
let dealtId: string | null = null

type TradePromptName = 'encounter.md' | 'haggle.md' | 'friend.md' | 'market.md' | 'auction.md' | 'ransom.md'

// ---- 提示词与 AI 调用 ----

interface LoadedPrompt {
  tier: ModelTier
  temperature: number | undefined
  body: string
}

function loadTradePrompt(name: TradePromptName): LoadedPrompt {
  const file = promptFiles.find((f) => f.moduleDir === 'trade' && f.name === name)
  if (!file) throw new Error(`找不到交易提示词 ${name}`)
  const { meta, body } = parsePrompt(file.source)
  return { tier: meta.model ?? 'fast', temperature: meta.temperature, body }
}

function render(p: LoadedPrompt, vars: Record<string, string>): ChatMessage[] {
  const { text, missing } = renderPrompt(p.body, vars)
  if (missing.length > 0) throw new Error(`提示词变量未填：${missing.join('、')}`)
  return [{ role: 'user', content: text }]
}

/** 调 AI 生成结构化输出，超过 TRADE.generateTimeoutMs（约 25 秒）就放弃 */
export async function generate<T>(name: TradePromptName, label: string, vars: Record<string, string>, schema: Parameters<ReturnType<typeof getLlmClient>['generateObject']>[0]['schema']): Promise<T> {
  const p = loadTradePrompt(name)
  const notReady = checkReady(p.tier)
  if (notReady) throw new Error(notReady)
  const messages = render(p, vars)
  const ctrl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort()
      reject(new Error(`超时（${Math.round(TRADE.generateTimeoutMs / 1000)} 秒）`))
    }, TRADE.generateTimeoutMs)
  })
  try {
    const r = await Promise.race([getLlmClient().generateObject({ tier: p.tier, temperature: p.temperature, label, messages, schema, signal: ctrl.signal }), timeout])
    return r.object as T
  } finally {
    clearTimeout(timer)
  }
}

/** 遭遇文字：AI 写成就替换离线文字，失败返回原遭遇和原因 */
async function writeEncounter(game: GameState, enc: TradeEncounter): Promise<{ encounter: TradeEncounter; reason?: string }> {
  try {
    const avoid = { characters: game.recent?.characters, items: game.recent?.items }
    const v = await generate<Parameters<typeof applyEncounterText>[1]>('encounter.md', 'trade:encounter', encounterPromptVars(game, enc), encounterTextSchemaFor(enc, avoid))
    return { encounter: applyEncounterText(enc, v) }
  } catch (e) {
    return { encounter: enc, reason: errorMessage(e) }
  }
}

/** 熟人买卖的文字：AI 写成就替换离线文案，失败返回原遭遇和原因 */
async function writeFriend(game: GameState, enc: TradeEncounter, attitude: string): Promise<{ encounter: TradeEncounter; reason?: string }> {
  try {
    const schema = friendTextSchemaFor(enc, { items: game.recent?.items })
    const v = await generate<FriendTextOutput>('friend.md', 'trade:friend', friendPromptVars(game, enc, attitude), schema)
    return { encounter: applyFriendText(enc, v) }
  } catch (e) {
    return { encounter: enc, reason: errorMessage(e) }
  }
}

/** 讨价抉择：AI 写，失败退回离线脚本 */
async function writeHaggle(game: GameState, enc: TradeEncounter, side: TradeSide, item: { name: string; pending: PendingItem }): Promise<{ choice: HaggleChoice; source: 'ai' | 'offline' }> {
  try {
    const choice = await generate<HaggleChoice>('haggle.md', 'trade:haggle', hagglePromptVars(game, enc, side, item), haggleChoiceSchemaFor(enc))
    return { choice, source: 'ai' }
  } catch {
    return { choice: offlineHaggleChoice(enc, side, item.name), source: 'offline' }
  }
}

// ---- 界面状态 ----

const current = (): TradeUi | null => store().trade
export const isCurrent = (id: string) => store().trade?.id === id

function patch(p: Partial<Omit<TradeUi, 'id'>>): void {
  const t = current()
  if (t) store().patchTrade(t.id, p)
}

function setView(view: TradeView): void {
  patch({ view, busy: null })
}

/** 换掉当前的遭遇；市集铺子同时写回存档（要在 commitResult / setGame 之后调，基于最新的 game 写） */
function setEncounter(encounter: TradeEncounter): void {
  patch({ encounter })
  if (encounter.who === 'market') store().setGame(saveMarketEncounter(store().game, encounter))
}

/** 等这场交易结束（离开、开新游戏都会清掉 trade） */
export function waitTradeEnd(id: string): Promise<void> {
  return new Promise((resolve) => {
    if (!isCurrent(id)) return resolve()
    const unsub = useGameStore.subscribe((s) => {
      if (s.trade?.id !== id) {
        unsub()
        resolve()
      }
    })
  })
}

/** 结束这场交易：可以再写一句叙事 */
export function endTrade(narration?: string): void {
  if (narration) store().appendEntry('narration', narration)
  store().setTrade(null)
}

/** 对话框：显示几句话和按钮（结局、斩杀或放走） */
export function showDialog(title: string, lines: string[], buttons: TradeButton[]): void {
  setView({ kind: 'dialog', title, lines, buttons })
}

export const continueButton = (narration?: string): TradeButton => ({ label: '继续赶路', primary: true, onClick: () => endTrade(narration) })

// ---- 入口 ----

/**
 * 游历「交易」事件的入口（events/trade.ts 调用）：玩家选了「前去一探」后开始，交易结束（离开、抢夺或黑吃黑了结）才返回。
 * who 是事件里抽好的来人（交易内容表，开发模式的「交易：来人」已在掷事件时映射成强制内容）；开发模式下读 activeDev() 的 tradeHaggle 强制能否讨价。
 * 交易期间 store.trade 不为空，canTravelNow 和境界面板据此挡住游历、前往、打坐和突破。
 */
export async function runTradeEncounter(who: TradeWho = 'normal'): Promise<void> {
  const st = store()
  if (st.trade || st.combat || st.game.status === 'dead') return
  const dev = activeDev()
  const created = createEncounter(st.game, { who, haggle: dev?.tradeHaggle ? dev.tradeHaggle === 'yes' : null })
  st.setGame(created.game)
  const id = `trade-${Date.now().toString(36)}-${++seq}`
  st.setTrade({ id, encounter: null, view: { kind: 'shop' }, busy: '行商近前，正在生成……' })
  const ended = waitTradeEnd(id)

  const written = await writeEncounter(created.game, created.encounter)
  if (isCurrent(id)) {
    const enc = written.encounter
    // 这场遭遇的环境、来人称呼、货物名写进去重缓存（AI 失败时离线词池的名字也记）
    store().setGame(rememberEncounter(store().game, enc))
    store().patchTrade(id, { encounter: enc, busy: null, ...(written.reason ? { offlineReason: written.reason } : {}) })
    const t = enc.text
    store().appendEntry('narration', `路旁遇见${enc.who === 'mystic' ? '一位神秘商人' : '一位行商'}——${t.nick}。${t.look}${t.look ? '\n' : ''}${t.open}`)
  }
  await ended
}

/**
 * 熟人买卖的入口（social/flow.ts 调用），离开交易后才返回。找不到人、对方已故、主角已坐化、正在交易或战斗时直接返回。
 * 返回值 traded：这场有没有做成过买、卖、换中的任一笔。
 */
export async function runFriendTrade(personId: string): Promise<{ traded: boolean }> {
  const st = store()
  const person = st.game.social.people.find((p) => p.id === personId)
  if (st.trade || st.combat || st.game.status === 'dead' || !person || person.death) return { traded: false }
  const dev = activeDev()
  const created = createFriendEncounter(st.game, person, { haggle: dev?.tradeHaggle ? dev.tradeHaggle === 'yes' : null })
  st.setGame(created.game)
  const id = `trade-${Date.now().toString(36)}-${++seq}`
  st.setTrade({ id, encounter: null, view: { kind: 'shop' }, busy: `${person.name}取出几样东西，正在生成……` })
  const ended = waitTradeEnd(id)

  const written = await writeFriend(created.game, created.encounter, attitudeText(effectiveFavor(created.game, person), person.favor))
  if (isCurrent(id)) {
    const enc = written.encounter
    store().setGame(rememberEncounter(store().game, enc))
    store().patchTrade(id, { encounter: enc, busy: null, ...(written.reason ? { offlineReason: written.reason } : {}) })
    store().appendEntry('narration', `你与${enc.text.nick}说起各自手头的东西。\n${enc.text.open}`)
  }
  await ended
  return { traded: dealtId === id }
}

/** 对方说的话写进叙事：AI 常常不带引号，补上「谁道」和引号；自带引号的照原样 */
export const spoken = (who: string, text: string): string => (/[「“"]/.test(text) ? (/^[「“"]/.test(text) ? `${who}道：${text}` : text) : `${who}道：「${text}」`)

/** 逛市集（地图面板、行动区、开发面板调用），离开后才返回。anywhere（开发模式）：不在市集也能逛 */
export async function visitMarket(options: { anywhere?: boolean } = {}): Promise<void> {
  const st = store()
  if (!canTravelNow(st)) return
  const dev = activeDev()
  let entered: ReturnType<typeof enterMarket>
  try {
    if (!options.anywhere && !isMarketHere(st.game)) return
    entered = enterMarket(st.game, { anywhere: options.anywhere, auction: dev?.auctionAlways, haggle: dev?.tradeHaggle ? dev.tradeHaggle === 'yes' : null })
  } catch (e) {
    st.appendEntry('system', errorMessage(e))
    return
  }
  const { game, visit } = entered
  // 进场前存档里就是同一场（地点、年份、境界都没变）：算又来一次
  const before = st.game.market
  const again = before !== undefined && before.cellId === visit.cellId && before.year === visit.year && before.realmId === visit.realmId
  // 先落盘，刷新页面后再进还是这一场
  st.setGame(game)
  const needsText = marketNeedsText(visit)
  const id = `trade-${Date.now().toString(36)}-${++seq}`
  st.setTrade({ id, encounter: needsText ? null : visit.encounter, view: { kind: 'shop' }, busy: needsText ? '正在走进市集……' : null })
  const ended = waitTradeEnd(id)

  let enc = visit.encounter
  if (needsText) {
    let reason: string | undefined
    try {
      const avoid = { characters: game.recent?.characters, items: game.recent?.items }
      const v = await generate<Parameters<typeof applyMarketText>[1]>('market.md', 'trade:market', marketPromptVars(game, enc), marketTextSchemaFor(enc, avoid))
      enc = applyMarketText(enc, v)
    } catch (e) {
      reason = errorMessage(e)
    }
    if (!isCurrent(id)) return
    store().setGame(rememberEncounter(saveMarketEncounter(store().game, enc), enc))
    store().patchTrade(id, { encounter: enc, busy: null, ...(reason ? { offlineReason: reason } : {}) })
  }
  const shop = enc.shop
  if (shop) {
    store().appendEntry(
      'narration',
      again ? `你又走进${shop.place}的${shop.name}。` : `你走进${shop.place}，进了${shop.name}。${shop.desc}\n${spoken(enc.text.nick, enc.text.open)}`,
    )
  }
  await ended
}

// ---- 买卖 ----

/** 买下一件货；劫匪假扮的在掏钱时动手（黑吃黑） */
export function tradeBuy(goodId: string): void {
  const t = current()
  const enc = t?.encounter
  if (!t || !enc || t.busy || t.view.kind !== 'shop') return
  const game = store().game
  const check = checkBuy(game, enc, goodId)
  if (!check.ok) {
    store().appendEntry('system', check.reason)
    return
  }
  if (ambushOnBuy(enc)) {
    void banditStrike(t.id, enc, goodId)
    return
  }
  try {
    const r = buyGood(game, enc, goodId)
    dealtId = t.id
    store().commitResult({ game: r.game, events: r.events })
    setEncounter(r.encounter)
  } catch (e) {
    store().appendEntry('system', errorMessage(e))
  }
}

/** 把行囊里的一件物品卖给对方 */
export function tradeSell(itemId: string): void {
  const t = current()
  const enc = t?.encounter
  if (!t || !enc || t.busy || t.view.kind !== 'shop') return
  const game = store().game
  const check = checkSell(game, enc, itemId)
  if (!check.ok) {
    store().appendEntry('system', check.reason)
    return
  }
  try {
    const r = sellItem(game, enc, itemId)
    dealtId = t.id
    store().commitResult({ game: r.game, events: r.events })
    setEncounter(r.encounter)
  } catch (e) {
    store().appendEntry('system', errorMessage(e))
  }
}

/** 拿行囊里的 1–3 件东西换对方的一件货；提议过就返回 true（界面据此清掉已选），对方的神态和结果写进叙事 */
export function tradeSwap(goodId: string, itemIds: string[]): boolean {
  const t = current()
  const enc = t?.encounter
  if (!t || !enc || t.busy || t.view.kind !== 'shop') return false
  const game = store().game
  const check = checkSwap(game, enc, goodId, itemIds)
  if (!check.ok) {
    store().appendEntry('system', check.reason)
    return false
  }
  const goodName = enc.goods.find((g) => g.id === goodId)!.data.name
  const offered = itemIds.map((id) => game.inventory.find((i) => i.id === id)!.name).join('、')
  try {
    const r = swapGood(game, enc, goodId, itemIds)
    if (r.verdict.accepted) dealtId = t.id
    store().appendEntry('action', `置换：以${offered}换${goodName}`)
    store().commitResult({ game: r.game, events: r.events })
    setEncounter(r.encounter)
    return true
  } catch (e) {
    store().appendEntry('system', errorMessage(e))
    return false
  }
}

// ---- 讨价 ----

/** 随机打乱选项顺序（只影响界面，不动游戏随机数） */
function shuffledOrder(n: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j]!, order[i]!]
  }
  return order
}

/** 开始讨价：调一次 AI 写场景、线索和选项（失败用离线脚本） */
export async function tradeHaggle(side: TradeSide, targetId: string): Promise<void> {
  const t = current()
  const enc = t?.encounter
  if (!t || !enc || t.busy || t.view.kind !== 'shop') return
  const reason = haggleBlockReason(enc, side, targetId)
  if (reason) {
    store().appendEntry('system', reason)
    return
  }
  const game = store().game
  let item: { name: string; pending: PendingItem } | undefined
  if (side === 'buy') {
    const good = enc.goods.find((g) => g.id === targetId)
    if (good) item = { name: good.data.name, pending: good.item }
  } else {
    const it = game.inventory.find((i) => i.id === targetId)
    if (it) item = { name: it.name, pending: pendingOf(it) }
  }
  if (!item) return
  const id = t.id
  store().patchTrade(id, { view: { kind: 'haggle', side, targetId, itemName: item.name, choice: null, order: [], source: 'offline' }, busy: '正在生成……' })
  const r = await writeHaggle(game, enc, side, item)
  if (!isCurrent(id)) return
  store().patchTrade(id, {
    view: { kind: 'haggle', side, targetId, itemName: item.name, choice: r.choice, order: shuffledOrder(r.choice.options.length), source: r.source },
    busy: null,
  })
}

/** 选了界面上第 index 个开口方式：按暗藏的评级结算 */
export function tradePickHaggle(index: number): void {
  const t = current()
  const enc = t?.encounter
  if (!t || !enc || t.busy || t.view.kind !== 'haggle' || !t.view.choice) return
  const view = t.view
  const choice = view.choice!
  const option = choice.options[view.order[index] ?? -1]
  if (!option) return
  try {
    const r = resolveHaggle(store().game, enc, view.side, view.targetId, option.rating)
    store().setGame(r.game)
    setEncounter(r.encounter)
    setView({ kind: 'shop' })
    store().appendEntry('action', `讨价：${option.text}`)
    store().appendEntry('narration', choice.reactions[r.reaction])
    const sideName = view.side === 'sell' ? '卖出' : enc.friend?.payMode === 'itemOnly' ? '置换' : '买入'
    store().appendEntry('system', `讨价（${sideName}）${view.itemName}：${HAGGLE_RATING_LABELS[option.rating] ?? ''}，${r.summary}`)
  } catch (e) {
    store().appendEntry('system', errorMessage(e))
    setView({ kind: 'shop' })
  }
}

/** 算了，先不讨价（不算讨过） */
export function tradeCancelHaggle(): void {
  const t = current()
  if (!t || t.busy || t.view.kind !== 'haggle') return
  setView({ kind: 'shop' })
}

// ---- 抢夺与黑吃黑 ----

/** 和行商打一场：没打起来返回 null */
const fight = (id: string, enc: TradeEncounter, exposed: boolean): Promise<BattleOutcome | null> => fightOpponent(id, encounterOpponent(enc, exposed))

/** 交易里和已知对手打一场（不带战利品），返回结果；没打起来返回 null */
export async function fightOpponent(id: string, opp: TradeOpponent): Promise<BattleOutcome | null> {
  let planned: ReturnType<typeof planBattle>
  try {
    planned = planBattle(store().game, { terrain: locationTerrainText(store().game), offset: opp.offset, noLoot: true })
  } catch (e) {
    store().appendEntry('system', errorMessage(e))
    return null
  }
  store().setGame(planned.game)
  store().patchTrade(id, { busy: '交手中……' })
  return startBattle({ plan: planned.plan, opponent: opp })
}

/** 打完之后坐化了：交易直接结束 */
export function deadAfterFight(): boolean {
  if (store().game.status !== 'dead') return false
  store().setTrade(null)
  return true
}

/** 抢夺：只对普通行商和劫匪假扮的行商 */
export async function tradeRob(): Promise<void> {
  const t = current()
  const enc = t?.encounter
  if (!t || !enc || t.busy || t.view.kind !== 'shop' || !canRob(enc)) return
  const id = t.id
  const L = enc.text.lines
  // 开打前记下对方：境界按当时的主角算
  const foe = merchantFoe(store().game, enc)
  const ta = enc.female ? '她' : '他'
  store().appendEntry('action', '抢夺')
  store().appendEntry('narration', L.before)
  const outcome = await fight(id, enc, false)
  if (!isCurrent(id)) return
  if (outcome === null) return endTrade('这场争斗没能打起来，你与对方各自散去。')
  if (deadAfterFight()) return

  if (outcome === 'win') {
    const r = settleRobWin(store().game, enc)
    store().setGame(r.game)
    const winText = enc.who === 'bandit' ? `${L.win}${L.exposed}` : L.win
    store().appendEntry('narration', winText)
    for (const e of r.events) store().appendEntry('system', e.text)
    store().patchTrade(id, { encounter: r.encounter })
    showDialog('得胜', [winText, r.events[0]?.text ?? '', L.beg, '要怎么处置？'], [
      { label: '斩杀', primary: true, onClick: () => decide('kill') },
      { label: '放走', onClick: () => decide('spare', foe) },
    ])
    return
  }
  if (outcome === 'defeat') {
    const r = settleTradeLoss(store().game)
    store().setGame(r.game)
    store().appendEntry('narration', L.lose)
    for (const e of r.events) store().appendEntry('system', e.text)
    showDialog('落败', [L.lose, r.events[0]?.text ?? ''], [continueButton()])
    return
  }
  store().appendEntry('narration', L.escape)
  store().appendEntry('system', '结算：一无所得')
  store().commitResult(addFoe(store().game, foe, `你出手抢${ta}的货物，没能得手便抽身走了`))
  showDialog('逃脱', [L.escape, '结算：一无所得'], [continueButton()])
}

/** 抢夺得胜后：斩杀或放走；放走的行商记进人脉成仇人（foe 是开打前记下的） */
function decide(how: 'kill' | 'spare', foe?: FoeSeed): void {
  const t = current()
  const enc = t?.encounter
  if (!t || !enc) return
  store().appendEntry('action', how === 'kill' ? '斩杀' : '放走')
  endTrade(how === 'kill' ? enc.text.lines.kill : enc.text.lines.spare)
  if (how === 'spare' && foe) store().commitResult(addFoe(store().game, foe, `你夺了${enc.female ? '她' : '他'}的货物，又放${enc.female ? '她' : '他'}离去`))
}

/** 黑吃黑：玩家掏钱时劫匪动手，不可避免进入战斗 */
async function banditStrike(id: string, enc: TradeEncounter, goodId: string): Promise<void> {
  const L = enc.text.lines
  const name = enc.goods.find((g) => g.id === goodId)?.data.name ?? '货物'
  store().appendEntry('action', `买下${name}`)
  store().appendEntry('narration', L.strike)
  const outcome = await fight(id, enc, true)
  if (!isCurrent(id)) return
  if (outcome === null) return endTrade('混乱之中，你与对方各自脱身，这笔买卖作罢。')
  if (deadAfterFight()) return

  if (outcome === 'win') {
    const r = settleBanditWin(store().game, enc)
    store().setGame(r.game)
    store().appendEntry('narration', L.banditWin)
    for (const e of r.events) store().appendEntry('system', e.text)
    showDialog('得胜', [L.banditWin, r.events[0]?.text ?? ''], [continueButton()])
    return
  }
  if (outcome === 'defeat') {
    const r = settleTradeLoss(store().game)
    store().setGame(r.game)
    store().appendEntry('narration', L.banditLose)
    for (const e of r.events) store().appendEntry('system', e.text)
    showDialog('落败', [L.banditLose, r.events[0]?.text ?? ''], [continueButton()])
    return
  }
  store().appendEntry('narration', L.banditEscape)
  store().appendEntry('system', '结算：保住钱财，买卖作罢')
  showDialog('逃脱', [L.banditEscape, '结算：保住钱财，买卖作罢'], [continueButton()])
}

// ---- 离开 ----

/** 绕开（还没做买卖时）或离开：这场交易结束（熟人买卖之后回到交际流程） */
export function tradeLeave(how: 'avoid' | 'leave'): void {
  const t = current()
  if (!t || t.busy) return
  const nick = t.encounter?.text.nick ?? '对方'
  store().appendEntry('action', how === 'avoid' ? '绕开' : '离开')
  // 市集铺子只有「离开」
  if (t.encounter?.who === 'market') return endTrade(`你走出${t.encounter.shop?.name ?? '铺子'}，离了市集。`)
  const left = t.encounter?.who === 'friend' ? `你与${nick}各自收好东西。` : `你别过${nick}，继续上路。`
  endTrade(how === 'avoid' ? `你没有理会${nick}，径直走过。` : left)
}
