// 模块链图的三种布局：放射（默认，入口居中、按圈向外铺开）、分层（自上而下）、自由（纯力导向）。
// 只放参数和自定义力，不依赖 React；力的写法与 d3-force-3d 一致（force(alpha) + force.initialize(nodes)）。
import type { NodeObject } from '3d-force-graph'
import type { ModuleLink, ModuleNode } from './data'
import { radiusOf } from './scene'

export type GNode = NodeObject & ModuleNode
export type LayoutKind = 'radial' | 'layered' | 'free'
export type Orient = 'landscape' | 'portrait'

export const LAYOUT_KINDS: LayoutKind[] = ['radial', 'layered', 'free']
export const LAYOUT_LABEL: Record<LayoutKind, string> = { radial: '放射', layered: '分层', free: '自由' }

/** 宽高比小于这个值按竖屏参数 */
export const PORTRAIT_ASPECT = 0.85
export const orientOf = (w: number, h: number): Orient => (w / Math.max(1, h) < PORTRAIT_ASPECT ? 'portrait' : 'landscape')

export interface LayoutParams {
  /** 默认镜头仰角（度），OrbitControls 限制在 5°–85° */
  elevation: number
  /** 斥力（负数）、连线长度 */
  charge: number
  linkDistance: number
  /** 防碰撞：两颗星的最小间距 = 半径和 + gap；两个都是子项时用 subGap（子项名字全景时不显示） */
  gap: number
  subGap: number
  /** 把节点往某个平面拉的强度：放射拉向 y=0（星系盘），分层 / 自由拉向 z=0；flattenAxis 可改轴（竖屏自由布局压 x，让图竖着长） */
  flatten: number
  flattenAxis?: 'x' | 'y' | 'z'
  /** 分层：层间距；竖屏按宽高比自适应 = clamp(levelK / 宽高比, levelDistance, levelMax) */
  levelDistance?: number
  levelK?: number
  levelMax?: number
  /** 分层：同层（横屏）/ 画面上（竖屏）让开的距离，子项乘 subScale；sepZ 为 0 时只看 x */
  sepX?: number
  sepZ?: number
  subScale?: number
  /** 放射：每一圈的半径步长、把节点拉回所在圈的强度、连线力强度（调弱，让圈层力主导） */
  ringR?: number
  ringStrength?: number
  /** 放射：拉向播种位置的锚点强度 */
  anchorStrength?: number
  /** 放射：圈在 z 方向（斜俯视下是画面竖直方向）的拉伸倍数，竖屏拉成竖长的椭圆以填满画面 */
  ringAspect?: number
  linkStrength?: number
}

/**
 * 三种布局 × 横竖屏的参数。间距按旧版（层距 64、斥力 −260、留白 30）放大约 1.8–2 倍；
 * 防碰撞留白把模块名字的宽度算进去（全景下 1px ≈ 1.5 世界单位，五六个字的名字半宽约 60–70）。
 */
export const LAYOUT_PARAMS: Record<LayoutKind, Record<Orient, LayoutParams>> = {
  radial: {
    landscape: { elevation: 40, charge: -380, linkDistance: 120, gap: 70, subGap: 28, flatten: 0, ringR: 165, ringStrength: 0.3, anchorStrength: 0.08, linkStrength: 0.12 },
    portrait: { elevation: 64, charge: -320, linkDistance: 120, gap: 62, subGap: 26, flatten: 0, ringR: 150, ringStrength: 0.3, anchorStrength: 0.08, ringAspect: 1.6, linkStrength: 0.12 },
  },
  layered: {
    landscape: { elevation: 18, charge: -520, linkDistance: 140, gap: 60, subGap: 24, flatten: 0.25, levelDistance: 120, sepX: 165, sepZ: 0, subScale: 0.55 },
    portrait: {
      elevation: 40,
      charge: -320,
      linkDistance: 140,
      gap: 46,
      subGap: 20,
      flatten: 0.02,
      levelDistance: 190,
      levelK: 125,
      levelMax: 460,
      sepX: 125,
      sepZ: 100,
      subScale: 0.6,
    },
  },
  free: {
    landscape: { elevation: 25, charge: -620, linkDistance: 150, gap: 70, subGap: 26, flatten: 0.12 },
    portrait: { elevation: 40, charge: -480, linkDistance: 150, gap: 60, subGap: 24, flatten: 0.06, flattenAxis: 'x' },
  },
}

