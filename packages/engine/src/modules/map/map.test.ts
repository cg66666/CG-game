import { describe, expect, it } from 'vitest'
import { nextRandom } from '../../random'
import { fallbackItemData, grantItem, newGame, playerAttributes, upgradeSavedGame, type GameState } from '../../game'
import { INCIDENTS, INCIDENT_RESULTS, finishItemIncident, incidentChance, incidentItemVars, rollIncident, type IncidentResult } from '../events'
import { extractVars, parsePrompt } from '../../prompts'
import { ModuleRegistry } from '../../registry'
import { modules } from '..'
import { COMBAT, planBattle } from '../combat'
import locationsDetailMd from './prompts/locations-detail.md?raw'
import regionsDetailMd from './prompts/regions-detail.md?raw'
import regionChildrenMd from './prompts/region-children.md?raw'
import regionParentMd from './prompts/region-parent.md?raw'
import regionSubtreeMd from './prompts/region-subtree.md?raw'
import worldMd from './prompts/world.md?raw'
import { LUCK, attributeSourceText, playerPower, type RealmState } from '../realm'
import {
  MAP_CELL_COUNT,
  MAP_GEN,
  MAP_INSPIRATIONS,
  MAP_SCALES,
  MAP_SIZE,
  MAP_TERRAINS,
  TRAVEL_EVENTS,
  applyDetails,
  applyTask,
  cellKnowledge,
  detailKey,
  detailNotices,
  detailTasks,
  recordDetailFailure,
  scheduleDetailRetries,
  MAP_DETAIL_RETRY,
  detailsSchemaFor,
  planDetailTask,
  visitedSet,
  isCellVisited,
  cellPathText,
  cellsSchemaFor,
  createMapSkeleton,
  currentLocation,
  distanceBetween,
  clipConvex,
  generateGeometry,
  polygonArea,
  pointInConvex,
  geoMapOf,
  hasUnnamedRegion,
  hydrateMap,
  isPlaceholderName,
  locationChain,
  locationLabel,
  locationTerrainText,
  mapModule,
  mapSchemaFor,
  mapTasks,
  parentSchemaFor,
  planMapTask,
  requiredLevels,
  subtreeSchemaFor,
  syncMapLevels,
  taskKey,
  travelEstimate,
  travelTo,
  travelYearsPerHop,
  worldSchemaFor,
  WANDER,
  type DetailFailures,
  type GeoCell,
  type GeoMap,
  type MapAiShape,
  type MapTask,
} from '.'
import { wander, wanderEstimate } from './wander'
import { estimateBattle, rewardLevelOf, riskLevelOf, rollTravelEvent } from './events'

const realmAt = (realmId: string, stage = 0): RealmState => ({ realmId, stage, cultivation: 0 })
const DAO: RealmState = { realmId: 'dao', stage: 0, cultivation: 0, daoSteps: 9 }
const withRealm = (g: GameState, realm: RealmState): GameState => ({ ...g, realm })
const startAt = (realm: RealmState, seed = 'map-seed'): GameState => createMapSkeleton(withRealm(newGame(seed), realm))
const geoOf = (g: GameState): GeoMap => geoMapOf(g)!

/** 按任务的形状造一份假的 AI 结果；描述长度接近真实，用来估存档体积 */
function fakeAi(shape: MapAiShape, tag: string) {
  const cell = (i: number, grand = false) => ({
    name: `${tag}${i}`,
    terrain: '山林',
    description: grand ? `${tag}${i}一处寻常去处` : `${tag}${i}一带，人烟稀疏，风物寻常，百姓以耕作为生。`,
  })
  const many = (n: number, grand = false) => Array.from({ length: n }, (_, i) => cell(i, grand))
  if (shape.kind === 'world') return { region: { name: `${tag}域`, terrain: '群山', description: `${tag}域的描述` }, cells: many(shape.count) }
  if (shape.kind === 'cells') return { cells: many(shape.count) }
  if (shape.kind === 'parent') return { parent: { name: `${tag}域`, terrain: '群山', description: `${tag}域的描述` }, siblings: many(shape.siblingCount) }
  return { cells: shape.counts.map((n, i) => ({ ...cell(i), cells: many(n, true).map((c) => ({ ...c, name: `${tag}${i}-${c.name}` })) })) }
}

/** 把一个任务用假 AI 做完 */
function runTask(g: GameState, task: MapTask, tag: string): GameState {
  return applyTask(g, task, fakeAi(planMapTask(g, task).shape, tag) as never)
}

/** 反复 mapTasks 并做完第一个任务，直到没有任务 */
function settle(g0: GameState, tag = 'N'): GameState {
  let g = g0
  for (let i = 0; i < 600; i++) {
    const r = mapTasks(g)
    g = r.game
    const t = r.tasks[0]
    if (!t) return g
    g = runTask(g, t, `${tag}${i}`)
  }
  throw new Error('任务没有收敛')
}

/** 离当前位置最近的另一个地点（路程最短） */
function nearestLeaf(g: GameState): GeoCell {
  const here = currentLocation(g)!.cell
  return geoOf(g)
    .leaves.filter((c) => c.id !== here.id)
    .sort((a, b) => distanceBetween(here, a) - distanceBetween(here, b))[0]!
}

/** 离当前位置最远的地点 */
function farthestLeaf(g: GameState): GeoCell {
  const here = currentLocation(g)!.cell
  return [...geoOf(g).leaves].sort((a, b) => distanceBetween(here, b) - distanceBetween(here, a))[0]!
}

const levelsOf = (g: GameState) => [geoOf(g).lowestLevel, geoOf(g).topLevel]
const bytesOf = (v: unknown) => unescape(encodeURIComponent(JSON.stringify(v))).length

describe('几何', () => {
  const cases = [3, 6, 7, 8].flatMap((n) => ['a', 'b', 'seed-3', '地图'].map((s) => [s, n] as const))

  it('同一个种子结果相同，不同种子不同', () => {
    expect(generateGeometry('k', 7)).toEqual(generateGeometry('k', 7))
    expect(generateGeometry('k', 7)).not.toEqual(generateGeometry('k2', 7))
  })

  it.each(cases)('种子 %s、%i 个格子：个数对、多边形都在边界内、种子点在自己的格子里', (seed, n) => {
    const g = generateGeometry(seed, n)
    expect(g).toHaveLength(n)
    for (const cell of g) {
      expect(cell.polygon.length).toBeGreaterThanOrEqual(3)
      for (const [x, y] of [...cell.polygon, cell.center]) {
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(MAP_SIZE)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y).toBeLessThanOrEqual(MAP_SIZE)
      }
    }
  })

  it.each(cases)('种子 %s、%i 个格子：相邻关系对称，不含自己，格子之间不会重叠到同一点', (seed, n) => {
    const g = generateGeometry(seed, n)
    g.forEach((cell, i) => {
      expect(cell.neighbors.length).toBeGreaterThan(0)
      expect(cell.neighbors).not.toContain(i)
      for (const j of cell.neighbors) expect(g[j]!.neighbors).toContain(i)
    })
    const centers = new Set(g.map((c) => c.center.join(',')))
    expect(centers.size).toBe(n)
  })

  it('格子数少于 3 报错', () => {
    expect(() => generateGeometry('x', 1)).toThrow()
  })
})

describe('数据表', () => {
  it('地形灵感词 30 个以上，风貌灵感 10 个以上，尺度表 0–16 共 17 项', () => {
    expect(MAP_TERRAINS.length).toBeGreaterThanOrEqual(30)
    expect(MAP_INSPIRATIONS.length).toBeGreaterThanOrEqual(10)
    expect(MAP_SCALES).toHaveLength(17)
    expect(MAP_SCALES[0]!.name).toBe('地点')
    expect(MAP_SCALES[1]!.name).toBe('乡野')
    expect(MAP_SCALES[16]!.name).toBe('混沌')
    expect(MAP_CELL_COUNT).toEqual([6, 8])
  })
})

describe('requiredLevels', () => {
  it('o 为 1、14、15、16 时的边界', () => {
    expect(requiredLevels(1)).toEqual([1, 2, 3])
    expect(requiredLevels(14)).toEqual([14, 15, 16])
    expect(requiredLevels(15)).toEqual([15, 16])
    expect(requiredLevels(16)).toEqual([16])
  })
  it('超出 1–16 报错', () => {
    expect(() => requiredLevels(0)).toThrow()
    expect(() => requiredLevels(17)).toThrow()
  })
})


describe('createMapSkeleton：整棵树', () => {
  const g = startAt(realmAt('lianti'))
  const geo = geoOf(g)

  it('炼体：最高一级州府（3）的每个格子都细分到乡野（1），再往下是地点；每个区域 6–8 个格子，深度整齐', () => {
    expect(geo.topLevel).toBe(3)
    expect(geo.lowestLevel).toBe(1)
    expect(geo.regions.filter((r) => r.level === 3)).toHaveLength(1)
    const top = geo.root
    expect(top.cells.length).toBeGreaterThanOrEqual(6)
    expect(top.cells.length).toBeLessThanOrEqual(8)
    expect(geo.regions.filter((r) => r.level === 2)).toHaveLength(top.cells.length)
    expect(geo.regions.filter((r) => r.level === 1)).toHaveLength(
      geo.regions.filter((r) => r.level === 2).reduce((n, r) => n + r.cells.length, 0),
    )
    for (const r of geo.regions) {
      expect(r.cells.length).toBeGreaterThanOrEqual(MAP_CELL_COUNT[0])
      expect(r.cells.length).toBeLessThanOrEqual(MAP_CELL_COUNT[1])
      expect(r.named).toBe(false)
      for (const c of r.cells) expect(!!c.child).toBe(r.level > 1)
      if (r.parentCell) expect(r.level).toBe(r.parentCell.region.level - 1)
    }
    // 最高一级的每个格子都有子树；最低一级的格子数 = 所有最低一级区域的格子数之和，每个都是可以前往的地点
    expect(top.cells.every((c) => c.child && c.child.cells.every((d) => d.child))).toBe(true)
    expect(geo.leaves).toHaveLength(geo.leafRegions.reduce((n, r) => n + r.cells.length, 0))
    expect(geo.leaves.length).toBeGreaterThanOrEqual(6 * 6 * 6)
    expect(geo.leaves.length).toBeLessThanOrEqual(8 * 8 * 8)
    expect(geo.leaves.every((c) => c.region.level === 1 && !c.child)).toBe(true)
  })

  it('下级区域的名字、地形、描述就是它在上级里对应的格子', () => {
    for (const r of geo.regions) {
      if (!r.parentCell) continue
      expect(r.name).toBe(r.parentCell.name)
      expect(r.terrain).toBe(r.parentCell.terrain)
    }
    expect(isPlaceholderName(geo.root.name)).toBe(true)
    expect(geo.leaves[0]!.name.startsWith('无名之地·')).toBe(true)
  })

  it('起点是最低一级的格子；同种子同结果，不同种子不同；不动随机数状态；可序列化', () => {
    expect(geo.leaves.map((c) => c.id)).toContain(g.map!.locationCellId)
    expect(startAt(realmAt('lianti'), 'map-seed').map).toEqual(g.map)
    expect(JSON.stringify(startAt(realmAt('lianti'), 'other').map) === JSON.stringify(g.map)).toBe(false)
    expect(g.rng).toBe(newGame('map-seed').rng)
    expect(JSON.parse(JSON.stringify(g)).map).toEqual(g.map)
  })

  it('其他境界：天人境（4）建 4、5、6 级；道主（15）只有两级；创世（16）只有一级，格子就是地点', () => {
    expect(levelsOf(startAt(realmAt('tianren')))).toEqual([4, 6])
    expect(levelsOf(startAt(realmAt('daozhu')))).toEqual([15, 16])
    const one = geoOf(startAt(realmAt('chuangshi')))
    expect([one.lowestLevel, one.topLevel]).toEqual([16, 16])
    expect(one.leaves).toHaveLength(one.root.cells.length)
  })

  it('位置：currentLocation、locationChain、完整路径', () => {
    const s = settle(g, 'X')
    const here = currentLocation(s)!
    expect(here.region.level).toBe(1)
    const chain = locationChain(s)
    expect(chain.map((c) => c.region.level)).toEqual([1, 2, 3])
    expect(chain[0]!.cell.id).toBe(here.cell.id)
    const names = [chain[2]!.region.name, chain[2]!.cell.name, chain[1]!.cell.name, chain[0]!.cell.name]
    expect(locationLabel(s)).toBe(names.join(' · '))
    expect(cellPathText(here.cell)).toBe(locationLabel(s))
    expect(locationLabel(s)!.split(' · ')).toHaveLength(4)
    expect(locationTerrainText(s)).toBe(`${here.cell.name}（${here.cell.terrain}）`)
    expect(currentLocation(newGame('z'))).toBeNull()
    expect(locationTerrainText(newGame('z'))).toBeUndefined()
  })
})

