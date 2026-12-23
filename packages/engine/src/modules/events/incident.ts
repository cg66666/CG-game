// 机缘（奇遇的一种内容，非交互）：正式事件掷到奇遇、又抽到机缘时发生（见 events/encounter.ts）；不出事件卡，结果由代码定好、立即应用并扣运
// （按收获不同扣不同的运；「转运」不扣反而加运），AI 只负责把它写成一段经历（前端流式）；收获是实物时，物品的名字和描述由 AI 先起好再放进行囊（见 finishItemIncident）。
// 发生频率不看运（由两层表决定：奇遇 × 机缘的权重，见 data.ts 的 EVENT_TABLE），运为 0 时机缘不可用。
import {
  describePendingItem,
  expToNextLevel,
  gainExternalExperience,
  gainLuck,
  grantItem,
  gradeLabel,
  rollItemTraits,
  spendTime,
  techniqueLevelName,
  type GameEvent,
  type GameState,
  type ItemData,
  type PendingItem,
  type Technique,
  type TechniqueLevel,
} from '../../game'
import { nextRandom } from '../../random'
import { cellKnowledge } from '../map/detail'
import { ORIGIN_UNKNOWN_TEXT, currentLocation, originPromptText, placePromptText } from '../map'
import { recentPromptText } from '../../game/recent'
import type { GeoCell } from '../map/tree'
import { LUCK, REALMS, formatRealmStatus, getRealm, realmFloorPower, requiredCultivation } from '../realm'
import { INCIDENT_RESULTS, INCIDENTS, hasLuck, type IncidentResult } from './data'

/** 一次机缘的记录 */
export interface Incident {
  /** 实际的结果（功法感悟在没有可感悟的功法时、转运在运已满时改成 exp） */
  result: IncidentResult
  kind: 'good' | 'bad'
  /** 给 AI 的结果一句话，如「偶有所悟，修为小涨」；实物结果在物品起好名之前是占位，finishItemIncident 之后才是「拾得一件「名字」（种类）」 */
  outcome: string
  /** 给 AI 的好坏：「好事」或「小挫折」 */
  outcomeKind: '好事' | '小挫折'
  /**
   * 发生地（只用于叙事，不改变主角的当前位置，也不计入 visited）：游历时从这片乡野的地点里随机挑一个；
   * 赶路时（没给地点池）就是主角当前所在的地点。名字、地形、可见的描述（去过的地点才有，否则是空字符串）。
   */
  place: { name: string; terrain: string; description: string }
  /** 发生地的格子 id（没有地图时为空字符串） */
  placeCellId: string
  /** 发生时主角的境界状态文字 */
  playerRealm: string
  /** 事件里的汇总文字（系统条目，扣了运时末尾带「（运 −N）」），以及这件机缘连带产生的别的事件（晋升、坐化等）；实物结果在物品起好名之前是空的 */
  events: GameEvent[]
  /** 这件事额外花掉的年数（只有「耽搁」，已经走公共时间推进）；游历把它算进游历年数 */
  spentYears: number
  /** 这件事实际扣掉的运（运不够扣时少于定下的数，最低扣到 0） */
  luckCost: number
  /** 收获是实物时：代码定好的物品骨架（品级、类别、效果、功法特质），名字和描述还没有，也还没进行囊；前端起好名后调 finishItemIncident */
  pendingItem?: PendingItem
}

/** 机缘现在能不能发生：没坐化且运大于 0（运为 0 时不可用） */
export function incidentAvailable(game: GameState): boolean {
  return hasLuck(game)
}

/** 主角现在的运（旧状态没有就按 neutral） */
export const luckOf = (game: Partial<Pick<GameState, 'luck'>>): number => game.luck ?? LUCK.neutral

/** 这种结果定下的扣运；实物按品级分两档（higherGrade 表示物品品级高于主角当前大境界） */
export function luckCostOf(result: IncidentResult, higherGrade = false): number {
  const c = INCIDENT_RESULTS[result].luckCost
  return typeof c === 'number' ? c : higherGrade ? c.higherGrade : c.sameGrade
}

function pickKey<K extends string>(weights: Record<K, number>, v: number): K {
  const keys = Object.keys(weights) as K[]
  const total = keys.reduce((s, k) => s + weights[k], 0)
  let acc = 0
  for (const k of keys) {
    acc += weights[k]
    if (v * total < acc) return k
  }
  return keys[keys.length - 1]!
}

/** 各结果在机缘里的占比（取自 INCIDENT_RESULTS 的 weight） */
const incidentWeights = (): Record<IncidentResult, number> =>
  Object.fromEntries(Object.entries(INCIDENT_RESULTS).map(([k, d]) => [k, d.weight])) as Record<IncidentResult, number>

const fmt = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 0 })
const fill = (text: string, vars: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '')

