// 地图模块：区域分 1–16 级（级别 = 大境界序号），主角境界为 o 时可见 R_o、R_o+1、R_o+2 三级，嵌套成一张图。
// 主角站在 R_o 的某个格子（第 o−1 级）里，游历就是在 R_o 的格子之间移动。
// 几何由代码按种子生成（几何的随机数全由「种子 + 级别 + 上级格子」派生，不动 game.rng），名字和描述由 AI 填，AI 失败时用占位名。
import { defineModule } from '../../module'
import { hashSeed, nextRandom } from '../../random'
import { clampYears, elapse, trainTechniques, type ActionResult, type GameEvent, type GameState } from '../../game'
import { REALM_NUMBERS, getRealm, meditate, realmPhase, realmSystemText } from '../realm'
import {
  MAP_CELL_COUNT,
  MAP_INSPIRATIONS,
  MAP_SCALES,
  MAX_MAP_LEVEL,
  PLACEHOLDER,
  TRAVEL_EVENTS,
  namingOf,
  terrainsForLevel,
} from './data'
import { generateGeometry } from './geometry'
import {
  cellsSchemaFor,
  mapStateSchema,
  parentSchemaFor,
  worldSchemaFor,
  type CellOut,
  type CellsOut,
  type MapCell,
  type MapRegion,
  type MapState,
  type ParentOut,
  type WorldOut,
} from './schemas'

export * from './data'
export * from './geometry'
export * from './schemas'

// ---- 层级 ----

/** 主角大境界序号 */
export function realmOrderOf(game: GameState): number {
  return getRealm(game.realm.realmId)?.order ?? 1
}

/** 大境界序号为 o 时应可见的区域级别：[o, …, min(o+2, 16)] */
export function requiredLevels(realmOrder: number): number[] {
  if (!Number.isInteger(realmOrder) || realmOrder < 1 || realmOrder > MAX_MAP_LEVEL) throw new Error(`大境界序号必须是 1 到 ${MAX_MAP_LEVEL} 的整数`)
  const top = Math.min(realmOrder + 2, MAX_MAP_LEVEL)
  const levels: number[] = []
  for (let l = realmOrder; l <= top; l++) levels.push(l)
  return levels
}

/** 区域级别 k 的名字，如「乡野」 */
export function scaleName(level: number): string {
  return MAP_SCALES[level]?.name ?? `第 ${level} 级`
}

// ---- 派生随机数（几何和占位全由它们决定，同一个种子结果相同） ----

function rand(key: string): number {
  return nextRandom(hashSeed(key))[0]
}

function randInt(key: string, min: number, max: number): number {
  return min + Math.floor(rand(key) * (max - min + 1))
}

/** 确定性洗牌 */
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

const regionKey = (seed: string, level: number, parentCellId: string | undefined) => `${seed}|map|L${level}|${parentCellId ?? 'top'}`

export const isPlaceholderName = (name: string) => name === PLACEHOLDER.region || name.startsWith(PLACEHOLDER.cellPrefix)

/** 构建一个区域（几何 + 占位名）。parentCellId 是它在上一级里对应的格子。 */
function buildRegion(seed: string, level: number, parentCellId?: string): MapRegion {
  const key = regionKey(seed, level, parentCellId)
  const count = randInt(`${key}|count`, MAP_CELL_COUNT[0], MAP_CELL_COUNT[1])
  const geometry = generateGeometry(key, count)
  const terrains = terrainsFor(key, level, count)
  const id = `r${level}-${hashSeed(key).toString(36)}`
  const cellId = (i: number) => `${id}.${i}`
  const cells: MapCell[] = geometry.map((g, i) => ({
    id: cellId(i),
    name: `${PLACEHOLDER.cellPrefix}${PLACEHOLDER.ordinals[i] ?? i + 1}`,
    terrain: terrains[i]!,
    description: PLACEHOLDER.description,
    center: g.center,
    polygon: g.polygon,
    neighbors: g.neighbors.map(cellId),
  }))
  const region: MapRegion = {
    id,
    level,
    name: PLACEHOLDER.region,
    terrain: terrainsFor(`${key}|self`, level + 1, 1)[0]!,
    description: PLACEHOLDER.description,
    cells,
    named: false,
  }
  if (parentCellId !== undefined) region.parentCellId = parentCellId
  return region
}