/** 检查整棵树「铺满、不重叠」：每个区域的子格子正好拼满它自己的形状 */
function expectTiling(geo: GeoMap) {
  let rng = 12345
  const rand01 = () => {
    const [v, next] = nextRandom(rng)
    rng = next
    return v
  }
  for (const r of geo.regions) {
    const area = polygonArea(r.polygon)
    // 面积之和 = 父格子面积（误差 < 0.5%）
    const sum = r.cells.reduce((s, c) => s + polygonArea(c.polygon), 0)
    expect(Math.abs(sum - area) / area).toBeLessThan(0.005)
    for (const c of r.cells) {
      // 所有顶点都在父格子内部或边上（1e-6 容差），中心在自己的多边形里
      for (const v of c.polygon) expect(pointInConvex(r.polygon, v, -1e-6)).toBe(true)
      expect(pointInConvex(c.polygon, c.center, 1e-6)).toBe(true)
    }
    // 兄弟格子两两求交：面积约等于 0
    for (let i = 0; i < r.cells.length; i++) {
      for (let j = i + 1; j < r.cells.length; j++) {
        const inter = clipConvex(r.cells[i]!.polygon, r.cells[j]!.polygon)
        expect(inter.length === 0 ? 0 : polygonArea(inter) / area).toBeLessThan(1e-6)
      }
    }
    // 在父格子里撒点：每个点正好落在一个子格子里（边界上的点容差内算在内）
    const bb = r.bounds
    let thrown = 0
    for (let t = 0; t < 4000 && thrown < 200; t++) {
      const p: [number, number] = [bb.x + rand01() * bb.w, bb.y + rand01() * bb.h]
      if (!pointInConvex(r.polygon, p, 1e-6)) continue
      thrown++
      expect(r.cells.filter((c) => pointInConvex(c.polygon, p, 1e-7)).length).toBe(1)
      expect(r.cells.filter((c) => pointInConvex(c.polygon, p, -1e-7)).length).toBeGreaterThanOrEqual(1)
    }
    expect(thrown).toBeGreaterThan(50)
    // 相邻关系对称
    for (const c of r.cells) {
      expect(c.neighbors.length).toBeGreaterThan(0)
      for (const nid of c.neighbors) expect(geo.cellById.get(nid)!.neighbors).toContain(c.id)
    }
  }
  // 最高一级正好是整个 [0, 1000]²
  expect(polygonArea(geo.root.polygon)).toBeCloseTo(MAP_SIZE * MAP_SIZE, 6)
  expect(geo.root.cells.reduce((s, c) => s + polygonArea(c.polygon), 0)).toBeCloseTo(MAP_SIZE * MAP_SIZE, 0)
}

describe('铺满、不重叠：全局坐标里自上而下在父格子里细分', () => {
  const g = startAt(realmAt('lianti'))
  const geo = geoOf(g)

  it('每个区域的子格子正好拼满父格子：面积之和相等、顶点都在父格子里、兄弟两两不重叠、撒点各落在唯一一个格子里、中心在自己里面、邻接对称', () => {
    expectTiling(geo)
    expect(geo.regions).toHaveLength(1 + geo.root.cells.length + geo.regions.filter((r) => r.level === 2).reduce((n, r) => n + r.cells.length, 0))
  })

  it('不同形状、不同境界（两级、一级、四级以上）的树同样铺满', () => {
    expectTiling(geoOf(startAt(realmAt('daozhu'), 's2')))
    expectTiling(geoOf(startAt(realmAt('chuangshi'), 's3')))
    expectTiling(geoOf(startAt(realmAt('tianren'), 's4')))
    for (const seed of ['a', 'b', 'c', '地图', 'x-1']) expectTiling(geoOf(startAt(realmAt('lianti'), seed)))
  })

  it('同一个种子算两次（含从存档 JSON 重新还原）结果完全相同', () => {
    const again = hydrateMap(JSON.parse(JSON.stringify(g.map)), g.seed)
    expect(again === geo).toBe(false)
    expect(again.regions.map((r) => [r.id, r.polygon])).toEqual(geo.regions.map((r) => [r.id, r.polygon]))
    expect(again.leaves.map((c) => [c.id, c.polygon, c.center, c.neighbors])).toEqual(geo.leaves.map((c) => [c.id, c.polygon, c.center, c.neighbors]))
    expect(JSON.stringify(startAt(realmAt('lianti'), 'other').map) === JSON.stringify(g.map)).toBe(false)
  })

  it('子格子的形状是父格子里的多边形，不是正方形：下级区域的形状 = 上级对应格子的多边形', () => {
    for (const r of geo.regions) {
      if (!r.parentCell) continue
      expect(r.polygon).toEqual(r.parentCell.polygon)
    }
    const nonSquare = geo.root.cells.filter((c) => c.polygon.length !== 4 || polygonArea(c.polygon) < MAP_SIZE * MAP_SIZE)
    expect(nonSquare).toHaveLength(geo.root.cells.length)
  })

  it('平均格间距为正数，各级平均边长逐级变小', () => {
    expect(geo.spacing).toBeGreaterThan(0)
    expect(geo.cellSizeByRank).toHaveLength(3)
    expect(geo.cellSizeByRank[0]!).toBeLessThan(geo.cellSizeByRank[1]!)
    expect(geo.cellSizeByRank[1]!).toBeLessThan(geo.cellSizeByRank[2]!)
  })

  it('突破（炼体 → 星辰）：原来最高一级的子树节点 id、名字、数量都不变，新几何同样铺满', () => {
    const g0 = settle(startAt(realmAt('lianti')), 'B')
    const before = geoOf(g0)
    const r = mapTasks(withRealm(g0, realmAt('xingchen'))).game
    const after = geoOf(r)
    expectTiling(after)
    // 原最高一级仍然在，形状变成新最高一级里那个格子的多边形，正好占满那个格子
    const oldTop = after.regionById.get(before.root.id)!
    expect(oldTop).toBeDefined()
    expect(oldTop.polygon).toEqual(oldTop.parentCell!.polygon)
    expect(polygonArea(oldTop.polygon)).toBeLessThan(MAP_SIZE * MAP_SIZE)
    // 原来的子树（第 2 级及以上；第 1 级已被去掉）：区域 id、格子 id、名字、个数、顺序都不变
    for (const old of before.regions.filter((x) => x.level >= 2)) {
      const now = after.regionById.get(old.id)!
      expect(now, `区域 ${old.id} 还在`).toBeDefined()
      expect(now.cells.map((c) => [c.id, c.name, c.terrain])).toEqual(old.cells.map((c) => [c.id, c.name, c.terrain]))
      expect(now.level).toBe(old.level)
    }
    // 形状变了，但每个节点依然正好拼满自己
    expect(oldTop.cells[0]!.polygon).not.toEqual(before.root.cells[0]!.polygon)
  })

  it('道境身死回档（补一级）：保留的子树 id、名字不变，新几何同样铺满', () => {
    const g0 = settle(startAt(DAO), 'D')
    const before = geoOf(g0)
    const r = mapTasks(withRealm(g0, realmAt('shen'))).game
    const after = geoOf(r)
    expectTiling(after)
    for (const now of after.regions.filter((x) => x.level >= 13)) {
      const old = before.regionById.get(now.id)!
      expect(now.cells.map((c) => [c.id, c.name])).toEqual(old.cells.map((c) => [c.id, c.name]))
    }
  })

  it('移动距离和年数仍然合理：近处 1 年，远处更多', () => {
    const s = settle(g)
    const near = nearestLeaf(s)
    const far = farthestLeaf(s)
    expect(travelEstimate(s, near.id).years).toBe(1)
    expect(travelEstimate(s, far.id).years).toBeGreaterThan(5)
    expect(travelEstimate(s, far.id).years).toBeLessThan(100)
  })
})

describe('mapTasks：命名批次', () => {
  it('开局（炼体）：第一个是最高一级的 world，之后最高一级的每个格子一个 subtree', () => {
    const r = mapTasks(withRealm(newGame('t1'), realmAt('lianti')))
    const geo = geoOf(r.game)
    expect(r.tasks).toHaveLength(1 + geo.root.cells.length)
    expect(r.tasks[0]).toEqual({ kind: 'name', regionId: geo.root.id, level: 3, mode: 'world' })
    expect(r.tasks.slice(1)).toEqual(geo.root.cells.map((c) => ({ kind: 'subtree', cellId: c.id, level: 2 })))
    expect(new Set(r.tasks.map(taskKey)).size).toBe(r.tasks.length)
  })

  it('只有两级可见（道主）时每个格子用 children，只有一级（创世）时只有 world', () => {
    const two = mapTasks(withRealm(newGame('t2'), realmAt('daozhu'))).tasks
    expect(two[0]).toMatchObject({ kind: 'name', mode: 'world' })
    expect(two.slice(1).every((t) => t.kind === 'children' && t.level === 15)).toBe(true)
    expect(mapTasks(withRealm(newGame('t3'), realmAt('chuangshi'))).tasks).toHaveLength(1)
  })

  it('批次并发上限在数值表里', () => {
    expect(MAP_GEN.concurrency).toBe(4)
  })

  it('命名全做完后没有任务、没有占位名；名字写进了树', () => {
    const g = settle(startAt(realmAt('lianti')), 'A')
    expect(mapTasks(g).tasks).toEqual([])
    expect(hasUnnamedRegion(g)).toBe(false)
    const geo = geoOf(g)
    expect(geo.root.name).toBe('A0域')
    expect(geo.regions.every((r) => r.named)).toBe(true)
    expect(geo.regions.flatMap((r) => r.cells).every((c) => !isPlaceholderName(c.name))).toBe(true)
  })

  it('某个批次失败：什么都不变，区域保持 named: false，任务还在，可以单独重试', () => {
    let g = startAt(realmAt('lianti'))
    g = runTask(g, mapTasks(g).tasks[0]!, 'W')
    const [a, ...rest] = mapTasks(g).tasks
    expect(applyTask(g, a!, undefined)).toBe(g)
    let h = g
    for (const t of rest) h = runTask(h, t, 'S')
    // 只剩失败的那一个
    expect(mapTasks(h).tasks).toEqual([a])
    expect(hasUnnamedRegion(h)).toBe(true)
    h = runTask(h, a!, 'R')
    expect(mapTasks(h).tasks).toEqual([])
  })

  it('subtree 写入：下属区域和更小区域一起命名，个数不对报错', () => {
    let g = startAt(realmAt('lianti'))
    g = runTask(g, mapTasks(g).tasks[0]!, 'W')
    const task = mapTasks(g).tasks[0]!
    const req = planMapTask(g, task)
    expect(req.shape.kind).toBe('subtree')
    const out = fakeAi(req.shape, 'T') as unknown as { cells: { cells: unknown[] }[] }
    expect(mapSchemaFor(req.shape).safeParse(out).success).toBe(true)
    const h = applyTask(g, task, out as never)
    const cell = geoOf(h).cellById.get((task as { cellId: string }).cellId)!
    expect(cell.child!.named).toBe(true)
    expect(cell.child!.cells.every((c) => c.child!.named)).toBe(true)
    expect(cell.child!.cells[0]!.name).toBe('T0')
    expect(cell.child!.cells[0]!.child!.cells[0]!.name).toBe('T0-T0')
    const bad = { cells: out.cells.map((c) => ({ ...c, cells: c.cells.slice(1) })) }
    expect(() => applyTask(g, task, bad as never)).toThrow()
    expect(mapSchemaFor(req.shape).safeParse(bad).success).toBe(false)
    expect(() => applyTask(g, task, { cells: out.cells.slice(1) } as never)).toThrow()
  })

  it('不能给不存在的区域或格子命名', () => {
    const g = startAt(realmAt('lianti'))
    expect(() => applyTask(g, { kind: 'name', regionId: 'nope', level: 3, mode: 'world' }, fakeAi({ kind: 'world', count: 6 }, 'x') as never)).toThrow()
    expect(() => planMapTask(g, { kind: 'subtree', cellId: 'nope', level: 2 })).toThrow()
    expect(() => planMapTask(newGame('x'), { kind: 'subtree', cellId: 'a', level: 2 })).toThrow('还没有地图')
  })
})