/** 分层布局当前视口下的层间距 */
export function levelDistanceOf(p: LayoutParams, aspect: number): number {
  const base = p.levelDistance ?? 120
  if (p.levelK === undefined) return base
  return Math.round(Math.min(p.levelMax ?? base * 2, Math.max(base, p.levelK / Math.max(0.1, aspect))))
}

/** 防碰撞力：两星间距小于半径和加留白时互相推开（子项之间留白小一些，让子项围着父节点散开成扇形） */
export function collideForce(gap: number, subGap: number) {
  let nodes: GNode[] = []
  const force = () => {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]!
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j]!
        const dx = (b.x ?? 0) - (a.x ?? 0)
        const dy = (b.y ?? 0) - (a.y ?? 0)
        const dz = (b.z ?? 0) - (a.z ?? 0)
        const d2 = dx * dx + dy * dy + dz * dz
        const min = radiusOf(a) + radiusOf(b) + (a.layer === 'sub' && b.layer === 'sub' ? subGap : gap)
        if (d2 >= min * min) continue
        const d = Math.sqrt(d2) || 1e-6
        const k = ((min - d) / d) * 0.5
        a.vx = (a.vx ?? 0) - dx * k
        a.vy = (a.vy ?? 0) - dy * k
        a.vz = (a.vz ?? 0) - dz * k
        b.vx = (b.vx ?? 0) + dx * k
        b.vy = (b.vy ?? 0) + dy * k
        b.vz = (b.vz ?? 0) + dz * k
      }
    }
  }
  force.initialize = (n: GNode[]) => {
    nodes = n
  }
  return force
}

/** 把节点往某个坐标平面拉（axis 坐标拉向 0），限制这一方向的纵深 */
export function flattenForce(axis: 'x' | 'y' | 'z', strength: number) {
  let nodes: GNode[] = []
  const v = axis === 'x' ? 'vx' : axis === 'y' ? 'vy' : 'vz'
  const force = (alpha: number) => {
    for (const n of nodes) n[v] = (n[v] ?? 0) - (n[axis] ?? 0) * strength * alpha
  }
  force.initialize = (n: GNode[]) => {
    nodes = n
  }
  return force
}

/**
 * 分层布局专用（dag 固定了 fy 的节点才起作用）：让节点在默认视角的画面上互相让开。
 * sepZ 为 0（横屏）：只管同一层，同层节点在 x 方向至少相隔 sepX；
 * sepZ 大于 0（竖屏）：所有节点两两按「默认斜俯视角下的画面坐标」检查——横向 = x，纵向 = y·cos仰角 − z·sin仰角，
 * 落在 sepX × sepZ 的椭圆里就沿 x、z 推开（y 由分层固定）。涉及子项的一对，间距乘 subScale。
 */