/** 区域里代表「下一级区域」或「原区域」的格子下标（由区域 id 派生，几何阶段和 AI 阶段一致） */
function seatIndexOf(region: MapRegion): number {
  return Math.min(region.cells.length - 1, Math.floor(rand(`${region.id}|seat`) * region.cells.length))
}

function startCellOf(region: MapRegion): MapCell {
  return region.cells[Math.min(region.cells.length - 1, Math.floor(rand(`${region.id}|start`) * region.cells.length))]!
}

function setIdentity<T extends { name: string; terrain: string; description: string }>(target: T, from: { name: string; terrain: string; description: string }): T {
  return { ...target, name: from.name, terrain: from.terrain, description: from.description }
}

/** 下级区域的名字、地形、描述 = 它在上级里对应的格子（上级格子没有真名而下级有真名时保留下级的） */
function syncIdentities(regions: MapRegion[]): MapRegion[] {
  const out = regions.map((r) => ({ ...r }))
  for (const child of out) {
    if (!child.parentCellId) continue
    const seat = out.flatMap((r) => r.cells).find((c) => c.id === child.parentCellId)
    if (!seat) continue
    if (!isPlaceholderName(seat.name) || isPlaceholderName(child.name)) Object.assign(child, setIdentity(child, seat))
  }
  return out
}

// ---- 开局骨架 ----

/**
 * 开局：按主角境界建好可见几级的几何和占位名，随机选一个格子作为起点。
 * 下级区域的名字取自它在上级里对应的格子；所有区域 named 都是 false，等 AI 命名（见 mapTasks）。
 */
export function createMapSkeleton(game: GameState): GameState {
  const levels = requiredLevels(realmOrderOf(game))
  const regions: MapRegion[] = []
  let region = buildRegion(game.seed, levels[levels.length - 1]!)
  regions.push(region)
  for (let i = levels.length - 2; i >= 0; i--) {
    const seat = region.cells[seatIndexOf(region)]!
    region = buildRegion(game.seed, levels[i]!, seat.id)
    regions.push(region)
  }
  regions.reverse()
  const synced = syncIdentities(regions)
  return { ...game, map: { regions: synced, locationCellId: startCellOf(synced[0]!).id } }
}

// ---- 任务 ----

export type NameMode = 'world' | 'children' | 'parent'

export type MapTask =
  /** 给一个还是占位名的区域命名；mode 决定用哪份提示词（world.md / region-children.md / region-parent.md） */
  | { kind: 'name'; regionId: string; level: number; mode: NameMode }
  /** 缺少高一级：向外扩展出第 level 级 */
  | { kind: 'parent'; level: number }
  /** 缺少低一级：把当前所在的格子细分成第 level 级 */
  | { kind: 'children'; level: number }

function seatOf(map: MapState, region: MapRegion): { cell: MapCell; child: MapRegion } | null {
  for (const child of map.regions) {
    if (!child.parentCellId) continue
    const cell = region.cells.find((c) => c.id === child.parentCellId)
    if (cell) return { cell, child }
  }
  return null
}

function nameModeOf(map: MapState, region: MapRegion): NameMode {
  if (region.level !== Math.max(...map.regions.map((r) => r.level))) return 'children'
  const seat = seatOf(map, region)
  // 最大一级区域下面已经有「有真名的原区域」：用向外扩展的提示词，原区域所在的格子保持不变
  return seat && !isPlaceholderName(seat.child.name) ? 'parent' : 'world'
}

/**
 * 同步整理可见的级别：删掉多余的区域（不需要 AI）。
 * - 低于主角大境界的区域（突破后）：删掉，主角站到上一级里对应的那个格子；
 * - 高于应有级别的区域（道境身死回档后）：删掉。
 */
