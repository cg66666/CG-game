import { describe, expect, it } from 'vitest'
import { newGame, upgradeSavedGame, type GameState } from '../../game'
import { extractVars, parsePrompt } from '../../prompts'
import { ModuleRegistry } from '../../registry'
import { modules } from '..'
import { COMBAT, planBattle } from '../combat'
import regionChildrenMd from './prompts/region-children.md?raw'
import regionParentMd from './prompts/region-parent.md?raw'
import worldMd from './prompts/world.md?raw'
import type { RealmState } from '../realm'
import {
  MAP_CELL_COUNT,
  MAP_INSPIRATIONS,
  MAP_SCALES,
  MAP_SIZE,
  MAP_TERRAINS,
  TRAVEL_EVENTS,
  applyChildren,
  applyNames,
  applyParent,
  cellsSchemaFor,
  createMapSkeleton,
  currentLocation,
  generateGeometry,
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
  travelEstimate,
  travelTo,
  travelYearsPerHop,
  hopsBetween,
  worldSchemaFor,
  type MapAiShape,
  type MapState,
  type MapTask,
} from '.'
import { estimateBattle, rewardLevelOf, riskLevelOf, rollTravelEvent } from './events'

const realmAt = (realmId: string, stage = 0): RealmState => ({ realmId, stage, cultivation: 0 })
const DAO: RealmState = { realmId: 'dao', stage: 0, cultivation: 0, daoSteps: 9 }
const withRealm = (g: GameState, realm: RealmState): GameState => ({ ...g, realm })
const startAt = (realm: RealmState, seed = 'map-seed'): GameState => createMapSkeleton(withRealm(newGame(seed), realm))
const mapOf = (g: GameState): MapState => g.map!
const levelsOf = (g: GameState) => mapOf(g).regions.map((r) => r.level)

/** 按任务的形状造一份假的 AI 结果 */
function fakeAi(shape: MapAiShape, tag: string) {
  const cell = (i: number) => ({ name: `${tag}${i}`, terrain: '山林', description: `${tag}${i}的描述` })
  if (shape.kind === 'world') return { region: { name: `${tag}域`, terrain: '群山', description: `${tag}域的描述` }, cells: Array.from({ length: shape.count }, (_, i) => cell(i)) }
  if (shape.kind === 'cells') return { cells: Array.from({ length: shape.count }, (_, i) => cell(i)) }
  return { parent: { name: `${tag}域`, terrain: '群山', description: `${tag}域的描述` }, siblings: Array.from({ length: shape.siblingCount }, (_, i) => cell(i)) }
}

/** 把一个任务用假 AI 做完 */
function runTask(g: GameState, task: MapTask, tag: string): GameState {
  const ai = fakeAi(planMapTask(g, task).shape, tag)
  if (task.kind === 'name') return applyNames(g, task.regionId, ai)
  if (task.kind === 'parent') return applyParent(g, task.level, ai as never)
  return applyChildren(g, task.level, ai as never)
}

/** 反复 mapTasks 并做完第一个任务，直到没有任务 */
function settle(g0: GameState, tag = 'N'): GameState {
  let g = g0
  for (let i = 0; i < 20; i++) {
    const r = mapTasks(g)
    g = r.game
    const t = r.tasks[0]
    if (!t) return g
    g = runTask(g, t, `${tag}${i}`)
  }
  throw new Error('任务没有收敛')
}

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
    expect(() => generateGeometry('x', 2)).toThrow()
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

