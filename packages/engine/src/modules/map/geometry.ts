// 地图几何：纯函数，种子随机数，全部用全局坐标（最高一级区域就是 [0, MAP_SIZE]²）。
// 细分一个格子（凸多边形 P）：在 P 的外接矩形里拒绝采样、只留落在 P 里的种子点 → 用 d3-delaunay 生成 Voronoi（边界取 P 的外接矩形）→
// 每个 Voronoi 格子用 Sutherland–Hodgman 裁剪到 P 里 → Lloyd 松弛（用裁剪后格子的质心当新种子，再来一遍）。
// Voronoi 格子拼满外接矩形，P 在外接矩形里，所以裁剪后的子格子正好拼满 P：不留缝，也不重叠。
import { Delaunay } from 'd3-delaunay'
import { hashSeed, nextRandom } from '../../random'

/** 最高一级区域的边长（全局坐标系是 [0, MAP_SIZE]²） */
export const MAP_SIZE = 1000
/** Lloyd 松弛次数 */
export const LLOYD_ITERATIONS = 2
/** 每个种子点最多尝试的候选点数 */
const MAX_TRIES = 300
const EPS = 1e-9

export type Point = [number, number]

export interface CellGeometry {
  /** 多边形的质心（凸多边形，一定在多边形里），全局坐标 */
  center: Point
  /** 多边形顶点（不重复首点），全局坐标，在父格子里 */
  polygon: Point[]
  /** 相邻格子的下标：和它共用一段正长度的边，对称 */
  neighbors: number[]
}

/** 最高一级区域的形状：[0, MAP_SIZE]² 的正方形 */
export const ROOT_POLYGON: readonly Point[] = [
  [0, 0],
  [MAP_SIZE, 0],
  [MAP_SIZE, MAP_SIZE],
  [0, MAP_SIZE],
]

export const signedArea = (poly: readonly Point[]): number => {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i]!
    const [x1, y1] = poly[(i + 1) % poly.length]!
    a += x0 * y1 - x1 * y0
  }
  return a / 2
}

export const polygonArea = (poly: readonly Point[]): number => Math.abs(signedArea(poly))

/** 多边形质心（首尾不重复，任意绕向）；面积为 0 时取顶点平均 */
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
  if (Math.abs(a) < 1e-12) {
    const n = poly.length || 1
    return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n]
  }
  return [cx / (3 * a), cy / (3 * a)]
}

export function boundsOf(poly: readonly Point[]): { x: number; y: number; w: number; h: number } {
  const xs = poly.map((p) => p[0])
  const ys = poly.map((p) => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

/** 点到有向边 a→b 的带符号距离（逆时针多边形里，内侧为正） */
const edgeSide = (a: Point, b: Point, p: Point): number => {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / len
}

const ccw = (poly: readonly Point[]): Point[] => (signedArea(poly) < 0 ? [...poly].reverse() : [...poly])

/** 点是否在凸多边形里（任意绕向）：离每条边至少 inset 远（inset 为负数时允许超出一点点，用来做带容差的判断） */
export function pointInConvex(poly: readonly Point[], p: Point, inset = 0): boolean {
  const c = ccw(poly)
  for (let i = 0; i < c.length; i++) if (edgeSide(c[i]!, c[(i + 1) % c.length]!, p) < inset) return false
  return true
}

/** 凸多边形 subject 被凸多边形 clip 裁剪（Sutherland–Hodgman）；结果可能为空数组 */
export function clipConvex(subject: readonly Point[], clip: readonly Point[]): Point[] {
  const c = ccw(clip)
  let out: Point[] = [...subject]
  for (let i = 0; i < c.length && out.length > 0; i++) {
    const a = c[i]!
    const b = c[(i + 1) % c.length]!
    const input = out
    out = []
    const inside = (p: Point) => edgeSide(a, b, p) >= -EPS
    const cross = (p: Point, q: Point): Point => {
      const d1 = edgeSide(a, b, p)
      const d2 = edgeSide(a, b, q)
      const t = d1 / (d1 - d2)
      return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]
    }
    let s = input[input.length - 1]!
    for (const e of input) {
      if (inside(e)) {
        if (!inside(s)) out.push(cross(s, e))
        out.push(e)
      } else if (inside(s)) out.push(cross(s, e))
      s = e
    }
  }
  // 去掉相邻的重复点
  const dedup = out.filter((p, i) => {
    const q = out[(i + out.length - 1) % out.length]!
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9
  })
  return dedup.length >= 3 ? dedup : []
}

/** 在凸多边形 P 里拒绝采样 count 个种子点：离边至少 inset、彼此至少 minDist；试不出来就取最合适的候选，保证都在 P 里且互不相同 */
export function samplePointsIn(poly: readonly Point[], count: number, rngState: number): { points: Point[]; rng: number } {
  let rng = rngState
  const bb = boundsOf(poly)
  const area = polygonArea(poly)
  const minDist = Math.sqrt(area / count) * 0.62
  const inset = minDist * 0.25
  const points: Point[] = []
  const nearest = (p: Point) => (points.length === 0 ? Infinity : Math.min(...points.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1]))))
  for (let i = 0; i < count; i++) {
    let best: Point | null = null
    let bestDist = -1
    for (let t = 0; t < MAX_TRIES; t++) {
      const [vx, r1] = nextRandom(rng)
      const [vy, r2] = nextRandom(r1)
      rng = r2
      const p: Point = [bb.x + vx * bb.w, bb.y + vy * bb.h]
      // 前 2/3 的尝试要求离边有一点距离，之后放宽到只要在里面
      if (!pointInConvex(poly, p, t < (MAX_TRIES * 2) / 3 ? inset : 0)) continue
      const d = nearest(p)
      if (d >= minDist) {
        best = p
        bestDist = d
        break
      }
      if (d > bestDist) {
        best = p
        bestDist = d
      }
    }
    if (!best) {
      // 极瘦的多边形：从质心出发，沿微小的偏移找一个不重复的点
      const c = centroid(poly)
      best = c
      for (let k = 1; k < 50 && nearest(best) < 1e-6; k++) best = [c[0] + k * 1e-4 * bb.w, c[1] + k * 1e-4 * bb.h]
      if (!pointInConvex(poly, best)) best = c
    }
    points.push(best)
  }
  return { points, rng }
}