describe('突破与回档：同步整理 + 补批次', () => {
  it('突破（炼体 → 星辰）：去掉最低一级，主角站到上一级对应的格子，原最高一级成为新最高一级里的一格，其余格子补占位子树', () => {
    const g0 = settle(startAt(realmAt('lianti')), 'B')
    const oldTop = geoOf(g0).root
    const oldLeaf = currentLocation(g0)!.cell
    const r = mapTasks(withRealm(g0, realmAt('xingchen')))
    const geo = geoOf(r.game)
    expect([geo.lowestLevel, geo.topLevel]).toEqual([2, 4])
    // 主角站到原来所在的乡野（上一级对应的格子）
    const here = currentLocation(r.game)!
    expect(here.cell.id).toBe(oldLeaf.region.parentCell!.id)
    expect(here.cell.name).toBe(oldLeaf.region.name)
    expect(here.region.level).toBe(2)
    // 原最高一级整体成为新最高一级里的一个格子，名字、子树保留
    const seat = geo.root.cells.find((c) => c.child?.id === oldTop.id)!
    expect(seat.name).toBe(oldTop.name)
    expect(geo.regionById.get(oldTop.id)!.cells.map((c) => c.name)).toEqual(oldTop.cells.map((c) => c.name))
    // 其余格子有完整的占位子树，最低一级整齐
    expect(geo.root.cells.every((c) => c.child && c.child.cells.every((d) => d.child))).toBe(true)
    expect(geo.leaves.every((c) => c.region.level === 2)).toBe(true)
    // 任务：最高一级 parent 模式，再加每个并列格子一个 subtree（原区域那一格不用）
    expect(r.tasks[0]).toEqual({ kind: 'name', regionId: geo.root.id, level: 4, mode: 'parent' })
    const subs = r.tasks.slice(1)
    expect(subs).toHaveLength(geo.root.cells.length - 1)
    expect(subs.every((t) => t.kind === 'subtree' && t.level === 3 && geo.cellById.get(t.cellId)!.id !== seat.id)).toBe(true)
  })

  it('突破后做完批次：原来的名字一个没丢，所有地方都有名字', () => {
    const g0 = settle(startAt(realmAt('lianti')), 'B')
    const oldNames = geoOf(g0).regions.filter((r) => r.level >= 2).flatMap((r) => r.cells.map((c) => c.name))
    const g1 = settle(withRealm(g0, realmAt('xingchen')), 'C')
    const geo = geoOf(g1)
    expect(hasUnnamedRegion(g1)).toBe(false)
    const names = new Set(geo.regions.flatMap((r) => r.cells.map((c) => c.name)))
    for (const n of oldNames) expect(names.has(n)).toBe(true)
  })

  it('parent 批次做完：新最高一级有名字，原区域所在的格子保持不变', () => {
    const g0 = settle(startAt(realmAt('lianti')), 'B')
    const oldName = geoOf(g0).root.name
    const r = mapTasks(withRealm(g0, realmAt('xingchen')))
    expect(hasUnnamedRegion(r.game)).toBe(true)
    const done = runTask(r.game, r.tasks[0]!, 'P')
    const geo = geoOf(done)
    expect(geo.root.named).toBe(true)
    expect(geo.root.name).toBe('P域')
    expect(geo.root.cells.filter((c) => c.name === oldName)).toHaveLength(1)
  })

  it('一次跨两级（炼体 → 日月）也能整理，整理后再整理没有变化', () => {
    const g0 = settle(startAt(realmAt('lianti')), 'B')
    const r = syncMapLevels(withRealm(g0, realmAt('riyue')))
    const geo = geoOf(r)
    expect([geo.lowestLevel, geo.topLevel]).toEqual([3, 5])
    expect(geo.leaves.map((c) => c.id)).toContain(r.map!.locationCellId)
    expect(syncMapLevels(r)).toBe(r)
  })

  it('道境身死回到神境初期：只留主角所在的那个下级区域做新的最高一级，最低一级的每个格子补出占位的下级区域', () => {
    const g0 = settle(startAt(DAO), 'D')
    const before = geoOf(g0)
    expect([before.lowestLevel, before.topLevel]).toEqual([13, 15])
    const oldLoc = currentLocation(g0)!.cell
    const z = oldLoc.region.parentCell!.region // 主角所在的 R_14
    const r = mapTasks(withRealm(g0, realmAt('shen')))
    const geo = geoOf(r.game)
    expect([geo.lowestLevel, geo.topLevel]).toEqual([12, 14])
    expect(geo.root.id).toBe(z.id)
    expect(geo.root.name).toBe(z.name)
    expect(geo.root.named).toBe(true)
    // 补批次：旧的最低一级的每个格子一个 children（只差一级）
    const oldLeaves = before.leaves.filter((c) => c.path[0] === z.parentCell!.index)
    expect(r.tasks).toHaveLength(oldLeaves.length)
    expect(r.tasks.every((t) => t.kind === 'children' && t.level === 12)).toBe(true)
    // 主角站到原来所在格子的新细分里
    const here = currentLocation(r.game)!
    expect(here.region.parentCell!.id).toBe(oldLoc.id)
    expect(here.region.level).toBe(12)
    expect(geo.leaves.every((c) => c.region.level === 12)).toBe(true)
    // 做完后没有任务
    const done = settle(r.game, 'E')
    expect(mapTasks(done).tasks).toEqual([])
    expect(hasUnnamedRegion(done)).toBe(false)
  })

  it('境界没变、地图完整时 mapTasks 原样返回 game', () => {
    const g = settle(startAt(realmAt('lianti')))
    const r = mapTasks(g)
    expect(r.game).toBe(g)
    expect(r.tasks).toEqual([])
  })

  it('没有地图或地图损坏时重建骨架', () => {
    const g = settle(startAt(realmAt('lianti')))
    expect(geoOf(syncMapLevels(withRealm(newGame('x'), realmAt('lianti')))).topLevel).toBe(3)
    const bad = { ...g, map: { ...g.map!, locationCellId: 'nope' } }
    expect(syncMapLevels(bad).map!.locationCellId).not.toBe('nope')
  })
})

describe('planMapTask：提示词变量齐全，输出名与提示词一致', () => {
  const sources = {
    'world.md': worldMd,
    'region-children.md': regionChildrenMd,
    'region-parent.md': regionParentMd,
    'region-subtree.md': regionSubtreeMd,
  }
  const load = (name: keyof typeof sources) => parsePrompt(sources[name])

  it('四份提示词的 output 名对应 schema', () => {
    expect(load('world.md').meta.output).toBe('worldSchema')
    expect(load('region-children.md').meta.output).toBe('cellsSchema')
    expect(load('region-parent.md').meta.output).toBe('parentSchema')
    expect(load('region-subtree.md').meta.output).toBe('subtreeSchema')
  })

  it('world / subtree / children / parent 四种任务都把提示词里的变量填满，地形灵感个数和结构一致', () => {
    const cases: [GameState, MapTask][] = []
    const g0 = startAt(realmAt('lianti'))
    const t0 = mapTasks(g0).tasks
    cases.push([g0, t0[0]!], [g0, t0[1]!])
    const dz = startAt(realmAt('daozhu'))
    cases.push([dz, mapTasks(dz).tasks[1]!])
    const g1 = mapTasks(withRealm(settle(g0), realmAt('xingchen'))).game
    cases.push([g1, mapTasks(g1).tasks[0]!])

    const seen = new Set<string>()
    for (const [g, task] of cases) {
      const req = planMapTask(g, task)
      seen.add(req.promptFile)
      for (const v of extractVars(load(req.promptFile).body)) expect(req.vars[v], `${req.promptFile} 缺变量 ${v}`).toBeTruthy()
      if (req.shape.kind === 'subtree') {
        const counts = req.shape.counts
        const lines = req.vars.structure!.split('\n')
        expect(lines).toHaveLength(counts.length)
        lines.forEach((l, i) => expect(l).toContain(`下辖 ${counts[i]} 个`))
        expect(Number(req.vars.count)).toBe(counts.length)
      } else if (req.vars.cellTerrains) {
        const n = req.shape.kind === 'parent' ? req.shape.siblingCount : req.shape.count
        expect(req.vars.cellTerrains.split('\n')).toHaveLength(n)
      }
    }
    expect([...seen].sort()).toEqual(['region-children.md', 'region-parent.md', 'region-subtree.md', 'world.md'])
  })

  it('各级尺度名和起名风格进了提示词', () => {
    let g = startAt(realmAt('lianti'))
    const w = planMapTask(g, mapTasks(g).tasks[0]!)
    expect(w.vars.scale).toBe('州府')
    expect(w.vars.childScale).toBe('郡县')
    expect(w.vars.regionNaming).toBe(MAP_SCALES[3]!.naming)
    expect(MAP_INSPIRATIONS).toContain(w.vars.inspiration)
    g = runTask(g, mapTasks(g).tasks[0]!, 'W')
    const s = planMapTask(g, mapTasks(g).tasks[0]!)
    expect(s.vars.scale).toBe('郡县')
    expect(s.vars.childScale).toBe('乡野')
    expect(s.vars.grandScale).toBe('地点')
    expect(s.vars.naming).toBe(MAP_SCALES[1]!.naming)
    expect(s.vars.grandNaming).toBe(MAP_SCALES[0]!.naming)
    expect(s.vars.ancestors).toBe('W域（州府）')
  })

  it('按实际个数校验数组长度', () => {
    const cell = { name: '甲', terrain: '山', description: '乙' }
    expect(worldSchemaFor(2).safeParse({ region: cell, cells: [cell, cell] }).success).toBe(true)
    expect(worldSchemaFor(3).safeParse({ region: cell, cells: [cell, cell] }).success).toBe(false)
    expect(cellsSchemaFor(2).safeParse({ cells: [cell] }).success).toBe(false)
    expect(parentSchemaFor(1).safeParse({ parent: cell, siblings: [cell] }).success).toBe(true)
    expect(parentSchemaFor(2).safeParse({ parent: cell, siblings: [cell] }).success).toBe(false)
    const sub = { cells: [{ ...cell, cells: [cell, cell] }, { ...cell, cells: [cell] }] }
    expect(subtreeSchemaFor([2, 1]).safeParse(sub).success).toBe(true)
    expect(subtreeSchemaFor([1, 2]).safeParse(sub).success).toBe(false)
    expect(subtreeSchemaFor([2]).safeParse(sub).success).toBe(false)
    expect(mapSchemaFor({ kind: 'cells', count: 1 }).safeParse({ cells: [cell] }).success).toBe(true)
  })
})

describe('存档体积', () => {
  it('全部命名后序列化的地图小于 200 KB（几何不存，读档时按种子重算）', () => {
    const g = settle(startAt(realmAt('lianti')), 'V')
    expect(bytesOf(g.map)).toBeLessThan(200_000)
    expect(JSON.stringify(g.map)).not.toContain('polygon')
    // 读档后几何和存档前一致
    const reloaded = JSON.parse(JSON.stringify(g)) as GameState
    const a = hydrateMap(g.map!, g.seed)
    const b = hydrateMap(reloaded.map!, reloaded.seed)
    expect(b.leaves.map((c) => [c.id, c.center])).toEqual(a.leaves.map((c) => [c.id, c.center]))
  })

  it('最大规模（每个区域 8 格，共 8 + 64 + 512 个格子）按平均字节数估算也不超过上限', () => {
    const g = settle(startAt(realmAt('lianti')), 'V')
    const cells = geoOf(g).regions.reduce((n, r) => n + r.cells.length, 0)
    expect((bytesOf(g.map) / cells) * (8 + 64 + 512)).toBeLessThan(200_000)
  })
})

describe('travelTo：任何地点都能去，按距离计时', () => {
  const g = settle(startAt(realmAt('lianti')))
  const near = nearestLeaf(g)
  const far = farthestLeaf(g)
  const here = currentLocation(g)!

  it('近处的地点 1 年，远处的地点年数更多；年数 = max(1, round(距离 / 平均格间距 × 每格年数))', () => {
    const geo = geoOf(g)
    const a = travelEstimate(g, near.id)
    const b = travelEstimate(g, far.id)
    expect(a.years).toBe(1)
    expect(b.years).toBeGreaterThan(a.years)
    expect(b.distance).toBeCloseTo(distanceBetween(here.cell, far), 9)
    expect(b.hops).toBeCloseTo(b.distance / geo.spacing, 9)
    expect(b.years).toBe(Math.max(1, Math.round(b.hops * travelYearsPerHop(g))))
    // 距离越远年数不会更少
    const sorted = geo.leaves.filter((c) => c.id !== here.cell.id).sort((x, y) => distanceBetween(here.cell, x) - distanceBetween(here.cell, y))
    const years = sorted.map((c) => travelEstimate(g, c.id).years)
    expect(years).toEqual([...years].sort((p, q) => p - q))
  })

  it('每格年数按大境界查表：1–5 是 1，6–11 是 2，12–16 是 3', () => {
    const at = (id: string) => travelYearsPerHop(withRealm(newGame('y'), realmAt(id)))
    expect([at('lianti'), at('rongtian'), at('huatian'), at('jiashen'), at('shen'), at('chuangshi')]).toEqual([1, 1, 2, 2, 3, 3])
  })

  it('跨区域也能去：位置更新、时间按年数前进、不变随机数、事件写「你动身前往」和游历所得', () => {
    const r = travelTo(g, far.id)
    const info = travelEstimate(g, far.id)
    expect(r.game.map!.locationCellId).toBe(far.id)
    expect(r.game.time.year).toBe(g.time.year + info.years)
    expect(r.game.rng).toBe(g.rng)
    expect(r.events[0]).toEqual({ kind: 'narration', text: `你动身前往${far.name}，路途约 ${info.years} 年` })
    expect(r.events[1]!.text).toMatch(/^一路游历，修为 \+/)
    expect(g.map!.locationCellId).toBe(here.cell.id)
    expect(far.region.id).not.toBe(here.region.id)
  })

  it('每个地点都能去（抽查各个区域的第一个地点）', () => {
    for (const r of geoOf(g).leafRegions.slice(0, 12)) {
      const c = r.cells[0]!
      if (c.id === here.cell.id) continue
      expect(travelTo(g, c.id).game.map!.locationCellId).toBe(c.id)
    }
  })

  it('不能去当前所在的格子、非最低一级的格子、不存在的格子；没有地图、已坐化不能游历', () => {
    expect(() => travelTo(g, here.cell.id)).toThrow('已经在这里')
    const upper = geoOf(g).root.cells[0]!
    expect(() => travelTo(g, upper.id)).toThrow('最低一级')
    expect(() => travelTo(g, 'nope')).toThrow()
    expect(() => travelTo(newGame('x'), 'a')).toThrow('还没有地图')
    expect(() => travelTo({ ...g, status: 'dead' }, near.id)).toThrow('坐化')
  })

  it('突破后任何新的最低一级的格子都能去，旧的（已被合并的）地点不能去', () => {
    const g2 = mapTasks(withRealm(g, realmAt('xingchen'))).game
    expect(() => travelTo(g2, here.cell.id)).toThrow()
    const t = nearestLeaf(g2)
    expect(travelTo(g2, t.id).game.map!.locationCellId).toBe(t.id)
  })

  it('游历按路程年数修炼挂载的功法（不影响保底经验）；没挂载的不修炼', () => {
    const t = {
      id: 't1', name: '青木诀', kind: '心法', description: '吐纳', grade: 'lianti', type: 'passive' as const, effect: 'combatWin' as const,
      compatibility: 1, level: 0 as const, exp: 0, mounted: true, obtainedYear: 0,
    }
    const info = travelEstimate(g, near.id)
    const bare = travelTo(g, near.id)
    const trained = travelTo({ ...g, techniques: [t] }, near.id)
    expect(trained.game.realm).toEqual(bare.game.realm)
    expect(trained.game.time).toEqual(bare.game.time)
    const after = trained.game.techniques[0]!
    // 成功率 100%：每年 +1 经验，入门需 10 点
    expect(after.level * 100 + after.exp).toBe(info.years >= 10 ? 100 + (info.years - 10) : info.years)
    expect(trained.events.some((e) => e.text.includes('《青木诀》参悟有得'))).toBe(true)
    const idle = travelTo({ ...g, techniques: [{ ...t, mounted: false }] }, near.id)
    expect(idle.game.techniques[0]).toMatchObject({ level: 0, exp: 0 })
  })
})