describe('createMapSkeleton', () => {
  it('炼体：建好 1、2、3 级，每级 6–8 个格子，嵌套关系和起点都对', () => {
    const g = startAt(realmAt('lianti'))
    const m = mapOf(g)
    expect(levelsOf(g)).toEqual([1, 2, 3])
    for (const r of m.regions) {
      expect(r.cells.length).toBeGreaterThanOrEqual(6)
      expect(r.cells.length).toBeLessThanOrEqual(8)
      expect(r.named).toBe(false)
    }
    const [r1, r2, r3] = m.regions as [(typeof m.regions)[0], (typeof m.regions)[0], (typeof m.regions)[0]]
    expect(r3.parentCellId).toBeUndefined()
    expect(r3.cells.some((c) => c.id === r2.parentCellId)).toBe(true)
    expect(r2.cells.some((c) => c.id === r1.parentCellId)).toBe(true)
    expect(r1.cells.some((c) => c.id === m.locationCellId)).toBe(true)
    // 下级区域的名字取自它在上级里对应的格子
    expect(r2.name).toBe(r3.cells.find((c) => c.id === r2.parentCellId)!.name)
    expect(isPlaceholderName(r3.name)).toBe(true)
    expect(isPlaceholderName(r1.cells[0]!.name)).toBe(true)
    expect(r1.cells[0]!.name).toBe('无名之地·一')
  })

  it('同种子同结果，不同种子不同；不动随机数状态', () => {
    const a = startAt(realmAt('lianti'), 's1')
    expect(startAt(realmAt('lianti'), 's1').map).toEqual(a.map)
    expect(startAt(realmAt('lianti'), 's2').map).not.toEqual(a.map)
    expect(a.rng).toBe(newGame('s1').rng)
  })

  it('其他境界：天人境（4）建 4、5、6 级，创世（16）只有一级', () => {
    expect(levelsOf(startAt(realmAt('tianren')))).toEqual([4, 5, 6])
    expect(levelsOf(startAt(realmAt('chuangshi')))).toEqual([16])
  })

  it('可序列化', () => {
    const g = startAt(realmAt('lianti'))
    expect(JSON.parse(JSON.stringify(g)).map).toEqual(g.map)
  })

  it('currentLocation、locationChain、locationLabel', () => {
    const g = settle(startAt(realmAt('lianti')), 'X')
    const here = currentLocation(g)!
    expect(here.region.level).toBe(1)
    const chain = locationChain(g)
    expect(chain.map((c) => c.region.level)).toEqual([1, 2, 3])
    expect(chain[0]!.cell.id).toBe(here.cell.id)
    expect(locationLabel(g)).toBe(`${here.region.name} · ${here.cell.name}`)
    expect(locationTerrainText(g)).toBe(`${here.cell.name}（${here.cell.terrain}）`)
    expect(currentLocation(newGame('z'))).toBeNull()
    expect(locationTerrainText(newGame('z'))).toBeUndefined()
  })
})

