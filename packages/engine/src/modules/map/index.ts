// 地图模块：区域分 1–16 级（级别 = 大境界序号），主角境界为 o 时可见 R_o、R_o+1、R_o+2 三级，嵌套成一棵树：
// 最高一级的每个格子都细分到最低一级，最低一级的格子就是可以前往的地点，任何一个都能去，路上花的时间按距离算。
// 几何由代码按种子生成（几何的随机数全由「种子 + 区域 key」派生，不动 game.rng），名字和描述由 AI 按批次填，AI 失败时用占位名。
// 结构、读档还原和 AI 任务见 tree.ts。
import { defineModule } from '../../module'
import { clampYears, elapse, trainTechniques, type ActionResult, type GameEvent, type GameState } from '../../game'
import { REALM_NUMBERS, meditate, realmPhase } from '../realm'
import { TRAVEL_EVENTS } from './data'
import { mapStateSchema, type MapState } from './schemas'
import { hydrateMap, markVisited, realmOrderOf, type GeoCell, type GeoMap, type GeoRegion } from './tree'

export * from './data'
export * from './geometry'
export * from './schemas'
export * from './tree'
export * from './detail'
export * from './origin'

/** 读档后的完整地图视图（含几何）；没有地图或地图已损坏返回 null */
export function geoMapOf(game: GameState): GeoMap | null {
  if (!game.map) return null
  try {
    return hydrateMap(game.map, game.seed)
  } catch {
    return null
  }
}

/** 当前所在的格子（最低一级的地点）和它所属的区域；没有地图返回 null */
export function currentLocation(game: GameState): { cell: GeoCell; region: GeoRegion } | null {
  const geo = geoMapOf(game)
  const cell = geo?.cellById.get(game.map!.locationCellId)
  return cell ? { cell, region: cell.region } : null
}

/** 主角在各级区域里所处的格子，从最低一级到最高一级：[{ region, cell }]，cell 是主角（或他所在的下级区域）在该区域里所处的格子 */
export function locationChain(game: GameState): { region: GeoRegion; cell: GeoCell }[] {
  const here = currentLocation(game)
  if (!here) return []
  const out: { region: GeoRegion; cell: GeoCell }[] = []
  for (let c: GeoCell | undefined = here.cell; c; c = c.region.parentCell) out.push({ region: c.region, cell: c })
  return out
}

/** 一个格子从最高一级到它自己的路径，如「云州 · 临安县 · 清河乡 · 柳家湾」 */
export function cellPathText(cell: GeoCell): string {
  const names: string[] = []
  let top: GeoRegion = cell.region
  for (let c: GeoCell | undefined = cell; c; c = c.region.parentCell) {
    names.unshift(c.name)
    top = c.region
  }
  return [top.name, ...names].join(' · ')
}

/** 当前位置的完整路径；没有地图返回 null */
export function locationLabel(game: GameState): string | null {
  const here = currentLocation(game)
  return here ? cellPathText(here.cell) : null
}

/** 战斗用的地形文字，如「落霞镇（集镇）」 */
export function terrainTextOf(cell: Pick<GeoCell, 'name' | 'terrain'>): string {
  return `${cell.name}（${cell.terrain}）`
}

/** 当前所在地的地形文字（战斗地形用）；没有地图返回 undefined */
export function locationTerrainText(game: GameState): string | undefined {
  const here = currentLocation(game)
  return here ? terrainTextOf(here.cell) : undefined
}

/** 地图里是否还有没生成名字的区域 */
export function hasUnnamedRegion(game: GameState): boolean {
  return geoMapOf(game)?.regions.some((r) => !r.named) ?? false
}

// ---- 移动与时间 ----

/** 每走「一格」（最低一级相邻格子中心的平均间距）花的年数：按主角大境界序号查 TRAVEL_EVENTS.yearsPerHop */
export function travelYearsPerHop(game: GameState): number {
  const order = realmOrderOf(game)
  const row = TRAVEL_EVENTS.yearsPerHop.find((r) => order <= r.maxOrder) ?? TRAVEL_EVENTS.yearsPerHop[TRAVEL_EVENTS.yearsPerHop.length - 1]!
  return row.years
}

/** 两个格子中心的全局坐标距离 */
export function distanceBetween(a: Pick<GeoCell, 'center'>, b: Pick<GeoCell, 'center'>): number {
  return Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1])
}

export interface TravelEstimateInfo {
  /** 全局坐标里的直线距离 */
  distance: number
  /** 折合几「格」= 距离 / 最低一级相邻格子中心的平均间距 */
  hops: number
  /** 路程年数 = max(1, round(hops × 每格年数))（未按寿元截断） */
  years: number
  /** 保底经验（按打坐一半的效率，最多到临破线）；没有则为 0 */
  exp: number
}