export function levelSpread(sepX: number, sepZ: number, subScale: number, elevationDeg: number) {
  let nodes: GNode[] = []
  const sin = Math.sin((elevationDeg * Math.PI) / 180)
  const cos = Math.cos((elevationDeg * Math.PI) / 180)
  const force = () => {
    const dag = nodes.filter((n) => n.fy !== undefined && n.fy !== null)
    for (let i = 0; i < dag.length; i++) {
      const a = dag[i]!
      for (let j = i + 1; j < dag.length; j++) {
        const b = dag[j]!
        const k = a.layer === 'sub' || b.layer === 'sub' ? subScale : 1
        const sx = sepX * k
        const dx = (b.x ?? 0) - (a.x ?? 0)
        if (sepZ <= 0) {
          if (Math.round(a.fy!) !== Math.round(b.fy!) || Math.abs(dx) >= sx) continue
          const push = ((sx - Math.abs(dx)) / 2) * 0.5 * (dx === 0 ? (i % 2 ? 1 : -1) : Math.sign(dx))
          a.vx = (a.vx ?? 0) - push
          b.vx = (b.vx ?? 0) + push
          continue
        }
        const sy = sepZ * k
        const dsy = ((b.y ?? 0) - (a.y ?? 0)) * cos - ((b.z ?? 0) - (a.z ?? 0)) * sin
        let nx = dx / sx
        let ny = dsy / sy
        const d = Math.hypot(nx, ny)
        if (d >= 1) continue
        if (d < 1e-6) {
          nx = i % 2 ? 1 : -1
          ny = 0
        } else {
          nx /= d
          ny /= d
        }
        const m = ((1 - d) / 2) * 0.5
        a.vx = (a.vx ?? 0) - nx * sx * m
        b.vx = (b.vx ?? 0) + nx * sx * m
        // 画面纵向要拉开 ny·sy·m：只能动 z（画面纵向随 z 增大而下移）
        const dz = (ny * sy * m) / Math.max(0.2, sin)
        a.vz = (a.vz ?? 0) + dz
        b.vz = (b.vz ?? 0) - dz
      }
    }
  }
  force.initialize = (n: GNode[]) => {
    nodes = n
  }
  return force
}

/**
 * 放射布局的圈号（乘 ringR 就是半径）：入口「游历 · 赶路」0，事件表 0.6（贴近中心，免得把整圈拉偏），各事件 2，
 * 子项在父节点外一圈，基础层 3.7，支撑层 4.5（错开子项那一圈，不挤在同一个圆上）。
 */
export function radialRings(nodes: ModuleNode[], links: ModuleLink[]): Map<string, number> {
  const ids = new Set(nodes.map((n) => n.id))
  const incoming = new Set(links.filter((l) => ids.has(l.source) && ids.has(l.target)).map((l) => l.target))
  const rings = new Map<string, number>()
  for (const n of nodes) {
    if (n.layer === 'entry') rings.set(n.id, incoming.has(n.id) ? 0.6 : 0)
    else if (n.layer === 'event') rings.set(n.id, 2)
    else if (n.layer === 'base') rings.set(n.id, 3.7)
    else if (n.layer === 'support') rings.set(n.id, 4.5)
  }
  for (const n of nodes) {
    if (n.layer !== 'sub') continue
    const parent = parentOf(n.id, nodes, links)
    rings.set(n.id, (parent ? (rings.get(parent) ?? 2) : 2) + 1)
  }
  return rings
}

/** 子项的父节点：指向它的第一条来自非子项的连线的起点 */
function parentOf(id: string, nodes: ModuleNode[], links: ModuleLink[]): string | undefined {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  return links.find((l) => l.target === id && byId.has(l.source) && byId.get(l.source)!.layer !== 'sub')?.source
}

/** 由 id 得到稳定的 0–1 随机数 */
function hash01(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return ((h >>> 0) % 10000) / 10000
}

/**
 * 放射布局的初始摆放（之后由力细调）：各事件在第二圈均匀分布，子项按父节点的方向排成扇形，
 * 基础层、支撑层放在与它们相连节点的平均方向上；y 给一点起伏，铺开后不是一个死平面。
 * 预先摆好可以避免随机初始位置把子项缠到另一侧，每次打开结果也稳定。
 */