describe('mapTasks', () => {
  it('开局：没有地图时先建骨架，任务是从大到小的三个命名任务', () => {
    const r = mapTasks(withRealm(newGame('t1'), realmAt('lianti')))
    expect(levelsOf(r.game)).toEqual([1, 2, 3])
    expect(r.tasks).toHaveLength(3)
    expect(r.tasks.map((t) => (t.kind === 'name' ? [t.level, t.mode] : null))).toEqual([
      [3, 'world'],
      [2, 'children'],
      [1, 'children'],
    ])
  })

  it('命名做完后没有任务；每做完一个，下一个任务的上级名字已是真名', () => {
    const g = settle(startAt(realmAt('lianti')), 'A')
    expect(mapTasks(g).tasks).toEqual([])
    const m = mapOf(g)
    expect(m.regions.every((r) => r.named)).toBe(true)
    const [r1, r2, r3] = m.regions
    expect(r3!.name).toBe('A0域')
    expect(r2!.name).toBe(r3!.cells.find((c) => c.id === r2!.parentCellId)!.name)
    expect(r1!.name).toBe(r2!.cells.find((c) => c.id === r1!.parentCellId)!.name)
    expect(m.regions.flatMap((r) => r.cells).every((c) => !isPlaceholderName(c.name))).toBe(true)
  })

  it('突破（炼体 → 星辰）：同步删掉最低一级，主角站到上一级对应的格子，缺高一级', () => {
    const g0 = settle(startAt(realmAt('lianti')), 'B')
    const r1 = mapOf(g0).regions[0]!
    const seat = r1.parentCellId!
    const r = mapTasks(withRealm(g0, realmAt('xingchen')))
    expect(levelsOf(r.game)).toEqual([2, 3])
    expect(mapOf(r.game).locationCellId).toBe(seat)
    expect(currentLocation(r.game)!.region.level).toBe(2)
    expect(r.tasks).toEqual([{ kind: 'parent', level: 4 }])
  })

  it('向外扩展：原来最大的区域成为新区域里正好一个格子，其余是 siblings', () => {
    const g0 = settle(startAt(realmAt('lianti')), 'B')
    const oldTop = mapOf(g0).regions[2]!
    const g1 = mapTasks(withRealm(g0, realmAt('xingchen'))).game
    const req = planMapTask(g1, { kind: 'parent', level: 4 })
    expect(req.promptFile).toBe('region-parent.md')
    expect(req.shape.kind).toBe('parent')
    const ai = fakeAi(req.shape, 'P') as ReturnType<typeof fakeAi> & { siblings: unknown[] }
    const g2 = applyParent(g1, 4, ai as never)
    expect(levelsOf(g2)).toEqual([2, 3, 4])
    const [, r3, r4] = mapOf(g2).regions as [unknown, (typeof oldTop), (typeof oldTop)]
    const seat = r4.cells.filter((c) => c.id === r3.parentCellId)
    expect(seat).toHaveLength(1)
    expect(seat[0]!.name).toBe(oldTop.name)
    expect(r4.cells).toHaveLength(ai.siblings.length + 1)
    expect(r4.name).toBe('P域')
    expect(r4.named).toBe(true)
    expect(r4.cells.filter((c) => c.id !== r3.parentCellId).map((c) => c.name)).toEqual((ai.siblings as { name: string }[]).map((s) => s.name))
    expect(mapTasks(g2).tasks).toEqual([])
  })

  it('AI 失败：向外扩展用占位名、named 为 false，以后可以按 parent 模式重试，原区域所在的格子不变', () => {
    const g0 = settle(startAt(realmAt('lianti')), 'B')
    const oldTop = mapOf(g0).regions[2]!
    const g1 = mapTasks(withRealm(g0, realmAt('xingchen'))).game
    const g2 = applyParent(g1, 4)
    const r4 = mapOf(g2).regions[2]!
    expect(r4.named).toBe(false)
    expect(isPlaceholderName(r4.name)).toBe(true)
    const t = mapTasks(g2).tasks
    expect(t).toEqual([{ kind: 'name', regionId: r4.id, level: 4, mode: 'parent' }])
    const g3 = runTask(g2, t[0]!, 'R')
    const r4b = mapOf(g3).regions[2]!
    expect(r4b.named).toBe(true)
    expect(r4b.name).toBe('R域')
    expect(r4b.cells.find((c) => c.id === mapOf(g3).regions[1]!.parentCellId)!.name).toBe(oldTop.name)
    expect(mapTasks(g3).tasks).toEqual([])
  })

  it('不给 AI 结果时命名什么都不变', () => {
    const g = startAt(realmAt('lianti'))
    expect(applyNames(g, mapOf(g).regions[2]!.id)).toBe(g)
  })

  it('道境身死回到神境初期：删掉多余的最高一级，缺低一级，细分当前所在的格子', () => {
    const g0 = settle(startAt(DAO), 'D')
    expect(levelsOf(g0)).toEqual([13, 14, 15])
    const here = currentLocation(g0)!.cell
    const g1 = withRealm(g0, realmAt('shen'))
    const r = mapTasks(g1)
    expect(levelsOf(r.game)).toEqual([13, 14])
    expect(r.tasks).toEqual([{ kind: 'children', level: 12 }])
    const req = planMapTask(r.game, r.tasks[0]!)
    expect(req.promptFile).toBe('region-children.md')
    expect(req.vars.region).toBe(here.name)
    const g2 = runTask(r.game, r.tasks[0]!, 'C')
    expect(levelsOf(g2)).toEqual([12, 13, 14])
    const r12 = mapOf(g2).regions[0]!
    expect(r12.parentCellId).toBe(here.id)
    expect(r12.name).toBe(here.name)
    expect(r12.named).toBe(true)
    expect(r12.cells.some((c) => c.id === mapOf(g2).locationCellId)).toBe(true)
    expect(mapTasks(g2).tasks).toEqual([])
  })

  it('细分的 AI 失败用占位名，命名任务是 children 模式', () => {
    const g0 = settle(startAt(DAO), 'D')
    const r = mapTasks(withRealm(g0, realmAt('shen')))
    const g2 = applyChildren(r.game, 12)
    const r12 = mapOf(g2).regions[0]!
    expect(r12.named).toBe(false)
    expect(mapTasks(g2).tasks).toEqual([{ kind: 'name', regionId: r12.id, level: 12, mode: 'children' }])
  })

  it('境界没变、地图完整时 mapTasks 原样返回', () => {
    const g = settle(startAt(realmAt('lianti')))
    const r = mapTasks(g)
    expect(r.game).toBe(g)
    expect(r.tasks).toEqual([])
  })

  it('等级不连续、重复扩展会报错', () => {
    const g = settle(startAt(realmAt('lianti')))
    expect(() => applyParent(g, 5)).toThrow()
    expect(() => applyChildren(g, 1)).toThrow()
    expect(() => applyNames(g, 'nope', fakeAi({ kind: 'cells', count: 1 }, 'x'))).toThrow()
  })

  it('AI 结果个数不对会报错', () => {
    const g = startAt(realmAt('lianti'))
    const top = mapOf(g).regions[2]!
    expect(() => applyNames(g, top.id, fakeAi({ kind: 'world', count: top.cells.length + 1 }, 'x'))).toThrow()
  })
})

