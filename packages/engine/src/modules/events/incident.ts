// 游历中的非交互小事件：运越高越容易发生，不打断游历；结果由代码定好、立即应用并扣运，AI 只负责把它写成一段经历（前端流式）。
import {
  expToNextLevel,
  gainExternalExperience,
  spendTime,
  techniqueLevelName,
  type GameEvent,
  type GameState,
  type Technique,
  type TechniqueLevel,
} from '../../game'
import { nextRandom } from '../../random'
import { cellKnowledge } from '../map/detail'
import { currentLocation } from '../map'
import type { GeoCell } from '../map/tree'
import { LUCK, formatRealmStatus, requiredCultivation } from '../realm'
import { INCIDENT_RESULTS, INCIDENTS, type IncidentResult } from './data'

/** 一次非交互小事件的记录 */
export interface Incident {
  /** 实际的结果（功法感悟在没有可感悟的功法时改成 exp） */
  result: IncidentResult
  kind: 'good' | 'bad'
  /** 给 AI 的结果一句话，如「偶有所悟，修为小涨」 */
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
  /** 事件里的汇总文字（系统条目），以及这件事连带产生的别的事件（晋升、坐化等） */
  events: GameEvent[]
  /** 这件事额外花掉的年数（只有「耽搁」）；游历把它算进游历年数 */
  spentYears: number
}

/** 运对应的每年触发概率：clamp(baseChancePerYear × 运 / 50, 0, maxChancePerYear)；运为 0 时是 0 */
export function incidentChance(luck: number): number {
  if (!(luck > 0)) return 0
  return Math.min(INCIDENTS.maxChancePerYear, Math.max(0, (INCIDENTS.baseChancePerYear * luck) / LUCK.neutral))
}

/** 主角现在的运（旧状态没有就按 neutral） */
export const luckOf = (game: Partial<Pick<GameState, 'luck'>>): number => game.luck ?? LUCK.neutral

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

/**
 * 掷一次非交互小事件（游历每年一次）：
 * 1. 运为 0 不触发（不掷骰）；否则按 incidentChance(运) 掷骰，没触发就只更新随机数；
 * 2. 触发了：按 goodRatio 定好坏，再按权重定结果，立即应用数值（修为 / 突破加成 / 疗伤 / 功法经验 / 损失修为 / 耽搁时间），
 *    运 −luckCostPerIncident（最低到 LUCK.min），返回事件记录（含汇总事件文字）。结果为「功法感悟」但没有挂载中、未圆满的功法时改成修为。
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
  let result: IncidentResult = good ? pickKey(INCIDENTS.goodWeights, v3) : pickKey(INCIDENTS.badWeights, v3)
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

  g = { ...g, luck: Math.max(LUCK.min, luck - INCIDENTS.luckCostPerIncident) }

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
    events: [{ kind: 'system', text: fill(def.summary, vars) }, ...extra],
    spentYears,
  }
  return { game: g, incident }
}