/** 给一部功法加经验：升层后剩余经验带入下一层，到圆满自动卸下；返回新功法和升层 / 圆满的事件 */
function addTechniqueExp(tech: Technique, amount: number, realmId: string): { tech: Technique; events: GameEvent[] } {
  let cur = { ...tech }
  let left = amount
  const events: GameEvent[] = []
  while (left > 0 && cur.level < 4) {
    const need = expToNextLevel(cur, realmId)
    const take = Math.min(left, need - cur.exp)
    cur.exp += take
    left -= take
    if (cur.exp >= need) {
      cur = { ...cur, level: (cur.level + 1) as TechniqueLevel, exp: 0 }
      events.push({ kind: 'system', text: `《${cur.name}》修炼至${techniqueLevelName(cur)}` })
    }
  }
  if (cur.level >= 4 && tech.level < 4) {
    cur.mounted = false
    events.push({ kind: 'system', text: `《${cur.name}》已臻圆满，自动卸下` })
  }
  return { tech: cur, events }
}

/** 实物的品级：同大境界，或以 itemHigherGradeChance 的概率高一个大境界（超出创世取创世）。返回 [品级 realmId, 是否高于主角, 新随机数状态] */
function rollItemGrade(realmId: string, rng: number): [string, boolean, number] {
  const [v, next] = nextRandom(rng)
  const here = getRealm(realmId)!
  if (v >= INCIDENTS.itemHigherGradeChance) return [realmId, false, next]
  const up = REALMS.find((r) => r.order === here.order + 1)
  return up ? [up.id, true, next] : [realmId, false, next]
}

const withLuck = (text: string, cost: number) => (cost > 0 ? `${text}（运 −${fmt(cost)}）` : text)

/**
 * 掷一次机缘（已经决定发生，不再掷频率）：
 * 1. 运为 0 或已坐化不可用，返回 incident: null（不掷骰）；
 * 2. 否则：按 INCIDENT_RESULTS 的占比（weight，全部结果一起抽，消耗一个随机数）定结果，立即应用数值，运按这种结果的 luckCost 扣（最低到 LUCK.min），
 *    返回事件记录（扣了运时汇总事件文字末尾带「（运 −N）」）。
 *    结果为「转运」时运加 INCIDENTS.luckGain（运已满就改成修为）；
 *    结果为「功法感悟」但没有挂载中、未圆满的功法时改成修为；结果为「实物」时只定好骨架放进 incident.pendingItem，物品还没进行囊、
 *    汇总事件也还没有——前端起好名后调 finishItemIncident。
 * 随机数全走 game.rng，可复现；已坐化的不触发。
 */
