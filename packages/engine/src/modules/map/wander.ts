// 游历：选一片最低一级的区域（炼体时是乡野，星辰时是郡县，以此类推），一直走，直到遇上第一件事为止，处理完这件事，这次游历就结束。
// 结束时停在这片区域里随机的一个地点（记为去过，详细描述照常懒加载）。和「前往」（去一个具体地点，赶路途中掷事件）是两回事。
import { clampYears, elapse, trainTechniques, type GameEvent, type GameState } from '../../game'
import { nextRandom } from '../../random'
import { REALM_NUMBERS, meditate, realmPhase } from '../realm'
import { TRAVEL_EVENTS, WANDER } from './data'
import { rollIncident, type Incident, type TravelEvent } from '../events'
import { rollEventOfKind } from './events'
import { currentLocation, distanceBetween, geoMapOf, terrainTextOf, travelEstimate, travelTo } from './index'
import { markVisited, type GeoCell, type GeoMap, type GeoRegion } from './tree'

export interface WanderResult {
  game: GameState
  events: GameEvent[]
  /** 游历途中发生的非交互小事件（按发生顺序）：已经应用到 game 里，不打断游历；界面按顺序流式写成经历，再追加汇总事件 */
  incidents: Incident[]
  /** 游历途中遇上的事件，交给界面走事件卡 / 战斗流程；没遇事（或坐化、回档）为 undefined */
  event?: TravelEvent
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
 * 2. 然后逐年游历：每年走公共时间推进（寿元、道境步时检查），按打坐一半的效率加保底经验（受临破限制），修炼挂载的功法，
 *    再按 WANDER.eventChancePerYear 掷一次事件，遇到就停；一次最多 WANDER.maxYears 年，都没遇事就以「游历多年，未遇奇事」结束；
 * 3. 结束时位置设成这片区域里随机的一个地点并记为去过；遇事时返回事件（事件的地形取这个地点），交给界面走事件卡 / 战斗流程；
 * 4. 坐化或道境身死回档时立即停止，不再掷事件，位置不变。
 * 随机数全部走 game.rng，同样的状态结果相同。
 */
export function wander(game: GameState, regionId: string): WanderResult {
  if (game.status === 'dead') throw new Error('主角已坐化，无法游历')
  const { geo, region, here } = lowestRegion(game, regionId)
  const events: GameEvent[] = []
  const incidents: Incident[] = []
  let g = game
  const realmBefore = game.realm.realmId

  // 1. 先赶路
  if (here.region.id !== region.id) {
    const r = travelTo(g, nearestLeafIn(here, region).id)
    events.push(...r.events)
    g = r.game
    if (g.status === 'dead' || g.realm.realmId !== realmBefore) return { game: g, events, incidents }
  }
  events.push({ kind: 'narration', text: `你在${region.name}一带游历……` })

  // 2. 逐年游历，遇到第一件事就停
  const speed = REALM_NUMBERS[g.realm.realmId]?.meditationPerYear ?? 0
  let years = 0
  let gained = 0
  let met = false
  let stopped: GameEvent[] | null = null
  const trainEvents: GameEvent[] = []
  for (let y = 0; y < WANDER.maxYears; y++) {
    const step = clampYears(g, 1)
    const m = meditate(g.realm, step * TRAVEL_EVENTS.meditationRatio)
    const trained = trainTechniques({ ...g, realm: m.state }, step)
    const yearEvents: GameEvent[] = []
    g = elapse(trained.game, step, yearEvents)
    years += step
    gained += m.gained
    trainEvents.push(...trained.events)
    if (g.status === 'dead' || g.realm.realmId !== realmBefore) {
      stopped = yearEvents
      break
    }
    // 非交互小事件：每年先掷一次（运为 0 不掷），不打断游历；耽搁会多花一年
    const inc = rollIncident(g, { cells: region.cells, used: incidents.map((i) => i.placeCellId) })
    g = inc.game
    if (inc.incident) {
      incidents.push(inc.incident)
      years += inc.incident.spentYears
      if (g.status === 'dead' || g.realm.realmId !== realmBefore) {
        stopped = []
        break
      }
    }
    const [v, rng] = nextRandom(g.rng)
    g = { ...g, rng }
    if (v < WANDER.eventChancePerYear) {
      met = true
      break
    }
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
    return { game: g, events, incidents }
  }

  // 5. 停在这片区域里随机的一个地点，记为去过
  const [pick, rng] = nextRandom(g.rng)
  const leaf = region.cells[Math.min(region.cells.length - 1, Math.floor(pick * region.cells.length))]!
  g = { ...g, rng, map: markVisited({ ...g.map!, locationCellId: leaf.id }, geo, leaf.id) }

  if (met) {
    const rolled = rollEventOfKind(g, terrainTextOf(leaf), 'wander')
    if (rolled.event) return { game: rolled.game, events, incidents, event: rolled.event }
    g = rolled.game
  }
  events.push({ kind: 'narration', text: '游历多年，未遇奇事。' })
  return { game: g, events, incidents }
}
