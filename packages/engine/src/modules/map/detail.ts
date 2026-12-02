// 详细描述的懒加载与可见规则。
// - 最低一级的地点（第 o−1 级）：主角走到哪个地点，才为那一个地点生成详细描述（locations-detail.md，count 1）；
// - 最低一级区域的格子（第 o 级，如乡野）：主角第一次进入某个更上一级区域（如郡县）时，为它下面所有格子一次生成描述（regions-detail.md）；
// - 更高的各级：沿用 world.md / region-parent.md 一并写的一句话描述。
// 开局为起点生成一次。可见规则只影响界面显示，数据照存；没去过的地方只显示名字和地形，写「尚未踏足，不知详情」。
import type { GameState } from '../../game'
import { formatRealmStatus } from '../realm'
import { detailsSchemaFor, type DetailsOut } from './schemas'
import { ancestorsText, scaleName, updateCellAt, type GeoCell, type GeoRegion } from './tree'
import { currentLocation, geoMapOf } from './index'

// ---- 去过 ----

/** 去过的 id 集合：记录下来的，加上主角现在所在的地点和它所在的各级区域 */
export function visitedSet(game: GameState): Set<string> {
  const out = new Set(game.map?.visited ?? [])
  const here = currentLocation(game)
  if (here) {
    out.add(here.cell.id)
    for (let c: GeoCell | undefined = here.cell; c; c = c.region.parentCell) out.add(c.region.id)
  }
  return out
}

/** 一个格子算不算「去过」：最低一级的地点看它自己，其余看它下面的区域 */
export function isCellVisited(game: GameState, cell: GeoCell): boolean {
  const seen = visitedSet(game)
  return cell.child ? seen.has(cell.child.id) : seen.has(cell.id)
}

// ---- 显示规则 ----

/** 详细描述挂在哪：最低一级的地点，和最低一级区域的格子（乡野）；更高的格子用一句话描述 */
export type DescriptionSlot = 'detail' | 'description'

export interface CellKnowledge {
  /** 去过（或主角身处其中）才知道详情 */
  known: boolean
  slot: DescriptionSlot
  /** 可以显示的描述；没去过、或详细描述还没生成时为 null */
  text: string | null
  /** 详细描述的任务键（见 detailKey）；这个格子不需要详细描述时为 null */
  detailKey: string | null
}

/**
 * 界面里一个格子该显示什么描述：
 * - 最低一级的地点：自己去过，才显示详细描述；没去过的（包括同一个乡野里的其他地点）只显示名字、地形；
 * - 最低一级区域的格子（乡野）：主角身处其中或到过，才显示（详细）描述；
 * - 更高一级的格子（郡县、州府……）：身处其中或到过，才显示一句话描述。
 * 「特点」（十字以内）不显示，没去过的地方只给名字和地形。
 */
export function cellKnowledge(game: GameState, cell: GeoCell): CellKnowledge {
  const geo = geoMapOf(game)
  const known = isCellVisited(game, cell)
  const isLeaf = !cell.child
  const isLowestRegionCell = !!geo && cell.region.level === geo.lowestLevel + 1
  const slot: DescriptionSlot = isLeaf || isLowestRegionCell ? 'detail' : 'description'
  const raw = slot === 'detail' ? cell.detail : cell.description
  const detailKey = isLeaf ? `loc:${cell.id}` : isLowestRegionCell ? `reg:${cell.region.id}` : null
  return { known, slot, text: known && raw && raw.trim() ? raw.trim() : null, detailKey }
}

// ---- 任务 ----

export type DetailTask =
  /** 为一个地点（最低一级的格子）写详细描述，count 1 */
  | { kind: 'location'; cellId: string }
  /** 为最低一级区域的上一级区域（如郡县）下面所有的格子（乡野）写描述 */
  | { kind: 'region'; regionId: string }

export const detailKey = (t: DetailTask): string => (t.kind === 'location' ? `loc:${t.cellId}` : `reg:${t.regionId}`)

/**
 * 还缺详细描述的任务：去过的地点没有 detail、去过的郡县（最低一级区域的上一级区域）下面有格子没有 detail。
 * 区域还是占位名（没命名）的先不生成；没有地图返回空。第一次进入才有，写进去之后不会再有。
 */