export function rollIncident(
  game: GameState,
  options: {
    /** 游历时传这片乡野的地点：用 game.rng 从里面随机挑一个作为这件机缘的发生地（多消耗一个随机数）；不传就用主角当前所在的地点 */
    cells?: readonly GeoCell[]
    /** 已经用过的发生地（格子 id）：尽量不重复，地点不够时再允许重复 */
    used?: readonly string[]
  } = {},
): { game: GameState; incident: Incident | null } {
  const luck = luckOf(game)
  if (!incidentAvailable(game)) return { game, incident: null }
  const [v2, r2] = nextRandom(game.rng)
  let result = pickKey(incidentWeights(), v2)
  let g: GameState = { ...game, rng: r2 }
  if (result === 'luck' && luck >= LUCK.max) result = 'exp' // 运已满，加不动：改成修为

  // 功法感悟：随机一部挂载中、未圆满的功法；没有就改成修为
  let techIdx = -1
  if (result === 'technique') {
    const candidates = g.techniques.flatMap((t, i) => (t.mounted && t.level < 4 ? [i] : []))
    if (candidates.length === 0) result = 'exp'
    else {
      const [v4, r4] = nextRandom(g.rng)
      g = { ...g, rng: r4 }
      techIdx = candidates[Math.min(candidates.length - 1, Math.floor(v4 * candidates.length))]!
    }
  }

  const def = INCIDENT_RESULTS[result]
  const extra: GameEvent[] = []
  let spentYears = 0
  let vars: Record<string, string> = {}
  let pendingItem: PendingItem | undefined
  let higherGrade = false
  const required = requiredCultivation(g.realm)

  if (result === 'exp') {
    const amount = Math.max(1, Math.round(required * INCIDENTS.expRatio))
    const r = gainExternalExperience(g, amount, '游历')
    g = r.game
    extra.push(...r.events.slice(1)) // 第一条是通用的「所得」，换成我们自己的汇总
    vars = { n: fmt(amount) }
  } else if (result === 'luck') {
    const r = gainLuck(g, INCIDENTS.luckGain)
    g = r.game
    vars = { n: fmt(r.gained) }
  } else if (result === 'breakthrough') {
    const total = Math.round((g.buffs.breakthroughBonus + INCIDENTS.breakthroughBonus) * 10_000) / 10_000
    g = { ...g, buffs: { ...g.buffs, breakthroughBonus: total } }
    vars = { n: String(Math.round(INCIDENTS.breakthroughBonus * 10_000) / 100) }
  } else if (result === 'heal') {
    g = { ...g, buffs: { ...g.buffs, healCharges: g.buffs.healCharges + 1 } }
  } else if (result === 'technique') {
    const t = g.techniques[techIdx]!
    const added = addTechniqueExp(t, INCIDENTS.techniqueExp, g.realm.realmId)
    g = { ...g, techniques: g.techniques.map((x, i) => (i === techIdx ? added.tech : x)) }
    extra.push(...added.events)
    vars = { name: t.name, n: String(INCIDENTS.techniqueExp) }
  } else if (result === 'item') {
    // 品级：同大境界（95%）或高一个大境界；类别、效果、功法特质和战利品走同一套（rollItemTraits）。名字和描述等 AI 起好再放进行囊
    // 小境界（实物和功法）以主角当前境界为参照掷定（用户 2026-12-08 定，见 rollItemStage）
    const [grade, higher, r5] = rollItemGrade(g.realm.realmId, g.rng)
    higherGrade = higher
    const rolled = rollItemTraits({ ...g, rng: r5 }, grade, g.realm)
    g = rolled.game
    pendingItem = rolled.item
  } else if (result === 'attr') {
    // 战力永久提升：当前大境界第一个小境界的基础值 × powerBonusRatio，至少 1
    const value = Math.max(1, Math.round(realmFloorPower(g.realm.realmId) * INCIDENTS.powerBonusRatio))
    g = { ...g, powerBonus: (g.powerBonus ?? 0) + value }
    vars = { n: fmt(value) }
  } else if (result === 'enlightenment') {
    // 悟道：修为大进（外部经验，可越过临破，和「修为」同一套接口），再加下次突破成功率
    const amount = Math.max(1, Math.round(required * INCIDENTS.enlightenmentExpRatio))
    const r = gainExternalExperience(g, amount, '游历')
    g = r.game
    extra.push(...r.events.slice(1))
    const total = Math.round((g.buffs.breakthroughBonus + INCIDENTS.enlightenmentBreakthroughBonus) * 10_000) / 10_000
    g = { ...g, buffs: { ...g.buffs, breakthroughBonus: total } }
    vars = { n: fmt(amount), m: String(Math.round(INCIDENTS.enlightenmentBreakthroughBonus * 10_000) / 100) }
  } else if (result === 'expLoss') {
    const loss = Math.min(g.realm.cultivation, Math.floor(required * INCIDENTS.expLossRatio))
    g = { ...g, realm: { ...g.realm, cultivation: g.realm.cultivation - loss } }
    vars = { n: fmt(loss) }
  } else {
    const spent = spendTime(g, INCIDENTS.delayYears, extra)
    g = spent.game
    spentYears = spent.years
    vars = { n: fmt(INCIDENTS.delayYears) }
  }

  // 按收获不同扣不同的运：最低扣到 0。用此刻的运扣（机缘里可能刚因修为精进加过运）
  const now = luckOf(g)
  const cost = Math.min(now, luckCostOf(result, higherGrade))
  g = { ...g, luck: Math.max(LUCK.min, now - cost) }

  // 发生地：游历时在这片乡野的地点里随机挑（尽量不重复），否则是主角当前所在的地点；描述按可见规则（去过才有）
  let placeCell: GeoCell | undefined = currentLocation(game)?.cell
  if (options.cells && options.cells.length > 0) {
    const fresh = options.cells.filter((c) => !(options.used ?? []).includes(c.id))
    const pool = fresh.length > 0 ? fresh : options.cells
    const [vp, rp] = nextRandom(g.rng)
    g = { ...g, rng: rp }
    placeCell = pool[Math.min(pool.length - 1, Math.floor(vp * pool.length))]
  }
  const place = placeCell
    ? { name: placeCell.name, terrain: placeCell.terrain, description: cellKnowledge(game, placeCell).text ?? '' }
    : { name: '此地', terrain: '', description: '' }
  const incident: Incident = {
    result,
    kind: def.kind,
    outcome: fill(def.outcome, vars),
    outcomeKind: def.kind === 'good' ? '好事' : '小挫折',
    place,
    placeCellId: placeCell?.id ?? '',
    playerRealm: formatRealmStatus(game.realm),
    events: pendingItem ? [...extra] : [{ kind: 'system', text: withLuck(fill(def.summary, vars), cost) }, ...extra],
    spentYears,
    luckCost: cost,
  }
  if (pendingItem) incident.pendingItem = pendingItem
  return { game: g, incident }
}