describe('planMapTask：提示词变量齐全，输出名与提示词一致', () => {
  const sources = { 'world.md': worldMd, 'region-children.md': regionChildrenMd, 'region-parent.md': regionParentMd }
  const load = (name: keyof typeof sources) => parsePrompt(sources[name])

  it('三份提示词的 output 名对应 schema', () => {
    expect(load('world.md').meta.output).toBe('worldSchema')
    expect(load('region-children.md').meta.output).toBe('cellsSchema')
    expect(load('region-parent.md').meta.output).toBe('parentSchema')
  })

  it('开局、突破、回档三种任务都把提示词里的变量填满', () => {
    const g0 = startAt(realmAt('lianti'))
    const cases: [GameState, MapTask][] = []
    const top = mapOf(g0).regions[2]!
    const mid = mapOf(g0).regions[1]!
    cases.push([g0, { kind: 'name', regionId: top.id, level: 3, mode: 'world' }])
    cases.push([g0, { kind: 'name', regionId: mid.id, level: 2, mode: 'children' }])
    const g1 = mapTasks(withRealm(settle(g0), realmAt('xingchen'))).game
    cases.push([g1, { kind: 'parent', level: 4 }])
    const g2 = mapTasks(withRealm(settle(startAt(DAO)), realmAt('shen'))).game
    cases.push([g2, { kind: 'children', level: 12 }])
    const g3 = applyParent(g1, 4)
    cases.push([g3, { kind: 'name', regionId: mapOf(g3).regions[2]!.id, level: 4, mode: 'parent' }])

    for (const [g, task] of cases) {
      const req = planMapTask(g, task)
      const vars = extractVars(load(req.promptFile).body)
      for (const v of vars) expect(req.vars[v], `${req.promptFile} 缺变量 ${v}`).toBeTruthy()
      // 地形灵感：一行一个，和要求的个数一致
      const n = req.shape.kind === 'parent' ? req.shape.siblingCount : req.shape.count
      expect(req.vars.cellTerrains!.split('\n')).toHaveLength(n)
    }
  })

  it('各级尺度名进了提示词', () => {
    const g = startAt(realmAt('lianti'))
    const top = mapOf(g).regions[2]!
    const req = planMapTask(g, { kind: 'name', regionId: top.id, level: 3, mode: 'world' })
    expect(req.vars.scale).toBe('州府')
    expect(req.vars.childScale).toBe('郡县')
    expect(MAP_INSPIRATIONS).toContain(req.vars.inspiration)
  })

  it('按实际个数校验数组长度', () => {
    const cell = { name: '甲', terrain: '山', description: '乙' }
    expect(worldSchemaFor(2).safeParse({ region: cell, cells: [cell, cell] }).success).toBe(true)
    expect(worldSchemaFor(3).safeParse({ region: cell, cells: [cell, cell] }).success).toBe(false)
    expect(cellsSchemaFor(2).safeParse({ cells: [cell] }).success).toBe(false)
    expect(parentSchemaFor(1).safeParse({ parent: cell, siblings: [cell] }).success).toBe(true)
    expect(parentSchemaFor(2).safeParse({ parent: cell, siblings: [cell] }).success).toBe(false)
    expect(mapSchemaFor({ kind: 'cells', count: 1 }).safeParse({ cells: [cell] }).success).toBe(true)
  })
})