describe('游历的保底经验', () => {
  const g = settle(startAt(realmAt('lianti')))
  const near = nearestLeaf(g)

  it('保底经验是打坐速度的一半：炼体每年 25', () => {
    const r = travelTo(g, near.id)
    expect(r.game.realm.cultivation).toBe(25)
    expect(r.events[1]!.text).toBe('一路游历，修为 +25')
    expect(travelEstimate(g, near.id).exp).toBe(25)
  })

  it('远处的地点年数多，保底经验按年数算，但最多涨到临破线', () => {
    const far = farthestLeaf(g)
    const info = travelEstimate(g, far.id)
    expect(info.years).toBeGreaterThanOrEqual(3)
    expect(info.exp).toBe(60) // 炼体一境临破线 60，25 × 年数 ≥ 75
    const r = travelTo(g, far.id)
    expect(r.game.realm.cultivation).toBe(60)
    expect(r.events[1]!.text).toBe('一路游历，修为 +60，已至临破')
  })

  it('已经临破的不再涨但时间照花', () => {
    const verge = withRealm(g, { ...g.realm, cultivation: 60 })
    const r = travelTo(verge, near.id)
    expect(r.game.realm.cultivation).toBe(60)
    expect(r.game.time.year).toBe(g.time.year + 1)
    expect(r.events[1]!.text).toBe('游历见闻虽多，修为已至临破，未能再进')
    expect(travelEstimate(verge, near.id).exp).toBe(0)
  })

  it('路上寿元耗尽会坐化，坐化后不再掷事件', () => {
    const old = { ...g, time: { ...g.time, year: 83 } } // 99 岁，寿元 100
    const r = travelTo(old, near.id)
    expect(r.game.status).toBe('dead')
    expect(r.events.some((e) => e.text.includes('寿元耗尽'))).toBe(true)
    expect(rollTravelEvent(r.game).event).toBeNull()
  })

  it('道境步时在路上超限：身死回档神境初期，不记游历所得', () => {
    const d = settle(startAt(DAO))
    const t = nearestLeaf(d)
    const years = travelEstimate(d, t.id).years
    const dd: GameState = { ...d, daoStepStartYear: d.time.year + years - 1_000_000 }
    const r = travelTo(dd, t.id)
    expect(r.game.realm.realmId).toBe('shen')
    expect(r.events.some((e) => e.text.includes('回到神境初期'))).toBe(true)
    expect(r.events.some((e) => e.text.includes('一路游历'))).toBe(false)
  })

  it('轮回境及以上打坐速度为 0：花时间但没有保底经验', () => {
    const l = settle(startAt(realmAt('lunhui')))
    const t = nearestLeaf(l)
    const years = travelEstimate(l, t.id).years
    const r = travelTo(l, t.id)
    expect(r.game.time.year).toBe(l.time.year + years)
    expect(r.game.realm).toEqual(l.realm)
    expect(r.events).toHaveLength(1)
    expect(travelEstimate(l, t.id).exp).toBe(0)
  })
})

describe('游历事件', () => {
  const base = settle(startAt(realmAt('lianti')))
  const N = 3000
  const samples = Array.from({ length: N }, (_, i) => rollTravelEvent({ ...base, rng: (i * 2654435761) >>> 0 }))

  it('事件概率约 eventChance', () => {
    const p = samples.filter((s) => s.event).length / N
    expect(Math.abs(p - TRAVEL_EVENTS.eventChance)).toBeLessThan(0.04)
  })

  it('战斗按 roll 判定：不可避免的比例约 unavoidableChance；其他占位类型一定可避免，天灾一定不可避免', () => {
    const events = samples.flatMap((s) => (s.event ? [s.event] : []))
    const combat = events.filter((e) => e.type === 'combat')
    expect(combat.length).toBeGreaterThan(300)
    const p = combat.filter((e) => !e.avoidable).length / combat.length
    expect(Math.abs(p - TRAVEL_EVENTS.unavoidableChance)).toBeLessThan(0.05)
    for (const e of events) {
      if (e.type === 'combat') continue
      expect(e.avoidable).toBe(e.type !== 'calamity')
      expect(e.context).toBe('travel')
    }
  })

  it('战斗地形取当前所在格子并带地名；随机数状态更新；同样的状态结果相同', () => {
    const terrain = locationTerrainText(base)!
    for (const s of samples.slice(0, 400)) {
      if (s.event?.type === 'combat') expect(s.event.plan.terrain).toBe(terrain)
    }
    const hit = samples.find((s) => s.event)!
    expect(hit.game.rng).not.toBe(base.rng)
    const again = rollTravelEvent({ ...base, rng: (samples.indexOf(hit) * 2654435761) >>> 0 })
    expect(again).toEqual(hit)
    const none = samples.find((s) => !s.event)!
    expect(none.game.rng).not.toBeUndefined()
  })

  it('已坐化不发生事件；没有地图报错', () => {
    expect(rollTravelEvent({ ...base, status: 'dead' }).event).toBeNull()
    expect(() => rollTravelEvent(newGame('x'))).toThrow('还没有地图')
  })

  it('推测有约 estimateErrorChance 的概率偏一档，且只偏一档', () => {
    const plans = Array.from({ length: 400 }, (_, i) => planBattle({ ...base, rng: i + 11 }).plan)
    let total = 0
    let riskOff = 0
    let rewardOff = 0
    plans.forEach((plan, i) => {
      for (let k = 0; k < 10; k++) {
        const { estimate } = estimateBattle(base, plan, (i * 7919 + k * 104729 + 1) >>> 0)
        const dr = Math.abs(estimate.risk.level - riskLevelOf(base, plan))
        const dw = Math.abs(estimate.reward.level - rewardLevelOf(plan))
        expect(dr).toBeLessThanOrEqual(1)
        expect(dw).toBeLessThanOrEqual(1)
        riskOff += dr
        rewardOff += dw
        total++
      }
    })
    expect(Math.abs(riskOff / total - TRAVEL_EVENTS.estimateErrorChance)).toBeLessThan(0.04)
    expect(Math.abs(rewardOff / total - TRAVEL_EVENTS.estimateErrorChance)).toBeLessThan(0.04)
  })

  it('风险档按战力比和偏移，收益档按偏移和战利品；有战利品加「隐有宝光」', () => {
    const plan = planBattle(base).plan
    // 风险档按「战力对比胜率」p（含大境界除法）分档：p ≥ 1 无 / ≥ 0.6 低 / ≥ 0.35 中 / ≥ 0.15 高 / 其余极高；偏移不再影响风险档
    const same = { ...plan, enemyRealm: base.realm, offset: 0, hasLoot: false } // 同大境界，战力 100（和 base 相同）
    const power = (enemyPower: number) => ({ ...same, enemyPower })
    expect(TRAVEL_EVENTS.riskLevels.length).toBe(5)
    expect(riskLevelOf(base, power(1))).toBe(0) // r = 100，p = 50
    expect(riskLevelOf(base, power(50))).toBe(0) // r = 2，p 正好 1：直接胜利
    expect(riskLevelOf(base, power(60))).toBe(1) // r = 1.67，p = 0.83
    expect(riskLevelOf(base, power(100))).toBe(2) // p = 0.5
    expect(riskLevelOf(base, power(200))).toBe(3) // p = 0.25
    expect(riskLevelOf(base, power(1000))).toBe(4) // p = 0.05
    expect(riskLevelOf(base, { ...power(1), offset: 3 })).toBe(0) // 偏移不影响风险档
    // 对方高一个大境界、战力相同：p = 0.5 ÷ 3 = 16.7%，是「高」
    expect(riskLevelOf(base, { ...power(100), enemyRealm: { realmId: 'xingchen', stage: 0, cultivation: 0 } })).toBe(3)
    expect(rewardLevelOf({ ...plan, offset: -1, hasLoot: false })).toBe(0)
    expect(rewardLevelOf({ ...plan, offset: 1, hasLoot: false })).toBe(1)
    expect(rewardLevelOf({ ...plan, offset: 2, hasLoot: false })).toBe(2)
    expect(rewardLevelOf({ ...plan, offset: 0, hasLoot: true })).toBe(1)
    expect(rewardLevelOf({ ...plan, offset: 3, hasLoot: true })).toBe(2)
    const seen = samples.flatMap((s) => (s.event?.type === 'combat' ? [s.event] : []))
    expect(seen.length).toBeGreaterThan(100)
    for (const e of seen.slice(0, 300)) {
      expect(e.estimate.reward.hint.includes(TRAVEL_EVENTS.lootHint)).toBe(e.plan.hasLoot)
      expect(e.estimate.risk.label).toBe(TRAVEL_EVENTS.riskLevels[e.estimate.risk.level]!.label)
    }
  })
})

describe('战斗用指定的地形', () => {
  const g = newGame('terrain')
  it('传 terrain 就用它，不传照旧随机；两种情况随机数消耗一样、其他安排一样', () => {
    const a = planBattle(g)
    const b = planBattle(g, { terrain: '落霞镇（集镇）' })
    expect(b.plan.terrain).toBe('落霞镇（集镇）')
    expect(a.plan.terrain).not.toBe('落霞镇（集镇）')
    expect(b.game.rng).toBe(a.game.rng)
    expect({ ...b.plan, terrain: a.plan.terrain }).toEqual(a.plan)
    expect(planBattle(g)).toEqual(a)
    expect(COMBAT.choiceCountWeights.length).toBeGreaterThan(0)
  })
})