function leafTarget(game: GameState, cellId: string): { geo: GeoMap; here: GeoCell; target: GeoCell } {
  const geo = geoMapOf(game)
  const here = geo?.cellById.get(game.map!.locationCellId)
  if (!geo || !here) throw new Error('还没有地图')
  const target = geo.cellById.get(cellId)
  if (!target || target.child) throw new Error('只能前往地点（最低一级的格子）')
  return { geo, here, target }
}

/** 前往某个地点的预计距离、路程年数和保底经验（界面信息卡显示用） */
export function travelEstimate(game: GameState, cellId: string): TravelEstimateInfo {
  const { geo, here, target } = leafTarget(game, cellId)
  const distance = distanceBetween(here, target)
  const hops = distance / geo.spacing
  const years = Math.max(1, Math.round(hops * travelYearsPerHop(game)))
  const exp = meditate(game.realm, clampYears(game, years) * TRAVEL_EVENTS.meditationRatio).gained
  return { distance, hops, years, exp }
}

const fmtNum = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 0 })

/**
 * 在路上度过若干年（赶路和寻访共用）：按寿元截断，打坐一半的效率得保底经验（最多到临破线，不触发打坐实物），
 * 挂载的功法照常修炼，时间推进时检查寿元耗尽和道境步时。事件按发生顺序追加进 events，返回新状态。
 */
export function journey(game: GameState, years: number, events: GameEvent[]): GameState {
  const actual = clampYears(game, years)
  const speed = REALM_NUMBERS[game.realm.realmId]?.meditationPerYear ?? 0
  const m = meditate(game.realm, actual * TRAVEL_EVENTS.meditationRatio)
  const realmBefore = game.realm.realmId
  // 挂载的功法按路程年数逐年修炼（不影响上面算出的保底经验）；事件放在游历所得之后
  const trained = trainTechniques({ ...game, realm: m.state }, actual)
  const next = elapse(trained.game, actual, events)
  // 走到一半坐化或道境身死回档了就不再记游历所得
  if (next.status === 'alive' && next.realm.realmId === realmBefore && speed > 0 && actual > 0) {
    if (m.gained > 0) {
      events.push({ kind: 'system', text: `一路游历，修为 +${fmtNum(m.gained)}${realmPhase(m.state) === 'verge' ? '，已至临破' : ''}` })
    } else {
      events.push({ kind: 'system', text: '游历见闻虽多，修为已至临破，未能再进' })
    }
  }
  events.push(...trained.events)
  return next
}

/**
 * 移动到任意一个最低一级的地点（不是当前所在的）。
 * 路程要花时间（按距离算：年数 = max(1, round(距离 / 平均格间距 × 每格年数))，走公共时间推进，路上照样检查寿元耗尽和道境步时），
 * 并按打坐一半的效率得到保底经验（最多到临破线，不触发打坐实物）。坐化后调用方不应再掷途中事件。
 */
export function travelTo(game: GameState, cellId: string): ActionResult {
  if (game.status === 'dead') throw new Error('主角已坐化，无法游历')
  if (!game.map) throw new Error('还没有地图')
  if (cellId === game.map.locationCellId) throw new Error('你已经在这里了')
  const { geo, target } = leafTarget(game, cellId)

  const info = travelEstimate(game, cellId)
  const events: GameEvent[] = [{ kind: 'narration', text: `你动身前往${target.name}，路途约 ${fmtNum(info.years)} 年` }]
  // 走到哪里，哪里（和它所在的各级区域）就算去过
  const moved: GameState = { ...game, map: markVisited({ ...game.map, locationCellId: cellId }, geo, cellId) }
  return { game: journey(moved, info.years, events), events }
}

/** 旧存档的地图校验：结构对、能还原成树且当前位置是最低一级的格子才保留（旧版的平铺结构过不了校验，会被丢掉重建） */
export function validMap(map: unknown, seed: string): MapState | undefined {
  const r = mapStateSchema.safeParse(map)
  if (!r.success) return undefined
  try {
    const cell = hydrateMap(r.data, seed).cellById.get(r.data.locationCellId)
    return cell && !cell.child ? r.data : undefined
  } catch {
    return undefined
  }
}

export const mapModule = defineModule<MapState>({
  id: 'map',
  name: '地图',
  description: '地图随境界由小向大扩展，一次显示三级，嵌套成一棵树；所有最低一级的地点都能前往，路上按距离花时间，途中随机发生事件',
  deps: ['realm'],
  schema: mapStateSchema,
  prompts: {
    world: 'world.md',
    regionChildren: 'region-children.md',
    regionParent: 'region-parent.md',
    regionSubtree: 'region-subtree.md',
    locationsDetail: 'locations-detail.md',
    regionsDetail: 'regions-detail.md',
  },
})
