// 游历中的非交互小事件：运越高越容易发生，不打断游历；结果由代码定好、立即应用并扣运（按收获不同扣不同的运），
// AI 只负责把它写成一段经历（前端流式）；收获是实物时，物品的名字和描述由 AI 先起好再放进行囊（见 finishItemIncident）。
import {
  describePendingItem,
  expToNextLevel,
  gainExternalExperience,
  grantItem,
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
import { currentLocation } from '../map'
import type { GeoCell } from '../map/tree'
import { LUCK, REALMS, formatRealmStatus, getRealm, realmFloorPower, requiredCultivation } from '../realm'
import { INCIDENT_RESULTS, INCIDENTS, type IncidentResult } from './data'

/** 一次非交互小事件的记录 */
export interface Incident {
  /** 实际的结果（功法感悟在没有可感悟的功法时改成 exp） */
  result: IncidentResult
  kind: 'good' | 'bad'
  /** 给 AI 的结果一句话，如「偶有所悟，修为小涨」；实物结果在物品起好名之前是占位，finishItemIncident 之后才是「拾得一件「名字」（种类）」 */
  outcome: string
  /** 给 AI 的好坏：「好事」或「小挫折」 */
  outcomeKind: '好事' | '小挫折'
  /**
   * 发生地（只用于叙事，不改变主角的当前位置，也不计入 visited）：游历时从这片乡野的地点里随机挑一个，尽量不和这一趟已用过的重复；
   * 不是游历时（没给地点池）就是主角当前所在的地点。名字、地形、可见的描述（去过的地点才有，否则是空字符串）。
   */
  place: { name: string; terrain: string; description: string }
  /** 发生地的格子 id（没有地图时为空字符串） */
  placeCellId: string
  /** 发生时主角的境界状态文字 */
  playerRealm: string
  /** 事件里的汇总文字（系统条目，末尾带「（运 −N）」），以及这件事连带产生的别的事件（晋升、坐化等）；实物结果在物品起好名之前是空的 */
  events: GameEvent[]
  /** 这件事额外花掉的年数（只有「耽搁」）；游历把它算进游历年数 */
  spentYears: number
  /** 这件事实际扣掉的运（运不够扣时少于定下的数，最低扣到 0） */
  luckCost: number
  /** 收获是实物时：代码定好的物品骨架（品级、类别、效果、功法特质），名字和描述还没有，也还没进行囊；前端起好名后调 finishItemIncident */
  pendingItem?: PendingItem
}

/** 运对应的每年触发概率：clamp(baseChancePerYear × 运 / 50, 0, maxChancePerYear)；运为 0 时是 0 */
export function incidentChance(luck: number): number {
  if (!(luck > 0)) return 0
  return Math.min(INCIDENTS.maxChancePerYear, Math.max(0, (INCIDENTS.baseChancePerYear * luck) / LUCK.neutral))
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

/** 好事或小挫折里各结果的权重（取自 INCIDENT_RESULTS） */
function weightsOf(kind: 'good' | 'bad'): Record<string, number> {
  return Object.fromEntries(
    Object.entries(INCIDENT_RESULTS)
      .filter(([, d]) => d.kind === kind)
      .map(([k, d]) => [k, d.weight]),
  )
}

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

const withLuck = (text: string, cost: number) => `${text}（运 −${fmt(cost)}）`

/**
 * 掷一次非交互小事件（游历每年一次）：
 * 1. 运为 0 不触发（不掷骰）；否则按 incidentChance(运) 掷骰，没触发就只更新随机数；
 * 2. 触发了：按 goodRatio 定好坏，再按 INCIDENT_RESULTS 的权重定结果，立即应用数值，运按这种结果的 luckCost 扣（最低到 LUCK.min），
 *    返回事件记录（汇总事件文字末尾带「（运 −N）」）。
 *    结果为「功法感悟」但没有挂载中、未圆满的功法时改成修为；结果为「实物」时只定好骨架放进 incident.pendingItem，物品还没进行囊、
 *    汇总事件也还没有——前端起好名后调 finishItemIncident。
 * 随机数全走 game.rng，可复现；已坐化的不触发。
 */
export function rollIncident(
  game: GameState,
  options: {
    /** 游历时传这片乡野的地点：触发后用 game.rng 从里面随机挑一个作为这件小事的发生地（多消耗一个随机数）；不传就用主角当前所在的地点 */
    cells?: readonly GeoCell[]
    /** 这一趟已经用过的发生地（格子 id）：尽量不重复，地点不够时再允许重复 */
    used?: readonly string[]
  } = {},
): { game: GameState; incident: Incident | null } {
  const luck = luckOf(game)
  if (game.status === 'dead' || luck <= 0) return { game, incident: null }
  const [v1, r1] = nextRandom(game.rng)
  if (v1 >= incidentChance(luck)) return { game: { ...game, rng: r1 }, incident: null }
  const [v2, r2] = nextRandom(r1)
  const [v3, r3] = nextRandom(r2)
  const good = v2 < INCIDENTS.goodRatio
  let result = pickKey(weightsOf(good ? 'good' : 'bad'), v3) as IncidentResult
  let g: GameState = { ...game, rng: r3 }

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
    const [grade, higher, r5] = rollItemGrade(g.realm.realmId, g.rng)
    higherGrade = higher
    const rolled = rollItemTraits({ ...g, rng: r5 }, grade)
    g = rolled.game
    pendingItem = rolled.item
  } else if (result === 'attr') {
    // 战力永久提升：当前大境界第一个小境界的基础值 × powerBonusRatio，至少 1
    const value = Math.max(1, Math.round(realmFloorPower(g.realm.realmId) * INCIDENTS.powerBonusRatio))
    g = { ...g, powerBonus: (g.powerBonus ?? 0) + value }
    vars = { n: fmt(value) }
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

  // 按收获不同扣不同的运：最低扣到 0
  const cost = Math.min(luck, luckCostOf(result, higherGrade))
  g = { ...g, luck: Math.max(LUCK.min, luck - cost) }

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

/** 实物结果给「起名」提示词（incident-item.md）用的变量：品级名、类别、效果说明；place / terrain / playerRealm 取自 incident */
export function incidentItemVars(incident: Incident): Record<string, string> {
  if (!incident.pendingItem) throw new Error('这件小事的收获不是实物')
  const d = describePendingItem(incident.pendingItem)
  return { place: incident.place.name, terrain: incident.place.terrain, playerRealm: incident.playerRealm, grade: d.grade, category: d.category, effect: d.effect }
}

/**
 * 实物结果收尾：物品的名字和描述起好后（AI 失败时用 fallbackItemData 的占位名），放进行囊，
 * 并补上这件小事的 outcome（「拾得一件「名字」（种类）」）和汇总事件（「游历拾得：名字（境界·种类）（运 −N）」）。
 * 返回新的 game 和补全后的 incident（pendingItem 去掉）。
 */
export function finishItemIncident(game: GameState, incident: Incident, data: ItemData): { game: GameState; incident: Incident } {
  const pending = incident.pendingItem
  if (!pending) throw new Error('这件小事没有待命名的物品')
  const granted = grantItem(game, pending, data)
  const grade = getRealm(pending.grade)?.name ?? pending.grade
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
