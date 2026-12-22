// 游历：选一片最低一级的区域（炼体时是乡野，星辰时是郡县，以此类推），一直走，直到遇上第一件事为止，处理完这件事，这次游历就结束。
// 结束时停在这片区域里随机的一个地点（记为去过，详细描述照常懒加载）。和「前往」（去一个具体地点，赶路途中掷事件）是两回事。
import { clampYears, elapse, trainTechniques, type GameEvent, type GameState } from '../../game'
import { nextRandom } from '../../random'
import { REALM_NUMBERS, meditate, realmPhase } from '../realm'
import { TRAVEL_EVENTS, WANDER } from './data'
import type { EventOverrides, TravelEvent } from '../events'
import { rollEventOfKind } from './events'
import { currentLocation, distanceBetween, geoMapOf, terrainTextOf, travelEstimate, travelTo } from './index'
import { markVisited, type GeoCell, type GeoMap, type GeoRegion } from './tree'

export interface WanderResult {
  game: GameState
  events: GameEvent[]
  /**
   * 游历途中遇上的事件（一次游历只触发一件事），交给界面走事件卡 / 战斗 / 机缘流程；没遇事（或坐化、回档）为 undefined。
   * 奇遇里的机缘已经应用到 game 里，记录在 event.incident，界面写成经历后再追加汇总事件。
   */
  event?: TravelEvent
}

/**
 * 一次游历的年数上限：max(1, round(当前境界寿元 × WANDER.lifespanRatio))。
 * 寿元不限的境界（神境及以上）沿用假神境的寿元；未知境界按 1 年。
 */
export function wanderMaxYears(realmId: string): number {
  const nums = REALM_NUMBERS[realmId]
  if (!nums) return 1
  const lifespan = nums.lifespan ?? REALM_NUMBERS['jiashen']?.lifespan ?? 0
  return Math.max(1, Math.round(lifespan * WANDER.lifespanRatio))
}

/** 每年遇事的概率：1 − noEventChance^(1/maxYears)，使走满 maxYears 年都没遇事的概率恰为 noEventChance */
export function wanderEventChancePerYear(maxYears: number): number {
  const n = Math.max(1, maxYears)
  if (WANDER.noEventChance >= 1) return 0
  if (WANDER.noEventChance <= 0) return 1
  return 1 - Math.pow(WANDER.noEventChance, 1 / n)
}

/** 某境界一次游历的平均耗时（年）：E = (1 − (1−p)^N) / p；p = 0 时走满上限，p = 1 时 1 年 */
export function wanderMeanYears(realmId: string): number {
  const n = wanderMaxYears(realmId)
  const p = wanderEventChancePerYear(n)
  if (p <= 0) return n
  if (p >= 1) return 1
  return (1 - Math.pow(1 - p, n)) / p
}

/** 几何分布：抽出「距下一次遇事还有几年」（≥ 1）；p ≤ 0 永不遇事返回 Infinity，p ≥ 1 必在第一年。u ∈ [0,1) 是随机数 */
export function yearsUntilEvent(p: number, u: number): number {
  if (p <= 0) return Infinity
  if (p >= 1) return 1
  const k = Math.ceil(Math.log(1 - u) / Math.log(1 - p))
  return Number.isFinite(k) ? Math.max(1, k) : Infinity
}

const fmtNum = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 0 })

/** 区域里离某个格子最近的地点 */
export function nearestLeafIn(from: Pick<GeoCell, 'center'>, region: GeoRegion): GeoCell {
  return [...region.cells].sort((a, b) => distanceBetween(from, a) - distanceBetween(from, b))[0]!
}

function lowestRegion(game: GameState, regionId: string): { geo: GeoMap; region: GeoRegion; here: GeoCell } {
  const geo = geoMapOf(game)
  const here = currentLocation(game)?.cell
  if (!geo || !here) throw new Error('还没有地图')
  const region = geo.regionById.get(regionId)
  if (!region || region.level !== geo.lowestLevel) throw new Error('只能在最低一级的区域（如乡野）里游历')
  return { geo, region, here }
}

/** 在某片区域游历的预计：就在此地（local，不用赶路），或要先赶路几年（到这片区域里最近的地点） */
export function wanderEstimate(game: GameState, regionId: string): { local: boolean; years: number } {
  const { region, here } = lowestRegion(game, regionId)
  if (here.region.id === region.id) return { local: true, years: 0 }
  return { local: false, years: travelEstimate(game, nearestLeafIn(here, region).id).years }
}

/**
 * 游历：
 * 1. regionId 必须是最低一级可见区域；不在这片区域里的话，先走到这片区域里离当前位置最近的地点（路程年数、保底经验、功法修炼同「前往」）；
 * 2. 然后游历：每步 1 年，上限 wanderMaxYears（当前境界寿元 × WANDER.lifespanRatio），每年遇事概率 wanderEventChancePerYear（走满上限都没遇事的概率恰为 WANDER.noEventChance）。
 *    为了高境界（上限最高十万年）也快，按几何分布一次抽出「距下一次遇事还有几年」，把这几年的公共时间推进（寿元、道境步时检查）、
 *    按打坐一半的效率加保底经验（受临破限制）、修炼挂载的功法一次做完，再掷一次正式事件，遇到就停（一次游历只触发一件事）；事件按两层表先掷模块、再在模块里抽内容
 *    （用户 2026-12-08 定；机缘是奇遇里的一种内容，运为 0 时不可用，奇遇就全是历险）。某个模块的内容全都不可用时这一年按无事处理，从下一年起重新抽；
 *    上限内都没遇事就以「游历多年，未遇奇事」结束；
 * 3. 遇事时位置设成这片区域里随机的一个地点并记为去过，事件的地形取这个地点（机缘的发生地从这片区域的地点里挑）；
 *    没遇事时结束也停在随机的一个地点；遇到机缘时它的耽搁年数算进游历年数；
 * 4. 坐化或道境身死回档时立即停止，不再掷事件，位置不变（机缘的耽搁导致坐化时，事件照常返回，记录里带着坐化的事件）。
 * 随机数全部走 game.rng，同样的状态结果相同。
 * overrides（开发模式，可选）：alwaysEvent 每年都遇事（第一年就遇）；forceType 强制模块；forceContent 强制内容。默认不强制，行为不变。
 */