describe('travelTo', () => {
  const g = settle(startAt(realmAt('lianti')))
  const here = currentLocation(g)!
  const other = here.region.cells.find((c) => c.id !== here.cell.id)!

  it('去 R_o 里的其他格子：位置更新、花路程年数、不变随机数、事件写「你动身前往」和游历所得', () => {
    const r = travelTo(g, other.id)
    const info = travelEstimate(g, other.id)
    expect(mapOf(r.game).locationCellId).toBe(other.id)
    expect(r.game.time.year).toBe(g.time.year + info.years)
    expect(r.game.rng).toBe(g.rng)
    expect(r.events[0]).toEqual({ kind: 'narration', text: `你动身前往${other.name}，路途约 ${info.years} 年` })
    expect(r.events[1]!.text).toMatch(/^一路游历，修为 \+/)
    expect(g.map!.locationCellId).toBe(here.cell.id)
  })

  it('游历按路程年数修炼挂载的功法（不影响保底经验）；没挂载的不修炼', () => {
    const t = {
      id: 't1', name: '青木诀', kind: '心法', description: '吐纳', grade: 'lianti', type: 'passive' as const, effect: 'combatWin' as const,
      compatibility: 1, level: 0 as const, exp: 0, mounted: true, obtainedYear: 0,
    }
    const info = travelEstimate(g, other.id)
    const bare = travelTo(g, other.id)
    const trained = travelTo({ ...g, techniques: [t] }, other.id)
    expect(trained.game.realm).toEqual(bare.game.realm)
    expect(trained.game.time).toEqual(bare.game.time)
    const after = trained.game.techniques[0]!
    // 成功率 100%：每年 +1 经验，入门需 10 点
    expect(after.level * 100 + after.exp).toBe(info.years >= 10 ? 100 + (info.years - 10) : info.years)
    expect(trained.events.some((e) => e.text.includes('《青木诀》参悟有得'))).toBe(true)
    const idle = travelTo({ ...g, techniques: [{ ...t, mounted: false }] }, other.id)
    expect(idle.game.techniques[0]).toMatchObject({ level: 0, exp: 0 })
  })

  it('不能去当前所在的格子、上级区域的格子、不存在的格子', () => {
    expect(() => travelTo(g, here.cell.id)).toThrow('已经在这里')
    const upper = mapOf(g).regions[1]!.cells[0]!
    expect(() => travelTo(g, upper.id)).toThrow('当前区域')
    expect(() => travelTo(g, 'nope')).toThrow()
  })

  it('没有地图、已坐化不能游历', () => {
    expect(() => travelTo(newGame('x'), 'a')).toThrow('还没有地图')
    expect(() => travelTo({ ...g, status: 'dead' }, other.id)).toThrow('坐化')
  })

  it('突破后只能去新的 R_o（星辰境的乡野之上一级）里的格子', () => {
    const g2 = mapTasks(withRealm(g, realmAt('xingchen'))).game
    const here2 = currentLocation(g2)!
    expect(here2.region.level).toBe(2)
    const old = mapOf(g).regions[0]!.cells[0]!
    expect(() => travelTo(g2, old.id)).toThrow()
    const other2 = here2.region.cells.find((c) => c.id !== here2.cell.id)!
    expect(mapOf(travelTo(g2, other2.id).game).locationCellId).toBe(other2.id)
  })
})