describe('详细描述：visited、懒加载任务、可见规则', () => {
  const g0 = settle(startAt(realmAt('lianti')), 'L')
  const geo0 = geoOf(g0)
  const here = currentLocation(g0)!
  const county = here.region.parentCell!.region // 起点所在的郡县（R_2）
  const details = (n: number) => ({ details: Array.from({ length: n }, (_, i) => ({ description: `详细描述${i}` })) })
  /** 把当前所有详细描述任务做完 */
  const loadAll = (g: GameState): GameState => {
    let cur = g
    for (const t of detailTasks(g)) cur = applyDetails(cur, t, details(planDetailTask(cur, t).count))
    return cur
  }

  it('visited：开局把起点和它所在的各级区域记为去过；走到哪里记到哪里，不重复', () => {
    const v = new Set(g0.map!.visited)
    expect(v.has(here.cell.id)).toBe(true)
    expect(v.has(here.region.id)).toBe(true)
    expect(v.has(county.id)).toBe(true)
    expect(v.has(geo0.root.id)).toBe(true)
    expect(g0.map!.visited).toHaveLength(4)
    // 同一个乡野里的另一个地点：只多一个格子 id
    const next = here.region.cells.find((c) => c.id !== here.cell.id)!
    const g1 = travelTo(g0, next.id).game
    expect(g1.map!.visited).toHaveLength(5)
    expect(g1.map!.visited).toContain(next.id)
    // 另一个郡县里的地点：多出它所在的乡野、郡县和地点
    const far = geo0.leaves.find((c) => c.region.parentCell!.region.id !== county.id)!
    const g2 = travelTo(g1, far.id).game
    expect(g2.map!.visited).toEqual(expect.arrayContaining([far.id, far.region.id, far.region.parentCell!.region.id]))
    expect(new Set(g2.map!.visited).size).toBe(g2.map!.visited.length)
    // 再回去：不重复
    expect(travelTo(g2, next.id).game.map!.visited).toHaveLength(g2.map!.visited.length)
    // 记录下来的和站着的位置合起来才算
    expect(visitedSet({ ...g0, map: { ...g0.map!, visited: [] } }).has(here.cell.id)).toBe(true)
  })

  it('开局只为起点和它所在的郡县生成：一个区域任务 + 一个地点任务', () => {
    const tasks = detailTasks(g0)
    expect(tasks).toEqual([
      { kind: 'region', regionId: county.id },
      { kind: 'location', cellId: here.cell.id },
    ])
    expect(tasks.map(detailKey)).toEqual([`reg:${county.id}`, `loc:${here.cell.id}`])
  })

  it('地名还是占位名时不生成详细描述', () => {
    expect(detailTasks(startAt(realmAt('lianti')))).toEqual([])
    expect(detailTasks(newGame('none'))).toEqual([])
  })

  it('首次抵达某个地点会生成任务，再次抵达不会；同一个乡野里没去过的地点不生成', () => {
    const g1 = loadAll(g0)
    expect(detailTasks(g1)).toEqual([])
    const next = here.region.cells.find((c) => c.id !== here.cell.id)!
    const g2 = travelTo(g1, next.id).game
    expect(detailTasks(g2)).toEqual([{ kind: 'location', cellId: next.id }]) // 郡县没变，不再生成乡野描述
    const g3 = loadAll(g2)
    expect(detailTasks(g3)).toEqual([])
    // 再次抵达（回到起点、再回来）不会再有任务
    expect(detailTasks(travelTo(travelTo(g3, here.cell.id).game, next.id).game)).toEqual([])
    // 同一个乡野里其余没去过的地点没有详细描述
    const others = here.region.cells.filter((c) => c.id !== here.cell.id && c.id !== next.id)
    for (const c of others) expect(geoOf(g3).cellById.get(c.id)!.detail).toBeUndefined()
  })

  it('进入新的郡县：才生成那个郡县下各个乡野的描述；再次进入不会', () => {
    let g = loadAll(g0)
    const far = geo0.leaves.find((c) => c.region.parentCell!.region.id !== county.id)!
    const newCounty = far.region.parentCell!.region
    g = travelTo(g, far.id).game
    const tasks = detailTasks(g)
    expect(tasks).toContainEqual({ kind: 'region', regionId: newCounty.id })
    expect(tasks).toContainEqual({ kind: 'location', cellId: far.id })
    expect(tasks).toHaveLength(2)
    g = loadAll(g)
    expect(detailTasks(g)).toEqual([])
    // 回到原来的郡县、再来：没有新任务
    expect(detailTasks(travelTo(travelTo(g, here.cell.id).game, far.id).game)).toEqual([])
    // 乡野的描述写进了该郡县的每个格子
    expect(geoOf(g).regionById.get(newCounty.id)!.cells.every((c) => c.detail !== undefined)).toBe(true)
  })

  it('写入：个数不对报错，不给结果什么都不变，写进的位置对', () => {
    const task = detailTasks(g0)[0]!
    const n = planDetailTask(g0, task).count
    expect(n).toBe(county.cells.length)
    expect(() => applyDetails(g0, task, details(n - 1))).toThrow()
    expect(applyDetails(g0, task, undefined)).toBe(g0)
    const g1 = applyDetails(g0, task, details(n))
    expect(geoOf(g1).regionById.get(county.id)!.cells.map((c) => c.detail)).toEqual(details(n).details.map((d) => d.description))
    const loc = detailTasks(g1)[0]!
    expect(() => applyDetails(g1, loc, details(2))).toThrow()
    const g2 = applyDetails(g1, loc, details(1))
    expect(geoOf(g2).cellById.get(here.cell.id)!.detail).toBe('详细描述0')
    expect(detailsSchemaFor(2).safeParse(details(2)).success).toBe(true)
    expect(detailsSchemaFor(1).safeParse(details(2)).success).toBe(false)
  })

  it('可见规则：没去过的地点（含同一乡野里的）只给名字和地形；去过的地点才显示详细描述', () => {
    const g = loadAll(g0)
    const geo = geoOf(g)
    const me = geo.cellById.get(here.cell.id)!
    expect(cellKnowledge(g, me)).toMatchObject({ known: true, slot: 'detail', text: '详细描述0', detailKey: `loc:${me.id}` })
    const sibling = geo.cellById.get(here.region.cells.find((c) => c.id !== me.id)!.id)!
    expect(cellKnowledge(g, sibling)).toMatchObject({ known: false, text: null, slot: 'detail' })
    expect(isCellVisited(g, sibling)).toBe(false)
    // 去过的地点，详细描述还没生成时不显示
    const g1 = travelTo(g, sibling.id).game
    expect(cellKnowledge(g1, geoOf(g1).cellById.get(sibling.id)!)).toMatchObject({ known: true, text: null })
  })

  it('可见规则：乡野——到过它所在的郡县，该郡县下所有乡野的描述都能看到；没到过的郡县下的乡野看不到', () => {
    const g = loadAll(g0)
    const geo = geoOf(g)
    const mineCell = geo.regionById.get(county.id)!.cells.find((c) => c.child!.id === here.region.id)!
    expect(cellKnowledge(g, mineCell)).toMatchObject({ known: true, slot: 'detail', detailKey: `reg:${county.id}` })
    expect(cellKnowledge(g, mineCell).text).toContain('详细描述')
    const other = geo.regionById.get(county.id)!.cells.find((c) => c.child!.id !== here.region.id)!
    expect(other.detail).toBeDefined()
    expect(cellKnowledge(g, other)).toMatchObject({ known: true })
    expect(cellKnowledge(g, other).text).toContain('详细描述')
    const otherCounty = geo.regions.find((r) => r.level === county.level && r.id !== county.id)!
    expect(cellKnowledge(g, otherCounty.cells[0]!)).toMatchObject({ known: false, text: null })
  })

  it('可见规则：郡县、州府——身处其中或到过才显示一句话描述；别的郡县看不到', () => {
    const g = loadAll(g0)
    const geo = geoOf(g)
    const mineCounty = geo.root.cells.find((c) => c.child!.id === county.id)!
    expect(cellKnowledge(g, mineCounty)).toMatchObject({ known: true, slot: 'description', detailKey: null })
    expect(cellKnowledge(g, mineCounty).text).toBe(mineCounty.description.trim() || null)
    const otherCounty = geo.root.cells.find((c) => c.child!.id !== county.id)!
    expect(cellKnowledge(g, otherCounty)).toMatchObject({ known: false, text: null })
    // 它下面的乡野也看不到
    expect(cellKnowledge(g, otherCounty.child!.cells[0]!).known).toBe(false)
    // 去到那个郡县后就看得到了
    const far = otherCounty.child!.cells[0]!.child!.cells[0]!
    const g1 = travelTo(g, far.id).game
    expect(cellKnowledge(g1, geoOf(g1).cellById.get(otherCounty.id)!)).toMatchObject({ known: true })
  })

  it('提示词变量填满：地点（count 1）和区域各一份，输出名是 detailsSchema', () => {
    const [region, loc] = detailTasks(g0)
    expect(parsePrompt(locationsDetailMd).meta.output).toBe('detailsSchema')
    expect(parsePrompt(regionsDetailMd).meta.output).toBe('detailsSchema')
    const a = planDetailTask(g0, loc!)
    const b = planDetailTask(g0, region!)
    expect(a.promptFile).toBe('locations-detail.md')
    expect(b.promptFile).toBe('regions-detail.md')
    for (const v of extractVars(parsePrompt(locationsDetailMd).body)) expect(a.vars[v], `locations 缺 ${v}`).toBeTruthy()
    for (const v of extractVars(parsePrompt(regionsDetailMd).body)) expect(b.vars[v], `regions 缺 ${v}`).toBeTruthy()
    expect(a.count).toBe(1)
    expect(a.vars.count).toBe('1')
    expect(a.vars.locations!.split('\n')).toHaveLength(1)
    expect(a.vars.locations).toMatch(/^1\. .+（.+）$/)
    expect(b.vars.children!.split('\n')).toHaveLength(b.count)
    expect(b.vars.childScale).toBe('乡野')
    expect(a.vars.scale).toBe('乡野')
  })

  it('突破后：去过的记录只留还存在的，新的所在地记为去过；旧存档没有 visited 也能读', () => {
    const g1 = loadAll(g0)
    const r = mapTasks(withRealm(g1, realmAt('xingchen'))).game
    const v = new Set(r.map!.visited)
    const geo = geoOf(r)
    expect(v.has(r.map!.locationCellId)).toBe(true)
    expect(v.has(geo.root.id)).toBe(true)
    for (const id of v) expect(geo.regionById.has(id) || geo.cellById.has(id)).toBe(true)
    // 去掉 visited 字段的存档：读出来是空记录，现在所在的地方仍然算去过
    const { visited: _drop, ...bare } = g1.map!
    void _drop
    const up = upgradeSavedGame({ ...g1, map: bare } as never)
    expect(up.map!.visited).toEqual([])
    expect(visitedSet(up).has(here.cell.id)).toBe(true)
  })
})

describe('详细描述：失败后的自动重试与叙事去重', () => {
  const g = settle(startAt(realmAt('lianti')), 'R')
  const tasks = detailTasks(g) // 一个郡县下乡野的任务 + 起点的地点任务
  const [a, b] = tasks as [(typeof tasks)[number], (typeof tasks)[number]]
  const ka = detailKey(a)
  const kb = detailKey(b)
  const T0 = 1_000_000

  it('数值表：隔 15 秒，满 3 次停下', () => {
    expect(MAP_DETAIL_RETRY).toEqual({ retryAfterMs: 15_000, maxFailures: 3 })
  })

  it('没失败过的立即做；失败后要等超过 15 秒才重试；等的时候给出还要等多久', () => {
    expect(scheduleDetailRetries(tasks, {}, T0)).toEqual({ run: tasks, exhausted: [], waitMs: null })
    const f = recordDetailFailure({}, ka, T0, 'ERR_CONNECTION_REFUSED')
    expect(f[ka]).toEqual({ count: 1, at: T0, error: 'ERR_CONNECTION_REFUSED' })
    const early = scheduleDetailRetries(tasks, f, T0 + 14_999)
    expect(early.run).toEqual([b])
    expect(early.waitMs).toBe(1)
    const exact = scheduleDetailRetries(tasks, f, T0 + 15_000)
    expect(exact.run).toEqual(tasks)
    expect(exact.waitMs).toBeNull()
    // 好几个在等：取最近的
    const two = recordDetailFailure(f, kb, T0 + 5_000)
    expect(scheduleDetailRetries(tasks, two, T0 + 6_000).waitMs).toBe(9_000)
  })

  it('失败满 3 次才停下，之后不管过多久都不再自动重试；手动重试（清掉记录）把次数清零', () => {
    let f: DetailFailures = {}
    let now = T0
    let attempts = 0
    // 模拟：每次检查都做该做的，做了就失败；每 20 秒检查一次，检查 20 次
    for (let i = 0; i < 20; i++) {
      const s = scheduleDetailRetries([a], f, now)
      for (const t of s.run) {
        attempts++
        f = recordDetailFailure(f, detailKey(t), now, '连接失败')
      }
      now += 20_000
    }
    expect(attempts).toBe(3)
    expect(f[ka]!.count).toBe(3)
    expect(scheduleDetailRetries([a], f, now + 3_600_000)).toEqual({ run: [], exhausted: [a], waitMs: null })
    // 手动重试：去掉记录，立即可做，再失败又从 1 次开始数
    const { [ka]: _gone, ...cleared } = f
    void _gone
    expect(scheduleDetailRetries([a], cleared, now).run).toEqual([a])
    expect(recordDetailFailure(cleared, ka, now)[ka]!.count).toBe(1)
  })

  it('叙事去重：「你向当地人打听此地风物……」每个任务只在第一次开始时加（一批一条），自动重试不再重复', () => {
    const first = detailNotices({ run: tasks, exhausted: [] }, {}, [], [])
    expect(first.start).toBe(true)
    expect(first.startKeys).toEqual([ka, kb])
    // 记为已宣布后，同一批任务重试：不再加
    const retry = detailNotices({ run: tasks, exhausted: [] }, { [ka]: { count: 1, at: T0 } }, [ka, kb], [])
    expect(retry.start).toBe(false)
    expect(retry.startKeys).toEqual([])
    // 手动重试（失败记录清掉）也不重复；只有全新的任务才加
    expect(detailNotices({ run: tasks, exhausted: [] }, {}, [ka, kb], []).start).toBe(false)
    expect(detailNotices({ run: tasks, exhausted: [] }, {}, [ka], []).startKeys).toEqual([kb])
  })

  it('失败满 3 次时加一条「打听未果（原因），可在地图面板重试」，只加一次；成功时不加任何提示', () => {
    let f = recordDetailFailure({}, ka, T0, 'ERR_CONNECTION_REFUSED')
    f = recordDetailFailure(f, ka, T0 + 20_000, 'ERR_CONNECTION_REFUSED')
    // 还没满：没有提示
    expect(detailNotices(scheduleDetailRetries([a], f, T0 + 40_000), f, [ka], []).exhausted).toBeNull()
    f = recordDetailFailure(f, ka, T0 + 40_000, 'ERR_CONNECTION_REFUSED')
    const n = detailNotices(scheduleDetailRetries([a], f, T0 + 60_000), f, [ka], [])
    expect(n.exhausted).toBe('打听未果（ERR_CONNECTION_REFUSED），可在地图面板重试。')
    expect(n.exhaustedKeys).toEqual([ka])
    // 提示过之后不再重复
    expect(detailNotices(scheduleDetailRetries([a], f, T0 + 80_000), f, [ka], [ka]).exhausted).toBeNull()
    // 成功：任务没了，什么提示都没有
    expect(detailNotices(scheduleDetailRetries([], {}, T0), {}, [ka], [])).toEqual({ start: false, startKeys: [], exhausted: null, exhaustedKeys: [] })
  })

  it('抵达新地点才有新任务，已经有描述的地点不会进入调度', () => {
    const loaded = detailTasks(g).reduce((cur, t) => applyDetails(cur, t, { details: Array.from({ length: planDetailTask(cur, t).count }, () => ({ description: '描述' })) }), g)
    expect(scheduleDetailRetries(detailTasks(loaded), {}, T0).run).toEqual([])
    const next = currentLocation(loaded)!.region.cells.find((c) => c.id !== currentLocation(loaded)!.cell.id)!
    const moved = travelTo(loaded, next.id).game
    expect(scheduleDetailRetries(detailTasks(moved), {}, T0).run).toEqual([{ kind: 'location', cellId: next.id }])
  })
})