export function syncMapLevels(game: GameState): GameState {
  const map = game.map
  if (!map) return createMapSkeleton(game)
  const levels = requiredLevels(realmOrderOf(game))
  const lo = levels[0]!
  const hi = levels[levels.length - 1]!
  let regions = [...map.regions].sort((a, b) => a.level - b.level)
  let loc = map.locationCellId
  while (regions.length > 0 && regions[0]!.level < lo) {
    const low = regions.shift()!
    if (low.parentCellId) loc = low.parentCellId
  }
  regions = regions.filter((r) => r.level <= hi)
  if (regions.length === 0) return createMapSkeleton({ ...game, map: undefined })
  if (regions.length === map.regions.length && loc === map.locationCellId) return game
  if (!regions[0]!.cells.some((c) => c.id === loc)) loc = startCellOf(regions[0]!).id
  return { ...game, map: { regions, locationCellId: loc } }
}

/**
 * 对比当前可见的级别和应有的级别，返回需要做的事。没有地图时先建骨架；多余的区域在这里同步删掉。
 * 任务顺序：先给占位名的区域命名（从大到小），再补缺的高一级（由小到大），最后补缺的低一级（由大到小）。
 * 返回整理后的 game（调用方要写回）和任务列表；任务彼此有依赖，调用方按顺序做，每做完一个重新调用本函数。
 */
export function mapTasks(game: GameState): { game: GameState; tasks: MapTask[] } {
  const g = syncMapLevels(game)
  const map = g.map!
  const regions = [...map.regions].sort((a, b) => a.level - b.level)
  const levels = requiredLevels(realmOrderOf(g))
  const tasks: MapTask[] = []

  for (const r of [...regions].reverse()) {
    if (!r.named) tasks.push({ kind: 'name', regionId: r.id, level: r.level, mode: nameModeOf(map, r) })
  }
  const lowest = regions[0]!.level
  const highest = regions[regions.length - 1]!.level
  for (const l of levels) if (l > highest) tasks.push({ kind: 'parent', level: l })
  for (const l of [...levels].reverse()) if (l < lowest) tasks.push({ kind: 'children', level: l })
  return { game: g, tasks }
}

// ---- 提示词请求 ----

export type MapAiShape =
  | { kind: 'world'; count: number }
  | { kind: 'cells'; count: number }
  | { kind: 'parent'; siblingCount: number }

export interface MapRequest {
  /** 提示词文件名（在 modules/map/prompts/ 下） */
  promptFile: 'world.md' | 'region-children.md' | 'region-parent.md'
  vars: Record<string, string>
  /** AI 输出的形状，前端用 mapSchemaFor 得到校验用的 schema */
  shape: MapAiShape
}

/** 按形状得到校验 AI 输出用的 schema（数组长度必须正好等于要求的数量） */
export function mapSchemaFor(shape: MapAiShape) {
  if (shape.kind === 'world') return worldSchemaFor(shape.count)
  if (shape.kind === 'cells') return cellsSchemaFor(shape.count)
  return parentSchemaFor(shape.siblingCount)
}

const numbered = (terrains: string[]) => terrains.map((t, i) => `${i + 1}. ${t}`).join('\n')
const describe = (d: string) => d.trim() || '（尚无描述）'

/** 比 level 更大的区域，从大到小写成一行，如「青州（州府）→ 落霞郡（郡县）」；没有写「无」 */
function ancestorsText(regions: MapRegion[], level: number): string {
  const above = regions.filter((r) => r.level > level).sort((a, b) => b.level - a.level)
  return above.length === 0 ? '无（它就是最大的区域）' : above.map((r) => `${r.name}（${scaleName(r.level)}）`).join(' → ')
}