export function seedRadial(nodes: GNode[], links: ModuleLink[], rings: Map<string, number>, ringR: number, ringAspect = 1): Map<string, Anchor> {
  const angle = new Map<string, number>()
  const byRing = (r: number) => nodes.filter((n) => rings.get(n.id) === r)
  for (const n of byRing(0)) angle.set(n.id, 0)
  byRing(0.6).forEach((n, i, arr) => angle.set(n.id, -Math.PI / 2 + (i * Math.PI * 2) / Math.max(1, arr.length)))
  byRing(2).forEach((n, i, arr) => angle.set(n.id, -Math.PI / 2 + ((i + 0.5) * Math.PI * 2) / Math.max(1, arr.length)))
  // 子项：围着父节点方向排开，弧长间距约 80
  const children = new Map<string, GNode[]>()
  for (const n of nodes) {
    if (n.layer !== 'sub') continue
    const p = parentOf(n.id, nodes, links)
    if (!p) continue
    const arr = children.get(p)
    if (arr) arr.push(n)
    else children.set(p, [n])
  }
  for (const [p, kids] of children) {
    const pa = angle.get(p) ?? 0
    kids.forEach((n, k) => {
      const r = (rings.get(n.id) ?? 3) * ringR
      angle.set(n.id, pa + ((k - (kids.length - 1) / 2) * 80) / r)
    })
  }
  // 基础层、支撑层：与之相连、已摆好的节点的平均方向（圆周平均），没有就均匀分布
  const rest = nodes.filter((n) => !angle.has(n.id))
  rest.forEach((n, i) => {
    let sx = 0
    let sz = 0
    for (const l of links) {
      const other = l.source === n.id ? l.target : l.target === n.id ? l.source : null
      const a = other ? angle.get(other) : undefined
      if (a === undefined || (rings.get(other!) ?? 0) === 0) continue
      sx += Math.cos(a)
      sz += Math.sin(a)
    }
    angle.set(n.id, sx || sz ? Math.atan2(sz, sx) + (hash01(n.id) - 0.5) * 0.3 : (i * Math.PI * 2) / Math.max(1, rest.length))
  })
  const anchors = new Map<string, Anchor>()
  for (const n of nodes) {
    const ring = rings.get(n.id) ?? 2
    const r = ring * ringR
    const a = angle.get(n.id) ?? 0
    // y 起伏：越外圈起伏越大，铺开成有厚度的星系盘，而不是一个死平面
    const anchor = { x: Math.cos(a) * r, y: ring === 0 ? 0 : (hash01(n.id + 'y') - 0.5) * (40 + ring * 22), z: Math.sin(a) * r * ringAspect }
    anchors.set(n.id, anchor)
    n.x = anchor.x
    n.y = anchor.y
    n.z = anchor.z
    n.vx = n.vy = n.vz = 0
    // 圈心固定在原点
    if (ring === 0) {
      n.fx = 0
      n.fy = 0
      n.fz = 0
    }
  }
  return anchors
}

export interface Anchor {
  x: number
  y: number
  z: number
}

/**
 * 放射布局的圈层力：在 x–z 平面里把节点拉回所在圈的半径（圈号 0 拉向中心），
 * 再用弱锚点把节点拉向播种时算好的位置（保住各事件均匀分布、子项扇形的结构），碰撞由防碰撞力消解。
 */
export function ringForce(rings: Map<string, number>, ringR: number, strength: number, anchors: Map<string, Anchor>, anchorStrength: number, ringAspect = 1) {
  let nodes: GNode[] = []
  const force = (alpha: number) => {
    for (const n of nodes) {
      const target = (rings.get(n.id) ?? 2) * ringR
      const x = n.x ?? 0
      const z = n.z ?? 0
      if (target === 0) {
        n.vx = (n.vx ?? 0) - x * strength * alpha
        n.vz = (n.vz ?? 0) - z * strength * alpha
        continue
      }
      // 椭圆圈：在 z 方向压缩 ringAspect 倍的坐标里按圆处理
      const zs = z / ringAspect
      const d = Math.hypot(x, zs) || 1e-3
      const k = ((target - d) / d) * strength * alpha
      n.vx = (n.vx ?? 0) + x * k
      n.vz = (n.vz ?? 0) + zs * k * ringAspect
      const a = anchors.get(n.id)
      if (a) {
        n.vx += (a.x - x) * anchorStrength * alpha
        n.vy = (n.vy ?? 0) + (a.y - (n.y ?? 0)) * anchorStrength * alpha
        n.vz += (a.z - z) * anchorStrength * alpha
      }
    }
  }
  force.initialize = (n: GNode[]) => {
    nodes = n
  }
  return force
}
