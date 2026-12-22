// 地图的树：最高一级区域 → 格子 → 每个格子的下级区域 → 格子 → …… 一直到最低可见一级，最低一级的格子就是可以前往的地点。
// 存档里只存名字（见 schemas.ts 的 MapState），几何由种子派生：hydrateMap 读档时按「游戏种子 + 区域 key + 格子数」重新算出几何，
// 并一层层套用「等比缩放进父格子的外接矩形」的变换，得到每个格子的全局坐标（渲染用的是同一套变换）。
import type { GameState } from '../../game'
import { hashSeed, nextRandom } from '../../random'
import { REALMS, getRealm, realmSystemText } from '../realm'
import { MAP_CELL_COUNT, MAP_INSPIRATIONS, MAP_SCALES, MAX_MAP_LEVEL, PLACEHOLDER, namingOf, terrainsForLevel } from './data'
import { ROOT_POLYGON, boundsOf, polygonArea, subdivide, type CellGeometry, type Point } from './geometry'
import {
  cellsSchemaFor,
  parentSchemaFor,
  subtreeSchemaFor,
  worldSchemaFor,
  type CellOut,
  type CellsOut,
  type MapCell,
  type MapRegion,
  type MapState,
  type ParentOut,
  type SubtreeOut,
  type WorldOut,
} from './schemas'

// ---- 层级 ----

/** 主角大境界序号 */
export function realmOrderOf(game: GameState): number {
  return getRealm(game.realm.realmId)?.order ?? 1
}

/**
 * 地图档位：大境界序号 ≤ realmOrder 且不是过渡境界（flags.transitional）的境界个数。
 * 过渡境界不扩地图（视野和前一个境界相同）；读的是境界数据里的标记，作者改了过渡境界，地图自动跟着变。
 */
export function mapTierOf(realmOrder: number): number {
  return REALMS.filter((r) => r.order <= realmOrder && !r.flags.transitional).length
}

/** 大境界序号为 o 时应可见的区域级别：[t, t+1, t+2]，t = mapTierOf(o)，按 MAX_MAP_LEVEL 封顶 */
export function requiredLevels(realmOrder: number): number[] {
  if (!Number.isInteger(realmOrder) || realmOrder < 1 || realmOrder > MAX_MAP_LEVEL) throw new Error(`大境界序号必须是 1 到 ${MAX_MAP_LEVEL} 的整数`)
  const t = mapTierOf(realmOrder)
  const levels: number[] = []
  for (let l = t; l <= Math.min(t + 2, MAX_MAP_LEVEL); l++) levels.push(l)
  return levels
}

/** 区域级别 k 的名字，如「乡野」 */
export function scaleName(level: number): string {
  return MAP_SCALES[level]?.name ?? `第 ${level} 级`
}

export const isPlaceholderName = (name: string) => name === PLACEHOLDER.region || name.startsWith(PLACEHOLDER.cellPrefix)

// ---- 派生随机数（几何和占位全由它们决定，同一个种子结果相同；不动 game.rng） ----

function rand(key: string): number {
  return nextRandom(hashSeed(key))[0]
}

function randInt(key: string, min: number, max: number): number {
  return min + Math.floor(rand(key) * (max - min + 1))
}