/** 某个任务调用 AI 所需的提示词变量和输出形状 */
export function planMapTask(game: GameState, task: MapTask): MapRequest {
  const map = game.map
  if (!map) throw new Error('还没有地图')
  const regions = [...map.regions].sort((a, b) => a.level - b.level)

  if (task.kind === 'name') {
    const region = regions.find((r) => r.id === task.regionId)
    if (!region) throw new Error(`找不到区域：${task.regionId}`)
    const mode = nameModeOf(map, region)
    if (mode === 'world') {
      return {
        promptFile: 'world.md',
        shape: { kind: 'world', count: region.cells.length },
        vars: {
          scale: scaleName(region.level),
          count: String(region.cells.length),
          childScale: scaleName(region.level - 1),
          regionNaming: namingOf(region.level),
          naming: namingOf(region.level - 1),
          realmSystem: realmSystemText(),
          inspiration: MAP_INSPIRATIONS[Math.floor(rand(`${region.id}|inspiration`) * MAP_INSPIRATIONS.length)]!,
          cellTerrains: numbered(region.cells.map((c) => c.terrain)),
        },
      }
    }
    if (mode === 'parent') {
      const seat = seatOf(map, region)!
      const others = region.cells.filter((c) => c.id !== seat.cell.id)
      return {
        promptFile: 'region-parent.md',
        shape: { kind: 'parent', siblingCount: others.length },
        vars: {
          parentScale: scaleName(region.level),
          parentNaming: namingOf(region.level),
          naming: namingOf(seat.child.level),
          siblingCount: String(others.length),
          scale: scaleName(seat.child.level),
          region: seat.child.name,
          regionDescription: describe(seat.child.description),
          regionTerrain: seat.child.terrain,
          cellTerrains: numbered(others.map((c) => c.terrain)),
        },
      }
    }
    return {
      promptFile: 'region-children.md',
      shape: { kind: 'cells', count: region.cells.length },
      vars: {
        count: String(region.cells.length),
        childScale: scaleName(region.level - 1),
        naming: namingOf(region.level - 1),
        ancestors: ancestorsText(regions, region.level),
        region: region.name,
        scale: scaleName(region.level),
        regionDescription: describe(region.description),
        regionTerrain: region.terrain,
        cellTerrains: numbered(region.cells.map((c) => c.terrain)),
      },
    }
  }

  if (task.kind === 'parent') {
    const top = regions[regions.length - 1]!
    const draft = buildRegion(game.seed, task.level)
    const seatIdx = seatIndexOf(draft)
    const others = draft.cells.filter((_, i) => i !== seatIdx)
    return {
      promptFile: 'region-parent.md',
      shape: { kind: 'parent', siblingCount: others.length },
      vars: {
        parentScale: scaleName(task.level),
        parentNaming: namingOf(task.level),
        naming: namingOf(top.level),
        siblingCount: String(others.length),
        scale: scaleName(top.level),
        region: top.name,
        regionDescription: describe(top.description),
        regionTerrain: top.terrain,
        cellTerrains: numbered(others.map((c) => c.terrain)),
      },
    }
  }

  // children：把当前所在的格子细分成第 task.level 级
  const here = findCell(map, map.locationCellId)
  if (!here) throw new Error('找不到当前所在的格子')
  const draft = buildRegion(game.seed, task.level, here.cell.id)
  return {
    promptFile: 'region-children.md',
    shape: { kind: 'cells', count: draft.cells.length },
    vars: {
      count: String(draft.cells.length),
      childScale: scaleName(task.level - 1),
      naming: namingOf(task.level - 1),
      ancestors: ancestorsText(regions, task.level),
      region: here.cell.name,
      scale: scaleName(task.level),
      regionDescription: describe(here.cell.description),
      regionTerrain: here.cell.terrain,
      cellTerrains: numbered(draft.cells.map((c) => c.terrain)),
    },
  }
}

// ---- 应用 AI 结果 ----

function withCellOut(cell: MapCell, out: CellOut): MapCell {
  return { ...cell, name: out.name, terrain: out.terrain, description: out.description }
}

function requireMap(game: GameState): MapState {
  if (!game.map) throw new Error('还没有地图')
  return game.map
}

function sortedRegions(map: MapState): MapRegion[] {
  return [...map.regions].sort((a, b) => a.level - b.level)
}

