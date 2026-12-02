import { describe, expect, it } from 'vitest'
import { nextRandom } from '../../random'
import { newGame, upgradeSavedGame, type GameState } from '../../game'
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
import type { RealmState } from '../realm'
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
  type DetailFailures,
  type GeoCell,
  type GeoMap,
  type MapAiShape,
  type MapTask,
} from '.'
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

  it('不可避免的比例约 unavoidableChance，事件都是战斗', () => {
    const events = samples.flatMap((s) => (s.event ? [s.event] : []))
    expect(events.every((e) => e.type === 'combat')).toBe(true)
    const p = events.filter((e) => !e.avoidable).length / events.length
    expect(Math.abs(p - TRAVEL_EVENTS.unavoidableChance)).toBeLessThan(0.04)
  })

  it('战斗地形取当前所在格子并带地名；随机数状态更新；同样的状态结果相同', () => {
    const terrain = locationTerrainText(base)!
    for (const s of samples.slice(0, 200)) {
      if (s.event) expect(s.event.plan.terrain).toBe(terrain)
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
    const weak = { ...plan, enemyPower: 1, offset: 0, hasLoot: false }
    const equal = { ...plan, enemyPower: 100, offset: 0, hasLoot: false }
    const strong = { ...plan, enemyPower: 1000, offset: 1, hasLoot: false }
    expect(riskLevelOf(base, weak)).toBe(0)
    expect(riskLevelOf(base, equal)).toBe(1)
    expect(riskLevelOf(base, strong)).toBe(3)
    expect(riskLevelOf(base, { ...weak, offset: 2 })).toBe(2)
    expect(riskLevelOf(base, { ...weak, offset: 3 })).toBe(3)
    expect(rewardLevelOf({ ...plan, offset: -1, hasLoot: false })).toBe(0)
    expect(rewardLevelOf({ ...plan, offset: 1, hasLoot: false })).toBe(1)
    expect(rewardLevelOf({ ...plan, offset: 2, hasLoot: false })).toBe(2)
    expect(rewardLevelOf({ ...plan, offset: 0, hasLoot: true })).toBe(1)
    expect(rewardLevelOf({ ...plan, offset: 3, hasLoot: true })).toBe(2)
    const seen = samples.flatMap((s) => (s.event ? [s.event] : []))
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