function shuffled<T>(list: readonly T[], key: string): T[] {
  const out = [...list]
  let state = hashSeed(key)
  for (let i = out.length - 1; i > 0; i--) {
    const [v, next] = nextRandom(state)
    state = next
    const j = Math.floor(v * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

function terrainsFor(key: string, level: number, count: number): string[] {
  const pool = shuffled(terrainsForLevel(level), `${key}|terrains`)
  return Array.from({ length: count }, (_, i) => pool[i % pool.length]!)
}

const saltKey = (seed: string, key: string) => `${seed}|map|${key}`

// ---- 读档后的完整视图（含几何） ----

export interface GeoCell {
  /** 由种子、区域 key 和格子下标派生，同一份存档永远一样 */
  id: string
  name: string
  terrain: string
  description: string
  /** 详细描述（懒加载，可能还没有） */
  detail?: string
  /** 在所属区域里的下标 */
  index: number
  /** 从最高一级区域一路下来的格子下标 */
  path: number[]
  /** 多边形的质心（一定在多边形里），全局坐标 */
  center: Point
  /** 多边形，全局坐标（最高一级区域是 [0, 1000]²）；子格子正好拼满父格子 */
  polygon: Point[]
  /** 同一区域里相邻的格子 id（共用一段正长度的边） */
  neighbors: string[]
  region: GeoRegion
  child?: GeoRegion
}

export interface GeoRegion {
  id: string
  key: string
  level: number
  /** 下级区域的名字、地形、描述就是它在上级里对应格子的 */
  name: string
  terrain: string
  description: string
  named: boolean
  cells: GeoCell[]
  parentCell?: GeoCell
  /** 这个区域占的形状（全局坐标）：上级对应格子的多边形；最高一级是 [0, 1000]² 的正方形 */
  polygon: Point[]
  /** polygon 的外接矩形 */
  bounds: { x: number; y: number; w: number; h: number }
  /** 0 = 最低一级（地点所在的区域），越大越高 */
  rank: number
}

export interface GeoMap {
  root: GeoRegion
  /** 先序（从大到小）排列的全部区域 */
  regions: GeoRegion[]
  regionById: Map<string, GeoRegion>
  cellById: Map<string, GeoCell>
  /** 最低一级的全部格子 = 可以前往的地点 */
  leaves: GeoCell[]
  leafRegions: GeoRegion[]
  topLevel: number
  lowestLevel: number
  /** 最低一级里相邻格子中心的平均间距（全局坐标），用来把距离换算成「几格」 */
  spacing: number
  /** 每一级（rank 0 = 最低一级）格子的平均边长（面积的平方根，全局坐标），界面用它决定缩放到哪一级时点击和地名落在哪一级 */
  cellSizeByRank: number[]
}

const geometryCache = new Map<string, CellGeometry[]>()

/** 细分一个区域：种子由「游戏种子 + 区域 key」决定，形状是父格子的多边形（按种子、数量、形状缓存） */
function geometryFor(seed: string, key: string, count: number, polygon: readonly Point[]): CellGeometry[] {
  const k = `${saltKey(seed, key)}|${count}|${polygon.map((p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`).join(';')}`
  let g = geometryCache.get(k)
  if (!g) {
    if (geometryCache.size > 6000) geometryCache.clear()
    g = subdivide(saltKey(seed, key), polygon, count)
    geometryCache.set(k, g)
  }
  return g
}

export const regionIdOf = (seed: string, region: Pick<MapRegion, 'level' | 'key'>) => `r${region.level}-${hashSeed(saltKey(seed, region.key)).toString(36)}`

const hydrateCache = new WeakMap<MapRegion, { seed: string; geo: GeoMap }>()

/**
 * 把存档里的树还原成带几何的完整视图（按树对象缓存，同一份地图只算一次）。
 * 结构不对（级别不连续、最低一级不整齐、id 重复）会抛错。
 */
export function hydrateMap(map: MapState, seed: string): GeoMap {
  const hit = hydrateCache.get(map.root)
  if (hit && hit.seed === seed) return hit.geo

  const regions: GeoRegion[] = []
  const regionById = new Map<string, GeoRegion>()
  const cellById = new Map<string, GeoCell>()

  const build = (data: MapRegion, parent: GeoCell | null): GeoRegion => {
    const polygon: Point[] = parent ? parent.polygon : [...ROOT_POLYGON]
    const id = regionIdOf(seed, data)
    if (regionById.has(id)) throw new Error('地图结构不对：区域重复')
    const geo = geometryFor(seed, data.key, data.cells.length, polygon)
    const region: GeoRegion = {
      id,
      key: data.key,
      level: data.level,
      name: parent ? parent.name : (data.name ?? PLACEHOLDER.region),
      terrain: parent ? parent.terrain : (data.terrain ?? ''),
      description: parent ? parent.description : (data.description ?? ''),
      named: data.named,
      cells: [],
      polygon,
      bounds: boundsOf(polygon),
      rank: 0,
    }
    if (parent) region.parentCell = parent
    regions.push(region)
    regionById.set(id, region)
    const basePath = parent ? parent.path : []
    region.cells = data.cells.map((c, i): GeoCell => {
      const g = geo[i]!
      const cell: GeoCell = {
        id: `${id}.${i}`,
        name: c.name,
        terrain: c.terrain,
        description: c.description,
        index: i,
        path: [...basePath, i],
        center: g.center,
        polygon: g.polygon,
        neighbors: g.neighbors.map((j) => `${id}.${j}`),
        region,
      }
      if (c.detail !== undefined) cell.detail = c.detail
      cellById.set(cell.id, cell)
      return cell
    })
    data.cells.forEach((c, i) => {
      if (!c.child) return
      if (c.child.level !== data.level - 1) throw new Error('地图结构不对：下级区域的级别必须正好低一级')
      region.cells[i]!.child = build(c.child, region.cells[i]!)
    })
    return region
  }

  const root = build(map.root, null)
  const leaves = [...cellById.values()].filter((c) => !c.child)
  const lowestLevel = Math.min(...regions.map((r) => r.level))
  if (leaves.some((c) => c.region.level !== lowestLevel)) throw new Error('地图结构不对：最低一级必须整齐')
  for (const r of regions) r.rank = r.level - lowestLevel
  const leafRegions = regions.filter((r) => r.level === lowestLevel)

  let sum = 0
  let n = 0
  for (const r of leafRegions) {
    for (const a of r.cells) {
      for (const bid of a.neighbors) {
        const b = cellById.get(bid)!
        if (b.index <= a.index) continue
        sum += Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1])
        n++
      }
    }
  }
  const cellSizeByRank = Array.from({ length: root.level - lowestLevel + 1 }, (_, rank) => {
    const cells = regions.filter((r) => r.rank === rank).flatMap((r) => r.cells)
    return cells.reduce((acc, c) => acc + Math.sqrt(polygonArea(c.polygon)), 0) / Math.max(1, cells.length)
  })
  const geo: GeoMap = { root, regions, regionById, cellById, leaves, leafRegions, topLevel: root.level, lowestLevel, spacing: n > 0 ? sum / n : 1, cellSizeByRank }
  hydrateCache.set(map.root, { seed, geo })
  return geo
}

/** 一个格子往上数的各级祖先区域名，从大到小，如「云州（州府） → 临安县（郡县）」；最大一级写「无」 */
export function ancestorsText(region: GeoRegion): string {
  const chain: GeoRegion[] = []
  for (let r: GeoRegion | undefined = region; r; r = r.parentCell?.region) chain.unshift(r)
  return chain.length === 0 ? '无' : chain.map((r) => `${r.name}（${scaleName(r.level)}）`).join(' → ')
}

// ---- 构建与整理树（存档里的紧凑形式） ----

function buildRegionData(seed: string, level: number, key: string): MapRegion {
  const count = randInt(`${saltKey(seed, key)}|count`, MAP_CELL_COUNT[0], MAP_CELL_COUNT[1])
  const terrains = terrainsFor(saltKey(seed, key), level, count)
  return {
    level,
    key,
    named: false,
    cells: terrains.map((terrain, i) => ({
      name: `${PLACEHOLDER.cellPrefix}${PLACEHOLDER.ordinals[i] ?? i + 1}`,
      terrain,
      description: PLACEHOLDER.description,
    })),
  }
}

/** 最高一级区域：带自己的占位身份 */
function buildTopData(seed: string, level: number): MapRegion {
  const key = `L${level}`
  return {
    ...buildRegionData(seed, level, key),
    name: PLACEHOLDER.region,
    terrain: terrainsFor(`${saltKey(seed, key)}|self`, level + 1, 1)[0]!,
    description: PLACEHOLDER.description,
  }
}

const lowestLevelOf = (region: MapRegion): number => (region.cells[0]?.child ? lowestLevelOf(region.cells[0].child) : region.level)

/** 补齐到最低一级为 lo：级别高于 lo 的区域，每个格子都要有下级区域（缺的建占位的） */
function ensureDepth(seed: string, region: MapRegion, lo: number): MapRegion {
  if (region.level <= lo) return region
  return {
    ...region,
    cells: region.cells.map((c, i) => ({
      ...c,
      child: ensureDepth(seed, c.child ?? buildRegionData(seed, region.level - 1, `${region.key}/${i}`), lo),
    })),
  }
}

/** 去掉比 lo 更低的各级：级别为 lo 的区域的格子不再有下级 */
function truncate(region: MapRegion, lo: number): MapRegion {
  if (region.level <= lo) return { ...region, cells: region.cells.map(({ child: _child, ...c }) => c) }
  return { ...region, cells: region.cells.map((c) => (c.child ? { ...c, child: truncate(c.child, lo) } : c)) }
}

export function cellAt(root: MapRegion, path: readonly number[]): MapCell {
  let region = root
  let cell: MapCell = region.cells[path[0]!]!
  for (const i of path.slice(1)) {
    region = cell.child!
    cell = region.cells[i]!
  }
  return cell
}

export function updateCellAt(root: MapRegion, path: readonly number[], fn: (c: MapCell) => MapCell): MapRegion {
  const [i, ...rest] = path
  return {
    ...root,
    cells: root.cells.map((c, j) => (j !== i ? c : rest.length === 0 ? fn(c) : { ...c, child: updateCellAt(c.child!, rest, fn) })),
  }
}

/** 给最高一级再套一层：原来的最高一级整体成为新区域里的一个格子（带着整棵子树），其余格子补成占位的子树 */
function wrapWithNewTop(seed: string, old: MapRegion, level: number, lo: number): MapRegion {
  const top = buildTopData(seed, level)
  const seatIdx = Math.floor(rand(`${saltKey(seed, top.key)}|seat`) * top.cells.length)
  const { name, terrain, description, ...oldRegion } = old
  const cells = top.cells.map((c, i): MapCell => (i === seatIdx ? { name: name ?? PLACEHOLDER.region, terrain: terrain ?? c.terrain, description: description ?? '', child: oldRegion } : c))
  return ensureDepth(seed, { ...top, cells }, lo)
}

const pickCell = (region: GeoRegion, salt: string): GeoCell => region.cells[Math.min(region.cells.length - 1, Math.floor(rand(`${region.id}|${salt}`) * region.cells.length))]!

function pickLeaf(geo: GeoMap, seed: string): GeoCell {
  return geo.leaves[Math.min(geo.leaves.length - 1, Math.floor(rand(`${seed}|map|start`) * geo.leaves.length))]!
}

/** 走到（或站在）一个最低一级的地点：把它自己和它所在的各级区域都记为去过；没有新增就返回原对象 */
export function markVisited(map: MapState, geo: GeoMap, leafId: string): MapState {
  const leaf = geo.cellById.get(leafId)
  if (!leaf) return map
  const ids = [leaf.id]
  for (let c: GeoCell | undefined = leaf; c; c = c.region.parentCell) ids.push(c.region.id)
  const missing = ids.filter((id) => !map.visited.includes(id))
  return missing.length > 0 ? { ...map, visited: [...map.visited, ...missing] } : map
}

// ---- 开局骨架 ----

/**
 * 开局：按主角境界建好可见几级的整棵树（最高一级的每个格子都细分到最低一级）的几何和占位名，随机选一个最低一级格子作为起点。
 * 所有区域 named 都是 false，等 AI 命名（见 mapTasks）。
 */
export function createMapSkeleton(game: GameState): GameState {
  const levels = requiredLevels(realmOrderOf(game))
  const root = ensureDepth(game.seed, buildTopData(game.seed, levels[levels.length - 1]!), levels[0]!)
  const geo = hydrateMap({ root, locationCellId: '', visited: [] }, game.seed)
  const start = pickLeaf(geo, game.seed).id
  return { ...game, map: markVisited({ root, locationCellId: start, visited: [] }, geo, start) }
}

// ---- 同步整理 ----

/**
 * 同步整理可见的级别（不需要 AI），让树正好覆盖 requiredLevels（[t, t+2]，t 为地图档位，见 mapTierOf；旧存档按旧规则建的树整体下移也走这里）：
 * - 突破后：去掉比 o 更低的各级（最低一级的格子整体成为上一级的格子，主角站到它所在的那个格子上），
 *   原来的最高一级整体成为新的更大区域里的一个格子，其余格子补成占位的子树；
 * - 道境身死回档后：去掉多余的最高一级（只留主角所在的那个下级区域），最低一级的每个格子补出占位的下级区域，主角站到新细分里的一个格子上。
 * 没有地图或地图已损坏时重建骨架。没有变化返回原对象。
 */
export function syncMapLevels(game: GameState): GameState {
  const map = game.map
  if (!map) return createMapSkeleton(game)
  const seed = game.seed
  const levels = requiredLevels(realmOrderOf(game))
  const lo = levels[0]!
  const hi = levels[levels.length - 1]!
  let geo: GeoMap
  try {
    geo = hydrateMap(map, seed)
  } catch {
    return createMapSkeleton({ ...game, map: undefined })
  }
  const leaf = geo.cellById.get(map.locationCellId)
  if (!leaf || leaf.child || geo.topLevel < lo) return createMapSkeleton({ ...game, map: undefined })
  if (geo.topLevel === hi && geo.lowestLevel === lo) return game

  let root = map.root
  let loc = map.locationCellId

  // 1. 多余的最高一级：只留主角所在的下级区域，它的身份取自它在上级里对应的格子
  if (geo.topLevel > hi) {
    let r = leaf.region
    while (r.level < hi) r = r.parentCell!.region
    const pc = r.parentCell!
    root = { ...cellAt(map.root, pc.path).child!, name: pc.name, terrain: pc.terrain, description: pc.description }
  }
  // 2. 多余的最低各级：主角站到上一级对应的格子
  if (geo.lowestLevel < lo) {
    root = truncate(root, lo)
    let c = leaf
    while (c.region.level < lo) c = c.region.parentCell!
    loc = c.id
  }
  // 3. 缺最低一级：补出占位的下级区域，主角站到新细分里的一个格子上
  if (lowestLevelOf(root) > lo) {
    root = ensureDepth(seed, root, lo)
    const g2 = hydrateMap({ root, locationCellId: loc, visited: map.visited ?? [] }, seed)
    let c = g2.cellById.get(loc)!
    while (c.child) c = pickCell(c.child, 'start')
    loc = c.id
  }
  // 4. 缺高一级：向外扩展
  for (let t = root.level + 1; t <= hi; t++) root = wrapWithNewTop(seed, root, t, lo)

  // 去过的记录：只留还存在的，再把现在所在的各级记进去
  const g2 = hydrateMap({ root, locationCellId: loc, visited: [] }, seed)
  const kept = map.visited.filter((id) => g2.regionById.has(id) || g2.cellById.has(id))
  return { ...game, map: markVisited({ root, locationCellId: loc, visited: kept }, g2, loc) }
}

// ---- 任务（AI 命名的批次） ----

export type TopNameMode = 'world' | 'parent'

export type MapTask =
  /** 给最高一级区域命名：world（开局，world.md）或 parent（向外扩展后，region-parent.md，原区域所在的格子保持不变） */
  | { kind: 'name'; regionId: string; level: number; mode: TopNameMode }
  /** 给一个格子的下级区域和再下一级的区域一起命名（region-subtree.md） */
  | { kind: 'subtree'; cellId: string; level: number }
  /** 只给一个格子的下级区域命名（region-children.md），用于只差一级的情况 */
  | { kind: 'children'; cellId: string; level: number }

/** 任务的标识，用来记录哪些任务失败过 */
export const taskKey = (t: MapTask): string => (t.kind === 'name' ? `name:${t.regionId}` : `${t.kind}:${t.cellId}`)

function topModeOf(top: GeoRegion): TopNameMode {
  // 最高一级下面已经有「有真名的原区域」所在的格子：用向外扩展的提示词，那个格子保持不变
  return top.cells.some((c) => c.child && !isPlaceholderName(c.name)) ? 'parent' : 'world'
}

/**
 * 对比当前可见的级别和应有的级别，返回需要做的事。没有地图时先建骨架；级别不对时先同步整理（见 syncMapLevels）。
 * 任务就是所有还是占位名的批次：最高一级区域（name）排第一，其余每个「下级区域还没命名」的格子一个（subtree / children）。
 * 其余批次都要等第一个（最高一级的格子名）做完才有意义，但彼此独立，可以并发。返回整理后的 game（调用方要写回）。
 */
export function mapTasks(game: GameState): { game: GameState; tasks: MapTask[] } {
  const g = syncMapLevels(game)
  const geo = hydrateMap(g.map!, g.seed)
  const tasks: MapTask[] = []
  if (!geo.root.named) tasks.push({ kind: 'name', regionId: geo.root.id, level: geo.root.level, mode: topModeOf(geo.root) })
  const walk = (region: GeoRegion) => {
    for (const cell of region.cells) {
      const c = cell.child
      if (!c) continue
      if (c.named) walk(c)
      else tasks.push({ kind: c.cells.some((x) => x.child) ? 'subtree' : 'children', cellId: cell.id, level: region.level - 1 })
    }
  }
  walk(geo.root)
  return { game: g, tasks }
}

// ---- 提示词请求 ----

export type MapAiShape =
  | { kind: 'world'; count: number }
  | { kind: 'cells'; count: number }
  | { kind: 'parent'; siblingCount: number }
  | { kind: 'subtree'; counts: number[] }

export interface MapRequest {
  /** 提示词文件名（在 modules/map/prompts/ 下） */
  promptFile: 'world.md' | 'region-children.md' | 'region-parent.md' | 'region-subtree.md'
  vars: Record<string, string>
  /** AI 输出的形状，前端用 mapSchemaFor 得到校验用的 schema */
  shape: MapAiShape
}

/** 按形状得到校验 AI 输出用的 schema（数组长度必须正好等于要求的数量） */
export function mapSchemaFor(shape: MapAiShape) {
  if (shape.kind === 'world') return worldSchemaFor(shape.count)
  if (shape.kind === 'cells') return cellsSchemaFor(shape.count)
  if (shape.kind === 'parent') return parentSchemaFor(shape.siblingCount)
  return subtreeSchemaFor(shape.counts)
}

const numbered = (terrains: string[]) => terrains.map((t, i) => `${i + 1}. ${t}`).join('\n')
const describe = (d: string) => d.trim() || '（尚无描述）'

function geoOf(game: GameState): GeoMap {
  if (!game.map) throw new Error('还没有地图')
  return hydrateMap(game.map, game.seed)
}

/** 某个任务调用 AI 所需的提示词变量和输出形状 */
export function planMapTask(game: GameState, task: MapTask): MapRequest {
  const geo = geoOf(game)

  if (task.kind === 'name') {
    const top = geo.root
    if (top.id !== task.regionId) throw new Error(`找不到区域：${task.regionId}`)
    if (topModeOf(top) === 'world') {
      return {
        promptFile: 'world.md',
        shape: { kind: 'world', count: top.cells.length },
        vars: {
          scale: scaleName(top.level),
          count: String(top.cells.length),
          childScale: scaleName(top.level - 1),
          realmSystem: realmSystemText(),
          inspiration: MAP_INSPIRATIONS[Math.floor(rand(`${top.id}|inspiration`) * MAP_INSPIRATIONS.length)]!,
          cellTerrains: numbered(top.cells.map((c) => c.terrain)),
          regionNaming: namingOf(top.level),
          naming: namingOf(top.level - 1),
        },
      }
    }
    const seat = top.cells.find((c) => c.child && !isPlaceholderName(c.name))!
    const others = top.cells.filter((c) => c !== seat)
    return {
      promptFile: 'region-parent.md',
      shape: { kind: 'parent', siblingCount: others.length },
      vars: {
        parentScale: scaleName(top.level),
        siblingCount: String(others.length),
        scale: scaleName(top.level - 1),
        region: seat.name,
        regionDescription: describe(seat.description),
        regionTerrain: seat.terrain,
        cellTerrains: numbered(others.map((c) => c.terrain)),
        parentNaming: namingOf(top.level),
        naming: namingOf(top.level - 1),
      },
    }
  }

  const cell = geo.cellById.get(task.cellId)
  const child = cell?.child
  if (!cell || !child) throw new Error(`找不到要细分的格子：${task.cellId}`)
  const L = child.level // 这个格子作为区域的级别，它的格子是第 L−1 级
  const base = {
    count: String(child.cells.length),
    childScale: scaleName(L - 1),
    ancestors: ancestorsText(cell.region),
    region: cell.name,
    scale: scaleName(L),
    regionDescription: describe(cell.description),
    regionTerrain: cell.terrain,
    naming: namingOf(L - 1),
  }
  if (task.kind === 'children') {
    return {
      promptFile: 'region-children.md',
      shape: { kind: 'cells', count: child.cells.length },
      vars: { ...base, cellTerrains: numbered(child.cells.map((c) => c.terrain)) },
    }
  }
  const counts = child.cells.map((c) => c.child?.cells.length ?? 0)
  return {
    promptFile: 'region-subtree.md',
    shape: { kind: 'subtree', counts },
    vars: {
      ...base,
      grandScale: scaleName(L - 2),
      grandNaming: namingOf(L - 2),
      structure: child.cells
        .map((c, i) => `${i + 1}. 地形灵感：${c.terrain}；下辖 ${counts[i]} 个：${(c.child?.cells ?? []).map((g) => g.terrain).join('、')}`)
        .join('\n'),
    },
  }
}

// ---- 应用 AI 结果 ----

const withOut = (c: MapCell, out: CellOut): MapCell => ({ ...c, name: out.name, terrain: out.terrain, description: out.description })

/**
 * 把一个任务的 AI 结果写进状态（结果的形状由 planMapTask 的 shape 决定）。
 * 不给结果（AI 失败）时什么都不变，区域保持 named: false（占位名），以后可以重试。个数不对会抛错。
 */
export function applyTask(game: GameState, task: MapTask, result?: WorldOut | ParentOut | CellsOut | SubtreeOut): GameState {
  if (!game.map) throw new Error('还没有地图')
  if (!result) return game
  const geo = geoOf(game)
  const { root } = game.map

  if (task.kind === 'name') {
    const top = geo.root
    if (top.id !== task.regionId) throw new Error(`找不到区域：${task.regionId}`)
    if (topModeOf(top) === 'parent') {
      if (!('parent' in result)) throw new Error('这个区域要用 parent 形状的结果')
      const seatIdx = root.cells.findIndex((c) => c.child && !isPlaceholderName(c.name))
      if (result.siblings.length !== root.cells.length - 1) throw new Error(`siblings 数量必须正好是 ${root.cells.length - 1} 个`)
      let n = 0
      const next: MapRegion = {
        ...root,
        ...result.parent,
        cells: root.cells.map((c, i) => (i === seatIdx ? c : withOut(c, result.siblings[n++]!))),
        named: true,
      }
      return { ...game, map: { ...game.map, root: next } }
    }
    if (!('region' in result)) throw new Error('这个区域要用 world 形状的结果')
    if (result.cells.length !== root.cells.length) throw new Error(`cells 数量必须正好是 ${root.cells.length} 个`)
    const next: MapRegion = { ...root, ...result.region, cells: root.cells.map((c, i) => withOut(c, result.cells[i]!)), named: true }
    return { ...game, map: { ...game.map, root: next } }
  }

  const cell = geo.cellById.get(task.cellId)
  if (!cell?.child) throw new Error(`找不到要细分的格子：${task.cellId}`)
  if (!('cells' in result)) throw new Error('这个任务要用 cells 形状的结果')
  const n = cell.child.cells.length
  if (result.cells.length !== n) throw new Error(`cells 数量必须正好是 ${n} 个`)

  const named = (region: MapRegion, outs: readonly CellOut[]): MapRegion => ({ ...region, named: true, cells: region.cells.map((c, i) => withOut(c, outs[i]!)) })
  const next = updateCellAt(root, cell.path, (c) => {
    const child = c.child!
    if (task.kind === 'children') return { ...c, child: named(child, result.cells) }
    const sub = result.cells as SubtreeOut['cells']
    sub.forEach((s, i) => {
      const want = child.cells[i]!.child?.cells.length ?? 0
      if (!('cells' in s) || s.cells.length !== want) throw new Error(`第 ${i + 1} 个下属区域里的 cells 数量必须正好是 ${want} 个`)
    })
    const mid = named(child, sub)
    return { ...c, child: { ...mid, cells: mid.cells.map((cc, i) => (cc.child ? { ...cc, child: named(cc.child, sub[i]!.cells) } : cc)) } }
  })
  return { ...game, map: { ...game.map, root: next } }
}