/**
 * 向外扩展：缺少的高一级 R_level（必须正好比现有最大一级高 1）。
 * 原来最大的区域成为新区域里的一个格子（几何上正好有一个格子代表它），其余格子是 siblings。
 * 不给 aiResult（AI 失败）时用占位名，named 保持 false，以后可以重试。
 */
export function applyParent(game: GameState, level: number, aiResult?: ParentOut): GameState {
  const map = requireMap(game)
  const regions = sortedRegions(map)
  const old = regions[regions.length - 1]!
  if (level !== old.level + 1 || level > MAX_MAP_LEVEL) throw new Error(`现有最大一级是第 ${old.level} 级，不能扩展出第 ${level} 级`)
  const fresh = buildRegion(game.seed, level)
  const seatIdx = seatIndexOf(fresh)
  if (aiResult && aiResult.siblings.length !== fresh.cells.length - 1) throw new Error(`siblings 数量必须正好是 ${fresh.cells.length - 1} 个`)

  let siblingNo = 0
  const cells = fresh.cells.map((c, i) => {
    if (i === seatIdx) return setIdentity(c, old)
    const out = aiResult?.siblings[siblingNo++]
    return out ? withCellOut(c, out) : c
  })
  let region: MapRegion = { ...fresh, cells }
  if (aiResult) region = { ...region, ...aiResult.parent, named: true }
  const lowered = regions.map((r) => (r.id === old.id ? { ...r, parentCellId: cells[seatIdx]!.id } : r))
  return { ...game, map: { ...map, regions: syncIdentities([...lowered, region]) } }
}

/**
 * 向内细分：缺少的低一级 R_level（必须正好比现有最小一级低 1）。
 * 把主角当前所在的格子细分成 R_level，主角站到新区域里随机一个格子上。
 * 不给 aiResult（AI 失败）时用占位名，named 保持 false。
 */
export function applyChildren(game: GameState, level: number, aiResult?: CellsOut): GameState {
  const map = requireMap(game)
  const regions = sortedRegions(map)
  const lowest = regions[0]!
  if (level !== lowest.level - 1 || level < 1) throw new Error(`现有最小一级是第 ${lowest.level} 级，不能细分出第 ${level} 级`)
  const here = findCell(map, map.locationCellId)
  if (!here) throw new Error('找不到当前所在的格子')
  const fresh = buildRegion(game.seed, level, here.cell.id)
  if (aiResult && aiResult.cells.length !== fresh.cells.length) throw new Error(`cells 数量必须正好是 ${fresh.cells.length} 个`)
  let region: MapRegion = { ...setIdentity(fresh, here.cell), cells: fresh.cells.map((c, i) => (aiResult ? withCellOut(c, aiResult.cells[i]!) : c)) }
  if (aiResult) region = { ...region, named: true }
  return { ...game, map: { regions: syncIdentities([region, ...regions]), locationCellId: startCellOf(region).id } }
}

/**
 * 给一个占位名的区域命名，aiResult 的形状由任务的 mode 决定：
 * - world：`{ region, cells }`，区域本身和全部格子；
 * - children：`{ cells }`，全部格子（下级区域所在的那一格如果已有真名则保持不变）；
 * - parent：`{ parent, siblings }`，区域本身和除「原区域」那一格以外的格子。
 * 不给 aiResult 时什么都不变（保持 named: false）。
 */
