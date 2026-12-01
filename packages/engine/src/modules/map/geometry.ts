// 地图几何：纯函数，种子随机数。
// 每个区域用自己的局部坐标系 [0, MAP_SIZE]²：格子种子点 → 最小间距的拒绝采样 → Lloyd 松弛 → d3-delaunay 生成 Voronoi。
import { Delaunay } from 'd3-delaunay'
import { hashSeed, nextRandom } from '../../random'

/** 局部坐标系边长 */
export const MAP_SIZE = 1000
/** 种子点离边界的最小距离 */
const MARGIN = 50
/** Lloyd 松弛次数 */
export const LLOYD_ITERATIONS = 2
/** 每个种子点最多尝试的候选点数 */
const MAX_TRIES = 120

export type Point = [number, number]

export interface CellGeometry {
  center: Point
  /** 多边形顶点（不重复首点），都在 [0, MAP_SIZE]² 内 */
  polygon: Point[]
  /** 相邻格子的下标（Delaunay 邻接，对称） */
  neighbors: number[]
}

const round1 = (v: number) => Math.round(v * 10) / 10
const clamp = (v: number) => Math.min(MAP_SIZE, Math.max(0, v))
const fix = (v: number) => round1(clamp(v))

/** 最小间距的拒绝采样：每个点试若干次候选，都不满足就取离已有点最远的那个 */
export function samplePoints(count: number, rngState: number): { points: Point[]; rng: number } {
  let rng = rngState
  const minDist = Math.sqrt((MAP_SIZE * MAP_SIZE) / count) * 0.62
  const points: Point[] = []
  const span = MAP_SIZE - MARGIN * 2
  for (let i = 0; i < count; i++) {
    let best: Point | null = null
    let bestDist = -1
    for (let t = 0; t < MAX_TRIES; t++) {
      const [vx, r1] = nextRandom(rng)
      const [vy, r2] = nextRandom(r1)
      rng = r2
      const p: Point = [MARGIN + vx * span, MARGIN + vy * span]
      const d = points.length === 0 ? Infinity : Math.min(...points.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])))
      if (d >= minDist) {
        best = p
        break
      }
      if (d > bestDist) {
        bestDist = d
        best = p
      }
    }
    points.push(best!)
  }
  return { points, rng }
}

/** 多边形质心（首尾不重复）；面积为 0 时取顶点平均 */
export function centroid(poly: readonly Point[]): Point {
  let a = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i]!
    const [x1, y1] = poly[(i + 1) % poly.length]!
    const f = x0 * y1 - x1 * y0
    a += f
    cx += (x0 + x1) * f
    cy += (y0 + y1) * f
  }
  if (Math.abs(a) < 1e-9) {
    const n = poly.length || 1
    return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n]
  }
  return [cx / (3 * a), cy / (3 * a)]
}

function voronoiOf(points: readonly Point[]) {
  const delaunay = Delaunay.from(points as Point[])
  return { delaunay, voronoi: delaunay.voronoi([0, 0, MAP_SIZE, MAP_SIZE]) }
}

/** 取第 i 个格子的多边形（去掉 d3 重复的首点）；取不到返回 null */
function polygonOf(voronoi: ReturnType<typeof voronoiOf>['voronoi'], i: number): Point[] | null {
  const poly = voronoi.cellPolygon(i)
  if (!poly || poly.length < 4) return null
  return poly.slice(0, -1).map(([x, y]) => [x!, y!] as Point)
}

/**
 * 生成一个区域的几何：同一个 seedKey 和 count 得到同样的结果。
 * count 必须是不小于 3 的整数（Voronoi 至少要三个点才有意义）。
 */
export function generateGeometry(seedKey: string, count: number): CellGeometry[] {
  if (!Number.isInteger(count) || count < 3) throw new Error('格子数必须是不小于 3 的整数')
  let points = samplePoints(count, hashSeed(`${seedKey}|points`)).points

  for (let k = 0; k < LLOYD_ITERATIONS; k++) {
    const { voronoi } = voronoiOf(points)
    points = points.map((p, i) => {
      const poly = polygonOf(voronoi, i)
      return poly ? centroid(poly) : p
    })
  }

  const { delaunay, voronoi } = voronoiOf(points)
  return points.map((p, i): CellGeometry => {
    const poly = polygonOf(voronoi, i)
    if (!poly) throw new Error('地图几何生成失败：格子多边形为空')
    return {
      center: [fix(p[0]), fix(p[1])],
      polygon: poly.map(([x, y]) => [fix(x), fix(y)] as Point),
      neighbors: [...delaunay.neighbors(i)].sort((a, b) => a - b),
    }
  })
}