describe('游历 wander：在一片最低一级区域里游历，遇第一件事就停', () => {
  const g = settle(startAt(realmAt('lianti')), 'W')
  const geo = geoOf(g)
  const here = currentLocation(g)!
  const local = here.region // 起点所在的乡野
  const elsewhere = geo.leafRegions.find((r) => r.id !== local.id)!
  /** 临时改数值表，用完还原 */
  const withWander = <T,>(patch: Partial<typeof WANDER>, fn: () => T): T => {
    const old = { ...WANDER }
    const oldChance = INCIDENTS.baseChancePerYear
    Object.assign(WANDER, patch)
    INCIDENTS.baseChancePerYear = 0 // 这一组测试不关心非交互小事件，关掉它们，结果才确定
    try {
      return fn()
    } finally {
      Object.assign(WANDER, old)
      INCIDENTS.baseChancePerYear = oldChance
    }
  }
  const yearsOf = (events: { text: string }[]) => Number(/游历 (\d+) 年/.exec(events.find((e) => /^游历 \d+ 年/.test(e.text))!.text)![1])

  it('数值表：每年遇事 40%，最多 10 年', () => {
    expect(WANDER).toEqual({ eventChancePerYear: 0.4, maxYears: 10 })
  })

  it('本地游历：不用赶路，开头写「你在 XX 一带游历……」，结束位置在这片乡野里并记为去过', () => {
    const r = wander(g, local.id)
    expect(r.events[0]).toEqual({ kind: 'narration', text: `你在${local.name}一带游历……` })
    expect(r.events.some((e) => e.text.includes('你动身前往'))).toBe(false)
    const at = currentLocation(r.game)!
    expect(at.region.id).toBe(local.id)
    expect(r.game.map!.visited).toContain(at.cell.id)
    expect(r.game.time.year).toBe(g.time.year + yearsOf(r.events))
    expect(r.game.map!.root).toBe(g.map!.root)
  })

  it('远处游历：先按「前往」的算法赶路（算年数、保底经验），再在目的地这片乡野里游历', () => {
    const est = wanderEstimate(g, elsewhere.id)
    expect(est.local).toBe(false)
    expect(est.years).toBeGreaterThanOrEqual(1)
    const r = wander(g, elsewhere.id)
    expect(r.events[0]!.text).toMatch(/^你动身前往.+，路途约 \d+ 年$/)
    expect(r.events[0]!.text).toContain(`${est.years} 年`)
    const idx = r.events.findIndex((e) => e.text === `你在${elsewhere.name}一带游历……`)
    expect(idx).toBeGreaterThan(0)
    const at = currentLocation(r.game)!
    expect(at.region.id).toBe(elsewhere.id)
    // 时间 = 赶路年数 + 游历年数
    expect(r.game.time.year).toBe(g.time.year + est.years + yearsOf(r.events))
    expect(r.game.map!.visited).toEqual(expect.arrayContaining([at.cell.id, elsewhere.id]))
    expect(wanderEstimate(g, local.id)).toEqual({ local: true, years: 0 })
  })

  it('遇事即停：返回事件（游历途中），游历年数不超过上限，平均约 1/0.4 年', () => {
    let total = 0
    let n = 0
    const oldChance = INCIDENTS.baseChancePerYear
    INCIDENTS.baseChancePerYear = 0
    for (let i = 0; i < 600; i++) {
      const r = wander({ ...g, rng: (i * 2654435761) >>> 0 }, local.id)
      if (!r.event) continue
      n++
      total += yearsOf(r.events)
      expect(r.event.context).toBe('wander')
      expect(yearsOf(r.events)).toBeLessThanOrEqual(WANDER.maxYears)
      // 事件的地形取结束时停下的那个地点
      if (r.event.type === 'combat') expect(r.event.plan.terrain).toBe(locationTerrainText(r.game))
      expect(currentLocation(r.game)!.region.id).toBe(local.id)
      // 遇事就结束：没有「未遇奇事」
      expect(r.events.some((e) => e.text.includes('未遇奇事'))).toBe(false)
    }
    INCIDENTS.baseChancePerYear = oldChance
    expect(n).toBeGreaterThan(560) // 1 − 0.6¹⁰ ≈ 99.4% 的游历会遇事
    expect(total / n).toBeGreaterThan(2.0)
    expect(total / n).toBeLessThan(3.0)
  })

  it('每年遇事概率为 0 时：10 年都没遇事，按上限结束，写「游历多年，未遇奇事」，保底经验停在临破线', () => {
    withWander({ eventChancePerYear: 0 }, () => {
      const r = wander(g, local.id)
      expect(r.event).toBeUndefined()
      expect(r.game.time.year).toBe(g.time.year + 10)
      expect(yearsOf(r.events)).toBe(10)
      expect(r.events.find((e) => /^游历 10 年/.test(e.text))!.text).toBe('游历 10 年，修为 +60，已至临破')
      expect(r.events[r.events.length - 1]!.text).toBe('游历多年，未遇奇事。')
      expect(r.game.realm.cultivation).toBe(60)
      expect(currentLocation(r.game)!.region.id).toBe(local.id)
    })
  })

  it('已经临破的：写「游历见闻虽多，修为已至临破」，时间照花，修为不涨', () => {
    withWander({ eventChancePerYear: 0, maxYears: 3 }, () => {
      const r = wander(withRealm(g, { ...g.realm, cultivation: 60 }), local.id)
      expect(r.events.find((e) => /^游历 3 年/.test(e.text))!.text).toBe('游历 3 年，游历见闻虽多，修为已至临破')
      expect(r.game.realm.cultivation).toBe(60)
      expect(r.game.time.year).toBe(g.time.year + 3)
    })
  })

  it('每年按打坐一半的效率加保底经验，并修炼挂载的功法', () => {
    const t = {
      id: 't1', name: '青木诀', kind: '心法', description: '吐纳', grade: 'lianti', type: 'passive' as const, effect: 'combatWin' as const,
      compatibility: 1, level: 0 as const, exp: 0, mounted: true, obtainedYear: 0,
    }
    withWander({ eventChancePerYear: 0, maxYears: 2 }, () => {
      const r = wander({ ...g, techniques: [t] }, local.id)
      expect(r.game.realm.cultivation).toBe(50) // 2 年 × 25
      expect(r.events.find((e) => /^游历 2 年/.test(e.text))!.text).toBe('游历 2 年，修为 +50')
      expect(r.game.techniques[0]!.exp).toBe(2) // 每年 +1 经验
      expect(wander(g, local.id).game.techniques).toEqual([])
    })
  })

  it('轮回境及以上没有保底经验：只写年数', () => {
    const l = settle(startAt(realmAt('lunhui')), 'W')
    withWander({ eventChancePerYear: 0, maxYears: 2 }, () => {
      const r = wander(l, currentLocation(l)!.region.id)
      expect(r.events.find((e) => /^游历 2 年/.test(e.text))!.text).toBe('游历 2 年')
      expect(r.game.realm).toEqual(l.realm)
    })
  })

  it('寿元耗尽时停止：坐化、不再掷事件、位置不变', () => {
    withWander({ eventChancePerYear: 1 }, () => {
      const old = { ...g, time: { ...g.time, year: 83 } } // 99 岁，寿元 100
      const r = wander(old, local.id)
      expect(r.game.status).toBe('dead')
      expect(r.event).toBeUndefined()
      expect(r.events.some((e) => e.text.includes('寿元耗尽'))).toBe(true)
      expect(r.game.map!.locationCellId).toBe(g.map!.locationCellId)
      expect(r.game.rng).toBe(g.rng) // 没有掷过事件
    })
  })

  it('赶路途中寿元耗尽也立即停止，不开始游历', () => {
    const old = { ...g, time: { ...g.time, year: 99 } }
    const r = wander(old, elsewhere.id)
    expect(r.game.status).toBe('dead')
    expect(r.event).toBeUndefined()
    expect(r.events.some((e) => e.text.startsWith('你在'))).toBe(false)
  })

  it('道境步时在游历中超限：身死回档神境初期，立即停止', () => {
    const d = settle(startAt(DAO), 'W')
    const dd: GameState = { ...d, daoStepStartYear: d.time.year + 2 - 1_000_000 }
    withWander({ eventChancePerYear: 0 }, () => {
      const r = wander(dd, currentLocation(dd)!.region.id)
      expect(r.game.realm.realmId).toBe('shen')
      expect(r.event).toBeUndefined()
      expect(r.events.some((e) => e.text.includes('回到神境初期'))).toBe(true)
      expect(r.game.time.year).toBe(d.time.year + 2)
    })
  })

  it('同一个种子结果完全相同（随机数全走 game.rng）', () => {
    for (const rng of [1, 77, 123456]) {
      const a = wander({ ...g, rng }, elsewhere.id)
      const b = wander({ ...g, rng }, elsewhere.id)
      expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    }
  })

  it('只能选最低一级的区域；已坐化、没有地图都不行', () => {
    expect(() => wander(g, geo.root.id)).toThrow('最低一级')
    expect(() => wander(g, local.parentCell!.region.id)).toThrow('最低一级')
    expect(() => wander(g, 'nope')).toThrow()
    expect(() => wander({ ...g, status: 'dead' }, local.id)).toThrow('坐化')
    expect(() => wander(newGame('x'), 'a')).toThrow('还没有地图')
  })

  it('突破后最低一级区域变成郡县：游历的是郡县这一级', () => {
    const g2 = mapTasks(withRealm(g, realmAt('xingchen'))).game
    const lowest = geoOf(g2).lowestLevel
    const reg = currentLocation(g2)!.region
    expect(reg.level).toBe(lowest)
    withWander({ eventChancePerYear: 0, maxYears: 1 }, () => {
      const r = wander(g2, reg.id)
      expect(r.events[0]!.text).toBe(`你在${reg.name}一带游历……`)
      expect(currentLocation(r.game)!.region.id).toBe(reg.id)
    })
  })

  it('赶路途中掷事件的规则不变：rollTravelEvent 的事件出处是「赶路」', () => {
    const hit = Array.from({ length: 50 }, (_, i) => rollTravelEvent({ ...g, rng: i + 3 })).find((x) => x.event)!
    expect(hit.event!.context).toBe('travel')
  })
})