export function wander(game: GameState, regionId: string, overrides?: EventOverrides): WanderResult {
  if (game.status === 'dead') throw new Error('主角已坐化，无法游历')
  const { geo, region, here } = lowestRegion(game, regionId)
  const events: GameEvent[] = []
  let g = game
  const realmBefore = game.realm.realmId

  // 1. 先赶路
  if (here.region.id !== region.id) {
    const r = travelTo(g, nearestLeafIn(here, region).id)
    events.push(...r.events)
    g = r.game
    if (g.status === 'dead' || g.realm.realmId !== realmBefore) return { game: g, events }
  }
  events.push({ kind: 'narration', text: `你在${region.name}一带游历……` })

  // 2. 游历，遇到第一件事就停
  const speed = REALM_NUMBERS[g.realm.realmId]?.meditationPerYear ?? 0
  let years = 0
  let gained = 0
  let event: TravelEvent | undefined
  let stopped = null as GameEvent[] | null
  const trainEvents: GameEvent[] = []
  /** 随机挑这片区域里的一个地点，主角停在那里并记为去过 */
  const settleAtRandomLeaf = (from: GameState): { game: GameState; leaf: GeoCell } => {
    const [pick, rng] = nextRandom(from.rng)
    const leaf = region.cells[Math.min(region.cells.length - 1, Math.floor(pick * region.cells.length))]!
    return { game: { ...from, rng, map: markVisited({ ...from.map!, locationCellId: leaf.id }, geo, leaf.id) }, leaf }
  }
  const maxYears = wanderMaxYears(realmBefore)
  const p = wanderEventChancePerYear(maxYears)
  /** 一次性走 n 年（寿元、道境步时限会截断）；坐化或境界变化（道境回档）时记下 stopped 并返回 false */
  const advance = (n: number): boolean => {
    const step = clampYears(g, n)
    const m = meditate(g.realm, step * TRAVEL_EVENTS.meditationRatio)
    const trained = trainTechniques({ ...g, realm: m.state }, step)
    const yearEvents: GameEvent[] = []
    g = elapse(trained.game, step, yearEvents)
    years += step
    gained += m.gained
    trainEvents.push(...trained.events)
    if (g.status === 'dead' || g.realm.realmId !== realmBefore) {
      stopped = yearEvents
      return false
    }
    return true
  }
  let remaining = maxYears
  while (remaining > 0) {
    // 距下一次遇事还有几年（alwaysEvent 时第一年就遇）
    let k = 1
    if (!overrides?.alwaysEvent && p > 0 && p < 1) {
      const [v, rng] = nextRandom(g.rng)
      g = { ...g, rng }
      k = yearsUntilEvent(p, v)
    } else if (!overrides?.alwaysEvent && p <= 0) {
      k = Infinity
    }
    if (k > remaining) {
      // 余下的年数里都没遇事：走完上限
      advance(remaining)
      break
    }
    remaining -= k
    if (!advance(k)) break
    // 有事：先停在这片区域里随机的一个地点，再按两层表掷模块和内容（模块的内容全都不可用时 event 为 null，这一年按无事处理，位置也不动）
    const at = settleAtRandomLeaf(g)
    const rolled = rollEventOfKind(at.game, terrainTextOf(at.leaf), 'wander', overrides, region.cells)
    if (rolled.event) {
      g = rolled.game
      event = rolled.event
      // 机缘的耽搁年数算进游历年数（时间已经走过了）
      if (event.type === 'encounter' && event.incident) years += event.incident.spentYears
      break
    }
    g = { ...g, rng: rolled.game.rng }
  }

  // 3. 汇总：游历几年、修为
  const alive = stopped === null
  let summary = `游历 ${fmtNum(years)} 年`
  if (speed > 0 && alive) {
    summary += gained > 0 ? `，修为 +${fmtNum(gained)}${realmPhase(g.realm) === 'verge' ? '，已至临破' : ''}` : '，游历见闻虽多，修为已至临破'
  }
  events.push({ kind: 'system', text: summary })
  events.push(...trainEvents)

  // 4. 坐化 / 回档：立即停止
  if (stopped) {
    events.push(...stopped)
    return { game: g, events }
  }

  // 5. 遇事：事件交给界面
  if (event) return { game: g, events, event }

  // 6. 没遇事：停在这片区域里随机的一个地点，记为去过
  g = settleAtRandomLeaf(g).game
  events.push({ kind: 'narration', text: '游历多年，未遇奇事。' })
  return { game: g, events }
}