describe('游历路程与保底经验', () => {
  const g = settle(startAt(realmAt('lianti')))
  const here = currentLocation(g)!
  const cells = here.region.cells
  const neighbor = cells.find((c) => c.id === here.cell.neighbors[0])!
  const far = cells.filter((c) => c.id !== here.cell.id).sort((a, b) => hopsBetween(here.region, here.cell.id, b.id) - hopsBetween(here.region, here.cell.id, a.id))[0]!

  it('跳数：自己 0、相邻 1、对称、不超过格子数', () => {
    expect(hopsBetween(here.region, here.cell.id, here.cell.id)).toBe(0)
    expect(hopsBetween(here.region, here.cell.id, neighbor.id)).toBe(1)
    for (const a of cells) {
      for (const b of cells) {
        const h = hopsBetween(here.region, a.id, b.id)
        expect(h).toBe(hopsBetween(here.region, b.id, a.id))
        expect(h).toBeLessThan(cells.length)
        if (a.id !== b.id) expect(h).toBeGreaterThanOrEqual(1)
      }
    }
  })

  it('每格年数按大境界查表：1–5 是 1，6–11 是 2，12–16 是 3', () => {
    const at = (id: string) => travelYearsPerHop(withRealm(newGame('y'), realmAt(id)))
    expect(at('lianti')).toBe(1)
    expect(at('rongtian')).toBe(1)
    expect(at('huatian')).toBe(2)
    expect(at('jiashen')).toBe(2)
    expect(at('shen')).toBe(3)
    expect(at('chuangshi')).toBe(3)
  })

  it('年数 = 跳数 × 每格年数；路上时间照这个走', () => {
    const info = travelEstimate(g, far.id)
    expect(info.hops).toBe(hopsBetween(here.region, here.cell.id, far.id))
    expect(info.years).toBe(info.hops * 1)
    expect(travelTo(g, far.id).game.time.year).toBe(g.time.year + info.years)
    const g2 = settle(startAt(realmAt('huatian')))
    const far2 = currentLocation(g2)!
    const t = far2.region.cells.find((c) => c.id !== far2.cell.id)!
    expect(travelEstimate(g2, t.id).years).toBe(travelEstimate(g2, t.id).hops * 2)
  })

  it('保底经验是打坐速度的一半：炼体每年 25', () => {
    const r = travelTo(g, neighbor.id)
    expect(r.game.realm.cultivation).toBe(25)
    expect(r.events[1]!.text).toBe('一路游历，修为 +25')
    expect(travelEstimate(g, neighbor.id).exp).toBe(25)
  })

  it('经验最多涨到临破线，到线后给出提示；已经临破的不再涨但时间照花', () => {
    const near = withRealm(g, { ...g.realm, cultivation: 50 })
    const r = travelTo(near, neighbor.id)
    expect(r.game.realm.cultivation).toBe(60)
    expect(r.events[1]!.text).toBe('一路游历，修为 +10，已至临破')
    const verge = withRealm(g, { ...g.realm, cultivation: 60 })
    const r2 = travelTo(verge, neighbor.id)
    expect(r2.game.realm.cultivation).toBe(60)
    expect(r2.game.time.year).toBe(g.time.year + 1)
    expect(r2.events[1]!.text).toBe('游历见闻虽多，修为已至临破，未能再进')
    expect(travelEstimate(verge, neighbor.id).exp).toBe(0)
  })

  it('路上寿元耗尽会坐化，坐化后不再掷事件', () => {
    const old = { ...g, time: { ...g.time, year: 83 } } // 99 岁，寿元 100
    const r = travelTo(old, neighbor.id)
    expect(r.game.status).toBe('dead')
    expect(r.events.some((e) => e.text.includes('寿元耗尽'))).toBe(true)
    expect(rollTravelEvent(r.game).event).toBeNull()
  })

  it('道境步时在路上超限：身死回档神境初期，不记游历所得', () => {
    const d = settle(startAt(DAO))
    const dd: GameState = { ...d, daoStepStartYear: d.time.year + 3 - 1_000_000 }
    const target = currentLocation(dd)!.region.cells.find((c) => c.id === currentLocation(dd)!.cell.neighbors[0])!
    const r = travelTo(dd, target.id)
    expect(r.game.realm.realmId).toBe('shen')
    expect(r.events.some((e) => e.text.includes('回到神境初期'))).toBe(true)
    expect(r.events.some((e) => e.text.includes('一路游历'))).toBe(false)
  })

  it('轮回境及以上打坐速度为 0：花时间但没有保底经验', () => {
    const l = settle(startAt(realmAt('lunhui')))
    const h = currentLocation(l)!
    const t = h.region.cells.find((c) => c.id === h.cell.neighbors[0])!
    const r = travelTo(l, t.id)
    expect(r.game.time.year).toBe(l.time.year + 2)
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

describe('旧存档迁移', () => {
  const { map: _ignored, ...old } = { ...newGame('mig'), map: undefined }
  void _ignored

  it('没有 map 的旧存档仍然没有（进入游戏后触发天地初开）', () => {
    const up = upgradeSavedGame(old)
    expect('map' in up).toBe(false)
    expect(mapTasks(up).tasks.length).toBe(3)
  })

  it('有效的 map 原样保留，结构坏了的丢掉', () => {
    const g = settle(startAt(realmAt('lianti')))
    expect(upgradeSavedGame(g).map).toEqual(g.map)
    expect('map' in upgradeSavedGame({ ...old, map: { regions: [], locationCellId: 'x' } } as never)).toBe(false)
    expect('map' in upgradeSavedGame({ ...old, map: { ...g.map!, locationCellId: 'nope' } } as never)).toBe(false)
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
    expect(Object.values(mapModule.prompts ?? {}).sort()).toEqual(['region-children.md', 'region-parent.md', 'world.md'])
  })
})