describe('游历中的非交互小事件与运', () => {
  const g0 = settle(startAt(realmAt('lianti')), 'I')
  const local = currentLocation(g0)!.region
  const withWander = <T,>(patch: Partial<typeof WANDER>, fn: () => T): T => {
    const old = { ...WANDER }
    Object.assign(WANDER, patch)
    try {
      return fn()
    } finally {
      Object.assign(WANDER, old)
    }
  }
  const yearsOf = (events: { text: string }[]) => Number(/游历 (\d+) 年/.exec(events.find((e) => /^游历 \d+ 年/.test(e.text))!.text)![1])
  const luckyGame: GameState = { ...g0, luck: 100 }
  const tech = {
    id: 't1', name: '青木诀', kind: '心法', description: '吐纳', grade: 'lianti', type: 'passive' as const, effect: 'combatWin' as const,
    compatibility: 1, level: 0 as const, exp: 0, mounted: true, obtainedYear: 0,
  }
  /** 临时把结果固定成某一种（好坏比例和各结果的权重都改），用完还原 */
  const force = <T,>(result: IncidentResult, fn: () => T): T => {
    const oldRatio = INCIDENTS.goodRatio
    const oldWeights = Object.fromEntries(Object.entries(INCIDENT_RESULTS).map(([k, d]) => [k, d.weight]))
    INCIDENTS.goodRatio = INCIDENT_RESULTS[result].kind === 'good' ? 1 : 0
    for (const [k, d] of Object.entries(INCIDENT_RESULTS)) d.weight = k === result ? 1 : 0
    try {
      return fn()
    } finally {
      INCIDENTS.goodRatio = oldRatio
      for (const [k, d] of Object.entries(INCIDENT_RESULTS)) d.weight = oldWeights[k]!
    }
  }
  /** 临时改一个 INCIDENTS 里的数值 */
  const withIncidentValue = <T,>(patch: Partial<typeof INCIDENTS>, fn: () => T): T => {
    const old = { ...INCIDENTS }
    Object.assign(INCIDENTS, patch)
    try {
      return fn()
    } finally {
      Object.assign(INCIDENTS, old)
    }
  }
  /** 反复换随机数状态，直到触发一次 */
  const rollUntil = (g: GameState) => {
    for (let i = 0; i < 400; i++) {
      const r = rollIncident({ ...g, rng: (i * 2654435761 + 7) >>> 0 })
      if (r.incident) return { ...r, incident: r.incident }
    }
    throw new Error('没有触发')
  }
  const withIncidents = <T,>(base: number, fn: () => T): T => {
    const old = INCIDENTS.baseChancePerYear
    INCIDENTS.baseChancePerYear = base
    try {
      return fn()
    } finally {
      INCIDENTS.baseChancePerYear = old
    }
  }

  it('数值表：运 0–100，初始 40–60；每年 25%（运 50）、八成好事；每种结果有权重和 luckCost', () => {
    expect(LUCK).toEqual({ min: 0, max: 100, startRange: [40, 60], neutral: 50 })
    expect(INCIDENTS).toMatchObject({ baseChancePerYear: 0.25, goodRatio: 0.8, expRatio: 0.1, breakthroughBonus: 0.03, techniqueExp: 2, itemHigherGradeChance: 0.05, powerBonusRatio: 0.01, expLossRatio: 0.05, delayYears: 1 })
    expect('luckCostPerIncident' in INCIDENTS).toBe(false)
    const good = Object.entries(INCIDENT_RESULTS).filter(([, d]) => d.kind === 'good')
    const bad = Object.entries(INCIDENT_RESULTS).filter(([, d]) => d.kind === 'bad')
    expect(good.map(([k, d]) => [k, d.weight])).toEqual([['exp', 0.33], ['technique', 0.12], ['heal', 0.08], ['breakthrough', 0.12], ['item', 0.2], ['attr', 0.15]])
    expect(good.reduce((n, [, d]) => n + d.weight, 0)).toBeCloseTo(1, 9)
    expect(bad.map(([k, d]) => [k, d.weight])).toEqual([['expLoss', 0.5], ['delay', 0.5]])
    expect(Object.fromEntries(Object.entries(INCIDENT_RESULTS).map(([k, d]) => [k, d.luckCost]))).toEqual({
      exp: 3, technique: 3, heal: 2, breakthrough: 4, item: { sameGrade: 6, higherGrade: 10 }, attr: 8, expLoss: 1, delay: 1,
    })
  })

  it('新游戏的运在 40–60 里，同种子相同；不动随机数状态', () => {
    const lucks = Array.from({ length: 200 }, (_, i) => newGame(`luck-${i}`).luck)
    expect(Math.min(...lucks)).toBeGreaterThanOrEqual(40)
    expect(Math.max(...lucks)).toBeLessThanOrEqual(60)
    expect(new Set(lucks).size).toBeGreaterThan(10)
    expect(newGame('luck-1').luck).toBe(newGame('luck-1').luck)
    expect(Number.isInteger(newGame('luck-1').luck)).toBe(true)
  })

  it('触发概率 = clamp(0.25 × 运 / 50, 0, 0.5)；运为 0 不再触发', () => {
    expect(incidentChance(50)).toBeCloseTo(0.25, 9)
    expect(incidentChance(25)).toBeCloseTo(0.125, 9)
    expect(incidentChance(100)).toBe(0.5)
    expect(incidentChance(300)).toBe(0.5)
    expect(incidentChance(0)).toBe(0)
    expect(incidentChance(-5)).toBe(0)
  })

  it('运为 50 时每年约 25% 触发；运为 0 时一次也不触发、也不掷骰', () => {
    const N = 20_000
    let hit = 0
    for (let i = 0; i < N; i++) if (rollIncident({ ...g0, luck: 50, rng: (i * 2654435761) >>> 0 }).incident) hit++
    expect(Math.abs(hit / N - 0.25)).toBeLessThan(0.012)
    for (let i = 0; i < 200; i++) {
      const r = rollIncident({ ...g0, luck: 0, rng: i + 1 })
      expect(r.incident).toBeNull()
      expect(r.game.rng).toBe(i + 1)
    }
    expect(rollIncident({ ...g0, luck: 50, status: 'dead' }).incident).toBeNull()
  })

  it('好事比例约 80%；每种结果的占比接近权重', () => {
    let good = 0
    let n = 0
    const count: Record<string, number> = {}
    for (let i = 0; i < 40_000 && n < 6000; i++) {
      const r = rollIncident({ ...luckyGame, techniques: [tech], rng: (i * 2654435761) >>> 0 })
      if (!r.incident) continue
      n++
      if (r.incident.kind === 'good') good++
      count[r.incident.result] = (count[r.incident.result] ?? 0) + 1
    }
    expect(Math.abs(good / n - 0.8)).toBeLessThan(0.025)
    for (const [k, d] of Object.entries(INCIDENT_RESULTS)) {
      const want = (d.kind === 'good' ? 0.8 : 0.2) * (d.kind === 'good' ? d.weight : d.weight / 1)
      expect(Math.abs((count[k] ?? 0) / n - want), k).toBeLessThan(0.025)
    }
    expect(count.technique).toBeGreaterThan(0)
  })

  it('按收获不同扣不同的运，和数值表一致；最低到 0；没触发运不变', () => {
    const expected: Record<string, number> = { exp: 3, breakthrough: 4, heal: 2, expLoss: 1, delay: 1, attr: 8 }
    for (const [result, cost] of Object.entries(expected)) {
      force(result as IncidentResult, () => {
        const r = rollUntil({ ...g0, luck: 50 })
        expect(r.incident.luckCost).toBe(cost)
        expect(r.game.luck).toBe(50 - cost)
        expect(r.incident.events[0]!.text.endsWith(`（运 −${cost}）`)).toBe(true)
      })
    }
    // 功法感悟：有挂载的功法才算「功法」，扣 3；没有挂载的改成修为，同样扣 3
    force('technique', () => {
      expect(rollUntil({ ...g0, luck: 50, techniques: [tech] }).game.luck).toBe(47)
      expect(rollUntil({ ...g0, luck: 50 }).game.luck).toBe(47)
    })
    // 运不够扣：最低到 0，汇总里写实际扣的
    force('attr', () => {
      const r = rollUntil({ ...g0, luck: 5 })
      expect(r.game.luck).toBe(0)
      expect(r.incident.luckCost).toBe(5)
      expect(r.incident.events[0]!.text.endsWith('（运 −5）')).toBe(true)
    })
    const miss = rollIncident({ ...g0, luck: 50, rng: 1 })
    if (!miss.incident) expect(miss.game.luck).toBe(50)
  })

  it('好事·实物：品级同大境界扣 6、高一个大境界扣 10；超出创世取创世', () => {
    force('item', () => {
      withIncidentValue({ itemHigherGradeChance: 0 }, () => {
        const r = rollUntil({ ...g0, luck: 50 })
        expect(r.incident.pendingItem!.grade).toBe('lianti')
        expect(r.incident.luckCost).toBe(6)
        expect(r.game.luck).toBe(44)
      })
      withIncidentValue({ itemHigherGradeChance: 1 }, () => {
        const r = rollUntil({ ...g0, luck: 50 })
        expect(r.incident.pendingItem!.grade).toBe('xingchen')
        expect(r.incident.luckCost).toBe(10)
        expect(r.game.luck).toBe(40)
        // 已经是最高境界：没有更高的，取创世，按同品级扣
        const top = rollUntil({ ...g0, realm: { realmId: 'chuangshi', stage: 0, cultivation: 0 }, luck: 50 })
        expect(top.incident.pendingItem!.grade).toBe('chuangshi')
        expect(top.incident.luckCost).toBe(6)
      })
    })
    // 默认 5% 高一个大境界
    let high = 0
    let n = 0
    force('item', () => {
      for (let i = 0; i < 4000; i++) {
        const r = rollIncident({ ...luckyGame, rng: (i * 2654435761) >>> 0 })
        if (!r.incident) continue
        n++
        if (r.incident.pendingItem!.grade !== 'lianti') high++
      }
    })
    expect(Math.abs(high / n - 0.05)).toBeLessThan(0.02)
  })

  it('好事·实物：先定好骨架放进 pendingItem，不立即进行囊；grantItem / finishItemIncident 之后才进行囊，带上品级、类别、效果，功法有适合度', () => {
    force('item', () => {
      const r = rollUntil({ ...luckyGame, rng: 17 })
      const p = r.incident.pendingItem!
      expect(r.incident).toMatchObject({ result: 'item', kind: 'good', outcomeKind: '好事' })
      expect(r.game.inventory).toHaveLength(g0.inventory.length) // 还没进行囊
      expect(r.incident.events).toEqual([]) // 汇总事件等起好名之后再有
      expect(['consumable', 'artifact']).toContain(p.category)
      // 起好名后收尾
      const data = { name: '青竹丹', kind: '丹药', description: '清香的丹药。' }
      const done = finishItemIncident(r.game, r.incident, data)
      expect(done.game.inventory).toHaveLength(g0.inventory.length + 1)
      const item = done.game.inventory[done.game.inventory.length - 1]!
      expect(item).toMatchObject({ name: '青竹丹', kind: '丹药', grade: p.grade, category: p.category, effect: p.effect, obtainedYear: g0.time.year })
      expect(done.incident.pendingItem).toBeUndefined()
      expect(done.incident.outcome).toBe('拾得一件「青竹丹」（丹药）')
      expect(done.incident.events[0]!.text).toBe(`游历拾得：青竹丹（炼体境·丹药）（运 −${r.incident.luckCost}）`)
      expect(() => finishItemIncident(done.game, done.incident, data)).toThrow()
      // 物品 id 不重复
      const second = grantItem(done.game, p, data)
      expect(second.item.id).not.toBe(item.id)
      // 占位名
      expect(fallbackItemData({ ...p, category: 'consumable', effect: 'exp' }).name).toBe('无名丹药')
      expect(fallbackItemData({ ...p, category: 'artifact', effect: 'combatWin' }).name).toBe('无名宝物')
      expect(fallbackItemData({ ...p, category: 'artifact', effect: 'technique', techniqueEffect: 'attrPower' }).name).toBe('无名功法')
      // 给「起名」提示词用的变量
      const vars = incidentItemVars(r.incident)
      expect(vars).toMatchObject({ place: r.incident.place.name, terrain: r.incident.place.terrain, playerRealm: r.incident.playerRealm })
      expect(vars.grade).toBe(p.grade === 'lianti' ? '炼体境' : '星辰境')
      expect(vars.category.length).toBeGreaterThan(0)
      expect(vars.effect.length).toBeGreaterThan(0)
    })
  })

  it('好事·实物：类别和效果沿用物品生成的权重（消耗品约 60%）；功法有类型、具体效果和适合度', () => {
    let consumable = 0
    let n = 0
    let tech: ReturnType<typeof rollUntil>['incident']['pendingItem'] | undefined
    force('item', () => {
      for (let i = 0; i < 3000; i++) {
        const r = rollIncident({ ...luckyGame, rng: (i * 2654435761) >>> 0 })
        if (!r.incident) continue
        n++
        const p = r.incident.pendingItem!
        if (p.category === 'consumable') {
          consumable++
          expect(['exp', 'breakthrough', 'heal']).toContain(p.effect)
        }
        if (p.effect === 'technique' && !tech) tech = p
      }
    })
    expect(Math.abs(consumable / n - 0.6)).toBeLessThan(0.05)
    expect(tech).toBeDefined()
    expect(tech!.category).toBe('artifact')
    expect(tech!.techniqueEffect).toBeDefined()
    expect(tech!.compatibility).toBeGreaterThanOrEqual(0.2)
    expect(tech!.compatibility).toBeLessThanOrEqual(0.9)
    const done = grantItem(luckyGame, tech!, { name: '养气诀', kind: '心法', description: '吐纳之法。' })
    expect(done.item).toMatchObject({ effect: 'technique', techniqueEffect: tech!.techniqueEffect, compatibility: tech!.compatibility })
  })

  it('好事·属性淬炼：战力永久 +当前大境界第一个小境界基础值 × 0.01（至少 1），来源显示「机缘」', () => {
    force('attr', () => {
      const r = rollUntil(luckyGame)
      expect(r.game.powerBonus).toBe(1) // 100 × 0.01
      expect(r.incident).toMatchObject({ result: 'attr', kind: 'good', outcome: '筋骨淬炼，战力小有精进', luckCost: 8 })
      expect(r.incident.events[0]!.text).toBe('机缘淬炼，战力 +1（永久）（运 −8）')
      // 计入战力，来源显示「机缘」
      const before = playerAttributes(luckyGame)
      const after = playerAttributes(r.game)
      expect(after.total).toBeCloseTo(before.total + 1, 9)
      expect(playerPower(r.game)).toBeGreaterThan(playerPower(luckyGame))
      const entry = after.entries.find((e) => e.id === 'power')!
      expect(entry.sources.map((x) => x.label)).toEqual(['境界', '机缘'])
      expect(attributeSourceText(entry)).toBe('境界 100 · 机缘 +1')
      // 叠加；和实物一起时顺序是 境界 · 机缘 · 实物
      const again = rollUntil(r.game).game
      expect(again.powerBonus).toBe(2)
      const item = { id: 'i1', name: '护身符', kind: '法宝', description: '', category: 'artifact' as const, effect: 'attrPower' as const, grade: 'xingchen', obtainedYear: 0 }
      const withItem = playerAttributes({ ...r.game, inventory: [item] }).entries.find((e) => e.id === 'power')!
      expect(attributeSourceText(withItem)).toBe('境界 100 · 机缘 +1 · 实物 +15')
      // 更高境界：基础值 × 0.01
      const higher = rollUntil({ ...luckyGame, realm: { realmId: 'riyue', stage: 0, cultivation: 0 } })
      expect(higher.game.powerBonus).toBe(16) // 1600 × 0.01
    })
  })

  it('好事·修为：当前小境界所需修为 × 0.1，算外部经验，可以越过临破', () => {
    force('exp', () => {
      const r = rollUntil(luckyGame)
      expect(r.incident).toMatchObject({ result: 'exp', kind: 'good', outcome: '偶有所悟，修为小涨', outcomeKind: '好事', spentYears: 0 })
      expect(r.incident.events[0]).toEqual({ kind: 'system', text: '途中偶得机缘，修为 +10（运 −3）' })
      expect(r.game.realm.cultivation).toBe(10)
      // 已经在临破线上（60）也能继续涨
      const verge = rollUntil({ ...luckyGame, realm: { ...g0.realm, cultivation: 60 } })
      expect(verge.game.realm.cultivation).toBe(70)
    })
  })

  it('好事·突破：下次突破成功率 +3%，可叠加', () => {
    force('breakthrough', () => {
      const r = rollUntil(luckyGame)
      expect(r.incident).toMatchObject({ result: 'breakthrough', outcome: '心境通透，于突破有益' })
      expect(r.incident.events[0]!.text).toBe('心境通透，下次突破成功率 +3%（运 −4）')
      expect(r.game.buffs.breakthroughBonus).toBe(0.03)
      expect(rollUntil(r.game).game.buffs.breakthroughBonus).toBe(0.06)
    })
  })

  it('好事·疗伤：疗伤 +1', () => {
    force('heal', () => {
      const r = rollUntil(luckyGame)
      expect(r.incident.outcome).toBe('得一剂疗伤良方')
      expect(r.incident.events[0]!.text).toBe('得疗伤良方，疗伤 +1（运 −2）')
      expect(r.game.buffs.healCharges).toBe(g0.buffs.healCharges + 1)
    })
  })

  it('好事·功法感悟：挂载中、未圆满的功法经验 +2，能升层；没有挂载的改成修为', () => {
    force('technique', () => {
      const r = rollUntil({ ...luckyGame, techniques: [tech] })
      expect(r.incident).toMatchObject({ result: 'technique', outcome: '对《青木诀》忽有所悟' })
      expect(r.incident.events[0]!.text).toBe('《青木诀》感悟 +2（运 −3）')
      expect(r.game.techniques[0]!.exp).toBe(2)
      // 升层
      const up = rollUntil({ ...luckyGame, techniques: [{ ...tech, exp: 9 }] })
      expect(up.game.techniques[0]).toMatchObject({ level: 1, exp: 1 })
      expect(up.incident.events.some((e) => e.text.includes('修炼至入门'))).toBe(true)
      // 只选挂载中的
      const two = rollUntil({ ...luckyGame, techniques: [{ ...tech, mounted: false }, { ...tech, id: 't2', name: '赤火诀' }] })
      expect(two.game.techniques[0]!.exp).toBe(0)
      expect(two.game.techniques[1]!.exp).toBe(2)
      // 没有挂载的：改成修为
      const none = rollUntil({ ...luckyGame, techniques: [{ ...tech, mounted: false }] })
      expect(none.incident.result).toBe('exp')
      expect(none.game.realm.cultivation).toBe(10)
      expect(rollUntil(luckyGame).incident.result).toBe('exp')
    })
  })

  it('小挫折·修为：损失当前小境界所需修为 × 0.05，最低到 0，不掉小境界', () => {
    force('expLoss', () => {
      const r = rollUntil({ ...luckyGame, realm: { ...g0.realm, cultivation: 50 } })
      expect(r.incident).toMatchObject({ result: 'expLoss', kind: 'bad', outcome: '气机紊乱，修为稍损', outcomeKind: '小挫折' })
      expect(r.incident.events[0]!.text).toBe('途中气机紊乱，修为 -5（运 −1）')
      expect(r.game.realm.cultivation).toBe(45)
      const low = rollUntil({ ...luckyGame, realm: { ...g0.realm, stage: 2, cultivation: 3 } })
      expect(low.game.realm).toMatchObject({ stage: 2, cultivation: 0 })
    })
  })

  it('小挫折·耽搁：多花 1 年，走公共时间推进，会检查寿元', () => {
    force('delay', () => {
      const r = rollUntil(luckyGame)
      expect(r.incident).toMatchObject({ result: 'delay', outcome: '误入歧路，耽搁了时日', spentYears: 1 })
      expect(r.incident.events[0]!.text).toBe('误入歧路，耽搁 1 年（运 −1）')
      expect(r.game.time.year).toBe(g0.time.year + 1)
      const old = rollUntil({ ...luckyGame, time: { ...g0.time, year: 83 } }) // 99 岁，寿元 100
      expect(old.game.status).toBe('dead')
      expect(old.incident.events.some((e) => e.text.includes('寿元耗尽'))).toBe(true)
    })
  })

  it('事件记录里有发生时的地点和境界：地点名、地形、可见的描述（没有就是空字符串）', () => {
    const here = currentLocation(g0)!.cell
    force('exp', () => {
      const r = rollUntil(luckyGame)
      expect(r.incident.place).toEqual({ name: here.name, terrain: here.terrain, description: '' })
      expect(r.incident.playerRealm).toContain('炼体')
      const withDetail = applyDetails(luckyGame, { kind: 'location', cellId: here.id }, { details: [{ description: '溪水潺潺的小村。' }] })
      expect(rollUntil(withDetail).incident.place.description).toBe('溪水潺潺的小村。')
    })
  })

  it('游历：每年掷一次，不打断游历，一次游历可以有好几个；每个扣 3 点运，耽搁的年数算进游历年数', () => {
    withWander({ eventChancePerYear: 0 }, () => {
      withIncidents(0.5, () => {
        const r = wander({ ...luckyGame, luck: 100, rng: 3 }, local.id)
        expect(r.event).toBeUndefined()
        expect(r.incidents.length).toBeGreaterThanOrEqual(2)
        expect(r.game.luck).toBe(Math.max(0, 100 - r.incidents.reduce((n, i) => n + i.luckCost, 0)))
        const spent = r.incidents.reduce((n, i) => n + i.spentYears, 0)
        expect(yearsOf(r.events)).toBe(10 + spent)
        expect(r.game.time.year).toBe(g0.time.year + 10 + spent)
        expect(r.events[r.events.length - 1]!.text).toBe('游历多年，未遇奇事。')
      })
    })
  })

  it('游历遇到交互事件才停：同一年先掷小事件，再掷交互事件', () => {
    withWander({ eventChancePerYear: 1 }, () => {
      withIncidents(0.5, () => {
        let sawBoth = false
        for (let i = 0; i < 40; i++) {
          const r = wander({ ...luckyGame, luck: 100, rng: i * 977 + 5 }, local.id)
          expect(r.event).toBeDefined()
          expect(yearsOf(r.events)).toBe(1 + (r.incidents[0]?.spentYears ?? 0))
          if (r.incidents.length > 0) sawBoth = true
        }
        expect(sawBoth).toBe(true)
      })
    })
  })

  it('运为 0 的游历不触发；「前往」赶路不触发小事件（不动运）；同一个状态结果相同', () => {
    withWander({ eventChancePerYear: 0 }, () => {
      const r0 = wander({ ...luckyGame, luck: 0 }, local.id)
      expect(r0.incidents).toEqual([])
      expect(r0.game.luck).toBe(0)
    })
    const moved = travelTo(luckyGame, nearestLeaf(luckyGame).id)
    expect(moved.game.luck).toBe(100)
    expect(moved.game.rng).toBe(luckyGame.rng)
    withIncidents(0.5, () => {
      const a = wander({ ...luckyGame, rng: 11 }, local.id)
      const b = wander({ ...luckyGame, rng: 11 }, local.id)
      expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    })
  })

  it('游历中小事件的耽搁导致坐化：立即停止，不再掷事件', () => {
    force('delay', () => {
      withWander({ eventChancePerYear: 1 }, () => {
        withIncidents(0.5, () => {
          const old: GameState = { ...luckyGame, time: { ...g0.time, year: 82 } } // 98 岁
          for (let i = 0; i < 60; i++) {
            const r = wander({ ...old, rng: i * 31 + 1 }, local.id)
            if (r.game.status !== 'dead') continue
            expect(r.event).toBeUndefined()
            expect(r.events.some((e) => e.text.includes('寿元耗尽')) || r.incidents.some((x) => x.events.some((e) => e.text.includes('寿元耗尽')))).toBe(true)
            return
          }
          throw new Error('没有出现坐化')
        })
      })
    })
  })

  it('发生地：游历时按 rng 在这片乡野的地点里挑，尽量不和这一趟已用过的重复，只用于叙事', () => {
    withWander({ eventChancePerYear: 0 }, () => {
      withIncidents(0.5, () => {
        const ids = new Set(local.cells.map((c) => c.id))
        const seen = new Set<string>()
        let multi = 0
        for (let i = 0; i < 40; i++) {
          const r = wander({ ...luckyGame, luck: 100, rng: i * 1237 + 11 }, local.id)
          const places = r.incidents.map((x) => x.placeCellId)
          for (const inc of r.incidents) {
            expect(ids.has(inc.placeCellId)).toBe(true)
            const cell = local.cells.find((c) => c.id === inc.placeCellId)!
            expect(inc.place).toMatchObject({ name: cell.name, terrain: cell.terrain })
            seen.add(inc.placeCellId)
          }
          // 前 n 件（n = 这片乡野的地点数）互不重复；地点不够了才允许重复
          const head = places.slice(0, local.cells.length)
          expect(new Set(head).size).toBe(head.length)
          if (places.length >= 2) multi++
        }
        expect(multi).toBeGreaterThan(20) // 常常一趟里有好几件
        expect(seen.size).toBeGreaterThan(local.cells.length / 2) // 换种子换地点：不是同一个地方
      })
    })
  })

  it('地点不够时允许重复：只剩一个地点可选时每件都在那里', () => {
    const one = [local.cells[0]!]
    const used: string[] = []
    for (let i = 0; i < 30; i++) {
      const x = rollIncident({ ...luckyGame, rng: (i * 99991 + 5) >>> 0 }, { cells: one, used })
      if (x.incident) {
        expect(x.incident.placeCellId).toBe(one[0]!.id)
        used.push(x.incident.placeCellId)
      }
    }
    expect(used.length).toBeGreaterThan(0)
  })

  it('发生地不改变主角的位置和 visited；描述只有去过的地点才有', () => {
    const cells = local.cells
    const other = cells.find((c) => c.id !== g0.map!.locationCellId)!
    // 没去过的地点即使有详细描述，也不透露
    const withDetail = applyDetails(luckyGame, { kind: 'location', cellId: other.id }, { details: [{ description: '一处僻静的山坳。' }] })
    const otherCell = geoOf(withDetail).cellById.get(other.id)! // 取自带详细描述的那份地图视图
    force('exp', () => {
      for (let i = 0; i < 30; i++) {
        const r = rollIncident({ ...withDetail, rng: (i * 2654435761 + 9) >>> 0 }, { cells: [otherCell], used: [] })
        if (!r.incident) continue
        expect(r.incident.placeCellId).toBe(other.id)
        expect(r.incident.place.description).toBe('') // 没去过
        expect(r.game.map!.locationCellId).toBe(withDetail.map!.locationCellId)
        expect(r.game.map!.visited).toEqual(withDetail.map!.visited)
        expect(r.game.map!.visited).not.toContain(other.id)
        // 去过之后才有
        const visited = { ...withDetail, map: { ...withDetail.map!, visited: [...withDetail.map!.visited, other.id] } }
        const r2 = rollIncident({ ...visited, rng: (i * 2654435761 + 9) >>> 0 }, { cells: [otherCell], used: [] })
        expect(r2.incident!.place.description).toBe('一处僻静的山坳。')
        return
      }
      throw new Error('没有触发')
    })
  })

  it('游历结束后，主角停在这片乡野里的一个地点，visited 只多出这个终点（发生地不计入）；同一个种子结果相同', () => {
    withWander({ eventChancePerYear: 0 }, () => {
      withIncidents(0.5, () => {
        const r = wander({ ...luckyGame, luck: 100, rng: 3 }, local.id)
        expect(r.incidents.length).toBeGreaterThanOrEqual(2)
        const at = currentLocation(r.game)!
        expect(at.region.id).toBe(local.id)
        const added = r.game.map!.visited.filter((id) => !luckyGame.map!.visited.includes(id))
        expect(added.every((id) => id === at.cell.id)).toBe(true)
        for (const inc of r.incidents) {
          if (inc.placeCellId !== at.cell.id && inc.placeCellId !== g0.map!.locationCellId) expect(r.game.map!.visited).not.toContain(inc.placeCellId)
        }
        const again = wander({ ...luckyGame, luck: 100, rng: 3 }, local.id)
        expect(JSON.stringify(again)).toBe(JSON.stringify(r))
      })
    })
  })

  it('旧存档没有运补成 50，超出范围夹回 0–100，有的保留', () => {
    const { luck: _l, ...bare } = g0
    void _l
    expect(upgradeSavedGame(bare as never).luck).toBe(50)
    expect(upgradeSavedGame({ ...g0, luck: 47 }).luck).toBe(47)
    expect(upgradeSavedGame({ ...g0, luck: 500 }).luck).toBe(100)
    expect(upgradeSavedGame({ ...g0, luck: -9 }).luck).toBe(0)
  })

  it('永久战力加成 powerBonus：新游戏为 0，旧存档补 0，有的保留', () => {
    expect(newGame('ab').powerBonus).toBe(0)
    const { powerBonus: _p, ...bare } = g0
    void _p
    expect(upgradeSavedGame(bare as never).powerBonus).toBe(0)
    expect(upgradeSavedGame({ ...g0, powerBonus: 5 }).powerBonus).toBe(5)
  })

  it('运是单独的属性字段，不计入战力', () => {
    const a = playerAttributes({ ...g0, luck: 0 })
    const b = playerAttributes({ ...g0, luck: 100 })
    expect([a.luck, b.luck]).toEqual([0, 100])
    expect(playerPower({ ...g0, luck: 0 })).toBe(playerPower({ ...g0, luck: 100 }))
    expect(a.total).toEqual(b.total)
    expect(playerAttributes({ realm: g0.realm, inventory: [] }).luck).toBe(50)
  })
})