export function applyNames(game: GameState, regionId: string, aiResult?: WorldOut | CellsOut | ParentOut): GameState {
  const map = requireMap(game)
  const region = map.regions.find((r) => r.id === regionId)
  if (!region) throw new Error(`找不到区域：${regionId}`)
  if (!aiResult) return game
  const mode = nameModeOf(map, region)
  const seat = seatOf(map, region)
  const keepSeat = seat !== null && !isPlaceholderName(seat.child.name)

  let next: MapRegion
  if (mode === 'parent') {
    if (!('parent' in aiResult)) throw new Error('这个区域要用 parent 形状的结果')
    const targets = region.cells.filter((c) => c.id !== seat!.cell.id)
    if (aiResult.siblings.length !== targets.length) throw new Error(`siblings 数量必须正好是 ${targets.length} 个`)
    let n = 0
    next = {
      ...region,
      ...aiResult.parent,
      cells: region.cells.map((c) => (c.id === seat!.cell.id ? c : withCellOut(c, aiResult.siblings[n++]!))),
      named: true,
    }
  } else {
    const cells = 'cells' in aiResult ? aiResult.cells : undefined
    if (!cells) throw new Error('这个区域要用 cells 形状的结果')
    if (cells.length !== region.cells.length) throw new Error(`cells 数量必须正好是 ${region.cells.length} 个`)
    const identity = mode === 'world' && 'region' in aiResult ? aiResult.region : undefined
    if (mode === 'world' && !identity) throw new Error('这个区域要用 world 形状的结果')
    next = {
      ...region,
      ...(identity ?? {}),
      cells: region.cells.map((c, i) => (keepSeat && c.id === seat!.cell.id ? c : withCellOut(c, cells[i]!))),
      named: true,
    }
  }
  const regions = syncIdentities(map.regions.map((r) => (r.id === region.id ? next : r)))
  return { ...game, map: { ...map, regions } }
}

// ---- 位置与移动 ----

function findCell(map: MapState, cellId: string): { cell: MapCell; region: MapRegion } | null {
  for (const region of map.regions) {
    const cell = region.cells.find((c) => c.id === cellId)
    if (cell) return { cell, region }
  }
  return null
}

/** 当前所在的格子和它所属的区域（R_o）；没有地图返回 null */
export function currentLocation(game: GameState): { cell: MapCell; region: MapRegion } | null {
  return game.map ? findCell(game.map, game.map.locationCellId) : null
}

/** 主角在各级区域里所处的格子，从 R_o 到最大一级：[{ region, cell }]，cell 是主角（或原区域）在该区域里所处的格子 */
export function locationChain(game: GameState): { region: MapRegion; cell: MapCell }[] {
  const map = game.map
  if (!map) return []
  const out: { region: MapRegion; cell: MapCell }[] = []
  let cellId: string | undefined = map.locationCellId
  for (const region of sortedRegions(map)) {
    const cell = region.cells.find((c) => c.id === cellId)
    if (!cell) break
    out.push({ region, cell })
    cellId = region.parentCellId
  }
  return out
}

/** 位置文字，如「青石乡 · 落霞镇」；没有地图返回 null */
export function locationLabel(game: GameState): string | null {
  const here = currentLocation(game)
  return here ? `${here.region.name} · ${here.cell.name}` : null
}

/** 战斗用的地形文字，如「落霞镇（集镇）」；没有地图返回 undefined */
export function terrainTextOf(cell: Pick<MapCell, 'name' | 'terrain'>): string {
  return `${cell.name}（${cell.terrain}）`
}

/** 当前所在地的地形文字（外出历练用）；没有地图返回 undefined */
export function locationTerrainText(game: GameState): string | undefined {
  const here = currentLocation(game)
  return here ? terrainTextOf(here.cell) : undefined
}

/** 每走一格花的年数：按主角大境界序号查 TRAVEL_EVENTS.yearsPerHop */
export function travelYearsPerHop(game: GameState): number {
  const order = realmOrderOf(game)
  const row = TRAVEL_EVENTS.yearsPerHop.find((r) => order <= r.maxOrder) ?? TRAVEL_EVENTS.yearsPerHop[TRAVEL_EVENTS.yearsPerHop.length - 1]!
  return row.years
}

/** 按 Delaunay 邻接做 BFS，从一个格子到另一个格子的最少跳数；不连通时按 1 跳算 */
export function hopsBetween(region: MapRegion, fromId: string, toId: string): number {
  if (fromId === toId) return 0
  const byId = new Map(region.cells.map((c) => [c.id, c]))
  const seen = new Set([fromId])
  let frontier = [fromId]
  for (let hops = 1; frontier.length > 0; hops++) {
    const next: string[] = []
    for (const id of frontier) {
      for (const n of byId.get(id)?.neighbors ?? []) {
        if (seen.has(n) || !byId.has(n)) continue
        if (n === toId) return hops
        seen.add(n)
        next.push(n)
      }
    }
    frontier = next
  }
  return 1
}