/** 两个多边形共用的边的总长度（共线、重叠的部分） */
export function sharedEdgeLength(a: readonly Point[], b: readonly Point[]): number {
  const TOL = 1e-6
  let total = 0
  for (let i = 0; i < a.length; i++) {
    const a0 = a[i]!
    const a1 = a[(i + 1) % a.length]!
    const la = Math.hypot(a1[0] - a0[0], a1[1] - a0[1])
    if (la < 1e-9) continue
    const ux = (a1[0] - a0[0]) / la
    const uy = (a1[1] - a0[1]) / la
    for (let j = 0; j < b.length; j++) {
      const b0 = b[j]!
      const b1 = b[(j + 1) % b.length]!
      const d0 = Math.abs(ux * (b0[1] - a0[1]) - uy * (b0[0] - a0[0]))
      const d1 = Math.abs(ux * (b1[1] - a0[1]) - uy * (b1[0] - a0[0]))
      if (d0 > TOL || d1 > TOL) continue
      const t0 = ux * (b0[0] - a0[0]) + uy * (b0[1] - a0[1])
      const t1 = ux * (b1[0] - a0[0]) + uy * (b1[1] - a0[1])
      const overlap = Math.min(la, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1))
      if (overlap > 0) total += overlap
    }
  }
  return total
}

/** 把种子点生成的 Voronoi 格子逐个裁剪到 P 里 */
function clippedCells(points: readonly Point[], poly: readonly Point[]): Point[][] {
  const bb = boundsOf(poly)
  const voronoi = Delaunay.from(points as Point[]).voronoi([bb.x, bb.y, bb.x + bb.w, bb.y + bb.h])
  return points.map((_, i) => {
    const cell = voronoi.cellPolygon(i)
    const raw: Point[] = cell ? cell.slice(0, -1).map(([x, y]) => [x!, y!] as Point) : []
    const clipped = clipConvex(raw, poly)
    if (clipped.length < 3) throw new Error('地图几何生成失败：格子被裁空了')
    return clipped
  })
}

/**
 * 把凸多边形 poly 细分成 count 个格子，正好拼满 poly（不留缝，不重叠）。
 * 同一个 seedKey、同样的 poly 和 count 得到同样的结果。count 必须是不小于 2 的整数。
 */
export function subdivide(seedKey: string, poly: readonly Point[], count: number): CellGeometry[] {
  if (!Number.isInteger(count) || count < 2) throw new Error('格子数必须是不小于 2 的整数')
  let points = samplePointsIn(poly, count, hashSeed(`${seedKey}|points`)).points
  for (let k = 0; k < LLOYD_ITERATIONS; k++) points = clippedCells(points, poly).map((c) => centroid(c))
  const polys = clippedCells(points, poly)
  return polys.map((p, i): CellGeometry => ({
    center: centroid(p),
    polygon: p,
    neighbors: polys.flatMap((q, j) => (j !== i && sharedEdgeLength(p, q) > 1e-3 ? [j] : [])),
  }))
}

/** 最高一级区域的几何：把 [0, MAP_SIZE]² 细分成 count 个格子 */
export function generateGeometry(seedKey: string, count: number): CellGeometry[] {
  return subdivide(seedKey, ROOT_POLYGON, count)
}