/**
 * 实物结果给「起名」提示词（incident-item.md）用的变量：品级名、类别、效果说明；place / terrain / playerRealm 取自 incident。
 * 传了 game 时再给 origin（按品级关联的地域，见 map/origin.ts）和 recent（去重缓存里的物品名）；不传就是通用说法和「（无）」。
 */
export function incidentItemVars(incident: Incident, game?: GameState): Record<string, string> {
  if (!incident.pendingItem) throw new Error('这件机缘的收获不是实物')
  const d = describePendingItem(incident.pendingItem)
  return {
    place: incident.place.name,
    terrain: incident.place.terrain,
    playerRealm: incident.playerRealm,
    grade: d.grade,
    category: d.category,
    effect: d.effect,
    origin: game ? originPromptText(game, incident.pendingItem.grade) : ORIGIN_UNKNOWN_TEXT,
    recent: recentPromptText(game?.recent, ['items']),
  }
}

/**
 * 机缘叙事（incident.md，流式）给的变量：发生地、所属区域、结果、这趟写过的经历、去重缓存里的环境。
 * previous 是这一趟前面已经写过的小事经历（每条一件）。
 */
export function incidentNarrateVars(incident: Incident, game: GameState, previous: readonly string[] = []): Record<string, string> {
  return {
    playerRealm: incident.playerRealm,
    place: incident.place.name,
    terrain: incident.place.terrain,
    placeDescription: incident.place.description,
    region: placePromptText(game, incident.placeCellId || undefined),
    outcome: incident.outcome,
    outcomeKind: incident.outcomeKind,
    previous: previous.length > 0 ? previous.map((t) => `- ${t.replace(/\s+/g, ' ')}`).join('\n') : '（无）',
    recent: recentPromptText(game.recent, ['scenes']),
  }
}

/** 流式叙事第一行的「场景｜意象」 */
export interface SceneHeader {
  scene: string
  mood: string
}

/** 第一行最长多少字还算在等表头（超过还没换行就当作没有表头，整段当正文） */
const SCENE_HEADER_MAX = 40
const SCENE_HEADER_RE = /^[【\[]?\s*场景\s*[:：]\s*(.+?)\s*[｜|]\s*(.+?)\s*[】\]]?\s*$/

/**
 * 解析流式叙事开头的表头行「场景：五谷庙殿角｜香灰未冷」（incident.md 要求模型先输出这一行再写正文）：
 * - 还没收到第一行的换行、而且看起来可能是表头时：ready = false（先别显示）；done = true 表示流已结束，没有换行也按整行解析；
 * - 第一行是表头：header 取出来，body 是去掉表头之后的正文；
 * - 第一行不是表头（模型没照做）：header = null，body 是全文。
 */
export function parseSceneHeader(text: string, done = false): { header: SceneHeader | null; body: string; ready: boolean } {
  const s = text.replace(/^\s+/, '')
  const nl = s.indexOf('\n')
  if (nl < 0 && !done) {
    const head = s.replace(/^[【[]\s*/, '')
    const maybe = s.length <= SCENE_HEADER_MAX && '场景'.startsWith(head.slice(0, 2))
    if (maybe) return { header: null, body: '', ready: false }
    return { header: null, body: s, ready: true }
  }
  const first = nl < 0 ? s : s.slice(0, nl)
  const m = SCENE_HEADER_RE.exec(first.trim())
  if (!m) return { header: null, body: s, ready: true }
  return { header: { scene: m[1]!.trim(), mood: m[2]!.trim() }, body: nl < 0 ? '' : s.slice(nl + 1).replace(/^\s+/, ''), ready: true }
}

/**
 * 实物结果收尾：物品的名字和描述起好后（AI 失败时用 fallbackItemData 的占位名），放进行囊，
 * 并补上这件机缘的 outcome（「拾得一件「名字」（种类）」）和汇总事件（「途中拾得：名字（境界·种类）（运 −N）」）。
 * 返回新的 game 和补全后的 incident（pendingItem 去掉）。
 */
export function finishItemIncident(game: GameState, incident: Incident, data: ItemData): { game: GameState; incident: Incident } {
  const pending = incident.pendingItem
  if (!pending) throw new Error('这件机缘没有待命名的物品')
  const granted = grantItem(game, pending, data)
  const grade = gradeLabel(pending.grade, pending.category === 'consumable' ? undefined : pending.stage)
  const vars = { name: data.name, kind: data.kind, grade }
  const { pendingItem: _drop, ...rest } = incident
  void _drop
  return {
    game: granted.game,
    incident: {
      ...rest,
      outcome: fill(INCIDENT_RESULTS.item.outcome, vars),
      events: [{ kind: 'system', text: withLuck(fill(INCIDENT_RESULTS.item.summary, vars), incident.luckCost) }, ...incident.events],
    },
  }
}