export interface TravelEstimateInfo {
  hops: number
  /** 路程年数 = 跳数 × 每格年数（未按寿元截断） */
  years: number
  /** 保底经验（按打坐一半的效率，最多到临破线）；没有则为 0 */
  exp: number
}

/** 前往某个格子的预计路程年数和保底经验（界面信息卡显示用） */
export function travelEstimate(game: GameState, cellId: string): TravelEstimateInfo {
  const here = currentLocation(game)
  if (!here) throw new Error('还没有地图')
  const hops = hopsBetween(here.region, game.map!.locationCellId, cellId)
  const years = hops * travelYearsPerHop(game)
  const exp = meditate(game.realm, clampYears(game, years) * TRAVEL_EVENTS.meditationRatio).gained
  return { hops, years, exp }
}

const fmtNum = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 0 })

/**
 * 移动到 R_o 里的另一个格子；其他级别的格子、当前所在的格子都不能去。
 * 路程要花时间（跳数 × 每格年数，走公共时间推进，路上照样检查寿元耗尽和道境步时），
 * 并按打坐一半的效率得到保底经验（最多到临破线，不触发打坐实物）。坐化后调用方不应再掷途中事件。
 */
export function travelTo(game: GameState, cellId: string): ActionResult {
  if (game.status === 'dead') throw new Error('主角已坐化，无法游历')
  const here = currentLocation(game)
  if (!here) throw new Error('还没有地图')
  if (cellId === game.map!.locationCellId) throw new Error('你已经在这里了')
  const target = here.region.cells.find((c) => c.id === cellId)
  if (!target) throw new Error('只能前往当前区域里的其他地点')

  const info = travelEstimate(game, cellId)
  const events: GameEvent[] = [{ kind: 'narration', text: `你动身前往${target.name}，路途约 ${fmtNum(info.years)} 年` }]
  const years = clampYears(game, info.years)
  const speed = REALM_NUMBERS[game.realm.realmId]?.meditationPerYear ?? 0
  const m = meditate(game.realm, years * TRAVEL_EVENTS.meditationRatio)
  const realmBefore = game.realm.realmId
  const moved: GameState = { ...game, realm: m.state, map: { ...game.map!, locationCellId: cellId } }
  // 挂载的功法按路程年数逐年修炼（不影响上面算出的保底经验）；事件放在游历所得之后
  const trained = trainTechniques(moved, years)
  const next = elapse(trained.game, years, events)
  // 走到一半坐化或道境身死回档了就不再记游历所得
  if (next.status === 'alive' && next.realm.realmId === realmBefore && speed > 0 && years > 0) {
    if (m.gained > 0) {
      events.push({ kind: 'system', text: `一路游历，修为 +${fmtNum(m.gained)}${realmPhase(m.state) === 'verge' ? '，已至临破' : ''}` })
    } else {
      events.push({ kind: 'system', text: '游历见闻虽多，修为已至临破，未能再进' })
    }
  }
  events.push(...trained.events)
  return { game: next, events }
}

/** 旧存档的地图校验：结构对且当前位置存在才保留 */
export function validMap(map: unknown): MapState | undefined {
  const r = mapStateSchema.safeParse(map)
  if (!r.success) return undefined
  return findCell(r.data, r.data.locationCellId) ? r.data : undefined
}

export const mapModule = defineModule<MapState>({
  id: 'map',
  name: '地图',
  description: '地图随境界由小向大扩展，一次显示三级，嵌套成一张图；在最小一级的格子间游历，途中随机发生事件',
  deps: ['realm'],
  schema: mapStateSchema,
  prompts: {
    world: 'world.md',
    regionChildren: 'region-children.md',
    regionParent: 'region-parent.md',
  },
})