describe('旧存档迁移', () => {
  const { map: _ignored, ...old } = { ...newGame('mig'), map: undefined }
  void _ignored

  it('没有 map 的旧存档仍然没有（进入游戏后触发天地初开）', () => {
    const up = upgradeSavedGame(old)
    expect('map' in up).toBe(false)
    expect(mapTasks(up).tasks.length).toBeGreaterThan(6)
  })

  it('有效的树原样保留；旧版的平铺结构、位置不是最低一级格子、种子对不上、结构坏了的都丢掉重建', () => {
    const g = settle(startAt(realmAt('lianti')))
    expect(upgradeSavedGame(g).map).toEqual(g.map)
    const legacy = { regions: [{ id: 'r1-x', level: 1, name: '甲', terrain: '山', description: '', cells: [], named: true }], locationCellId: 'r1-x.0' }
    expect('map' in upgradeSavedGame({ ...old, map: legacy } as never)).toBe(false)
    expect('map' in upgradeSavedGame({ ...old, map: { ...g.map!, locationCellId: 'nope' } } as never)).toBe(false)
    expect('map' in upgradeSavedGame({ ...g, map: { ...g.map!, locationCellId: geoOf(g).root.cells[0]!.id } } as never)).toBe(false)
    expect('map' in upgradeSavedGame({ ...g, seed: 'another' } as never)).toBe(false)
    expect('map' in upgradeSavedGame({ ...old, map: { root: { level: 3, key: 'L3', named: false, cells: [] }, locationCellId: 'x' } } as never)).toBe(false)
  })
})

describe('mapModule', () => {
  it('注册进入口，依赖 realm，提示词都在', () => {
    expect(mapModule.id).toBe('map')
    expect(mapModule.name).toBe('地图')
    expect(mapModule.deps).toEqual(['realm'])
    expect(modules).toContain(mapModule)
    const order = new ModuleRegistry(modules).resolveOrder().map((m) => m.id)
    expect(order.indexOf('realm')).toBeLessThan(order.indexOf('map'))
    expect(Object.values(mapModule.prompts ?? {}).sort()).toEqual([
      'locations-detail.md',
      'region-children.md',
      'region-parent.md',
      'region-subtree.md',
      'regions-detail.md',
      'world.md',
    ])
  })
})