export function detailTasks(game: GameState): DetailTask[] {
  const geo = geoMapOf(game)
  if (!geo) return []
  const seen = visitedSet(game)
  const tasks: DetailTask[] = []
  for (const r of geo.regions) {
    if (r.level === geo.lowestLevel + 1 && seen.has(r.id) && r.named && r.cells.some((c) => c.detail === undefined)) tasks.push({ kind: 'region', regionId: r.id })
  }
  for (const c of geo.leaves) {
    if (seen.has(c.id) && c.region.named && c.detail === undefined) tasks.push({ kind: 'location', cellId: c.id })
  }
  return tasks
}

export interface DetailRequest {
  promptFile: 'locations-detail.md' | 'regions-detail.md'
  vars: Record<string, string>
  count: number
}

const trait = (c: GeoCell) => {
  const t = c.description.trim()
  return `${c.terrain}${t ? `，${t}` : ''}`
}

const aboveText = (r: GeoRegion) => (r.parentCell ? ancestorsText(r.parentCell.region) : '无')
const regionDesc = (r: GeoRegion) => r.parentCell?.detail?.trim() || r.description.trim() || '（尚无描述）'

/** 一个详细描述任务调用 AI 所需的提示词变量 */
export function planDetailTask(game: GameState, task: DetailTask): DetailRequest {
  const geo = geoMapOf(game)
  if (!geo) throw new Error('还没有地图')
  const playerRealm = formatRealmStatus(game.realm)
  if (task.kind === 'location') {
    const cell = geo.cellById.get(task.cellId)
    if (!cell || cell.child) throw new Error(`找不到地点：${task.cellId}`)
    const r = cell.region
    return {
      promptFile: 'locations-detail.md',
      count: 1,
      vars: {
        region: r.name,
        scale: scaleName(r.level),
        ancestors: aboveText(r),
        regionDescription: regionDesc(r),
        regionTerrain: r.terrain,
        playerRealm,
        count: '1',
        locations: `1. ${cell.name}（${trait(cell)}）`,
      },
    }
  }
  const r = geo.regionById.get(task.regionId)
  if (!r) throw new Error(`找不到区域：${task.regionId}`)
  return {
    promptFile: 'regions-detail.md',
    count: r.cells.length,
    vars: {
      region: r.name,
      scale: scaleName(r.level),
      ancestors: aboveText(r),
      regionDescription: regionDesc(r),
      regionTerrain: r.terrain,
      playerRealm,
      count: String(r.cells.length),
      childScale: scaleName(r.level - 1),
      children: r.cells.map((c, i) => `${i + 1}. ${c.name}（${trait(c)}）`).join('\n'),
    },
  }
}

export { detailsSchemaFor }

/** 把详细描述写进树（每个地点 / 每个区域只生成一次）；不给结果（失败）时什么都不变，个数不对会抛错 */
export function applyDetails(game: GameState, task: DetailTask, result?: DetailsOut): GameState {
  if (!game.map) throw new Error('还没有地图')
  if (!result) return game
  const geo = geoMapOf(game)
  if (!geo) throw new Error('还没有地图')
  const root = game.map.root
  if (task.kind === 'location') {
    const cell = geo.cellById.get(task.cellId)
    if (!cell || cell.child) throw new Error(`找不到地点：${task.cellId}`)
    if (result.details.length !== 1) throw new Error('details 数量必须正好是 1 个')
    const text = result.details[0]!.description
    return { ...game, map: { ...game.map, root: updateCellAt(root, cell.path, (c) => ({ ...c, detail: text })) } }
  }
  const r = geo.regionById.get(task.regionId)
  if (!r) throw new Error(`找不到区域：${task.regionId}`)
  if (result.details.length !== r.cells.length) throw new Error(`details 数量必须正好是 ${r.cells.length} 个`)
  const patch = (region: typeof root): typeof root => ({ ...region, cells: region.cells.map((c, i) => ({ ...c, detail: result.details[i]!.description })) })
  const parentPath = r.parentCell?.path
  const next = parentPath ? updateCellAt(root, parentPath, (c) => ({ ...c, child: patch(c.child!) })) : patch(root)
  return { ...game, map: { ...game.map, root: next } }
}
