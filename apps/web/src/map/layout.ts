// 地图嵌套渲染用的纯函数：把每一级区域放进上一级对应格子的外接矩形里，以及地形的水墨色调。
import type { MapRegion, MapState } from '@cg-game/engine'

export type Pt = [number, number]

/** 区域局部坐标 → 根坐标：x' = k·x + tx，y' = k·y + ty（等比） */
export interface Affine {
  k: number
  tx: number
  ty: number
}

export const IDENTITY: Affine = { k: 1, tx: 0, ty: 0 }

export const applyAffine = (a: Affine, [x, y]: Pt): Pt => [a.k * x + a.tx, a.k * y + a.ty]

/** 区域局部坐标系的边长 */
export const REGION_SIZE = 1000

export interface PlacedRegion {
  region: MapRegion
  /** 局部坐标 → 根坐标（根坐标 = 最大一级区域的局部坐标） */
  transform: Affine
  /** 上一级里对应格子的多边形（根坐标），用来裁剪；最大一级为 null */
  clip: Pt[] | null
  /** 0 = 最小一级（主角所在的区域），越大越高 */
  rank: number
}

const bbox = (poly: readonly Pt[]) => {
  const xs = poly.map((p) => p[0])
  const ys = poly.map((p) => p[1])
  const x0 = Math.min(...xs)
  const y0 = Math.min(...ys)
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 }
}

/**
 * 把可见的各级区域嵌套放好：最大一级用自己的坐标系；下一级把 [0, 1000]² 等比缩放进上一级对应格子的外接矩形（居中），
 * 再用这个格子的形状裁剪。返回从大到小的顺序。
 */
export function placeRegions(map: MapState): PlacedRegion[] {
  const desc = [...map.regions].sort((a, b) => b.level - a.level)
  const out: PlacedRegion[] = []
  desc.forEach((region, i) => {
    const rank = desc.length - 1 - i
    const parent = out[i - 1]
    if (!parent || !region.parentCellId) {
      out.push({ region, transform: IDENTITY, clip: null, rank })
      return
    }
    const cell = parent.region.cells.find((c) => c.id === region.parentCellId)
    if (!cell) {
      out.push({ region, transform: IDENTITY, clip: null, rank })
      return
    }
    const b = bbox(cell.polygon as Pt[])
    const k = Math.min(b.w, b.h) / REGION_SIZE
    // 局部 → 上一级局部：先缩放 k，再居中放进外接矩形
    const ox = b.x + (b.w - REGION_SIZE * k) / 2
    const oy = b.y + (b.h - REGION_SIZE * k) / 2
    const p = parent.transform
    out.push({
      region,
      transform: { k: p.k * k, tx: p.k * ox + p.tx, ty: p.k * oy + p.ty },
      clip: (cell.polygon as Pt[]).map((pt) => applyAffine(p, pt)),
      rank,
    })
  })
  return out
}

/** 一个区域在根坐标里占的正方形：中心和边长 */
export function squareOf(p: PlacedRegion): { cx: number; cy: number; size: number } {
  const size = REGION_SIZE * p.transform.k
  return { cx: p.transform.tx + size / 2, cy: p.transform.ty + size / 2, size }
}

export const toPoints = (poly: readonly Pt[]) => poly.map((p) => `${p[0]},${p[1]}`).join(' ')

// ---- 地形色调：低饱和的水墨色块，按地形词里的字归类 ----

const TONES: [RegExp, [number, number, number]][] = [
  [/魔|渊|幽|冥|死|寂|墓|煞|混沌|虚/, [272, 16, 44]],
  [/火|熔|焰|焚|岩浆/, [12, 38, 52]],
  [/雪|冰|霜|寒/, [200, 18, 74]],
  [/海|洋|泽|湖|河|水|江|溪|潭/, [205, 28, 54]],
  [/沙|漠|荒|原|草|平/, [40, 34, 62]],
  [/林|竹|森|木|苍|莽|妖/, [138, 24, 44]],
  [/山|岭|峰|丘|谷|崖|仙|岛|脉|巅|堑|裂/, [30, 14, 52]],
]

/** 地形词 → [色相, 饱和度, 亮度]；认不出的按字符串哈希在几种墨色里选 */
export function terrainTone(terrain: string): [number, number, number] {
  for (const [re, tone] of TONES) if (re.test(terrain)) return tone
  let h = 0
  for (const ch of terrain) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return [[35, 16, 56], [160, 14, 50], [250, 12, 50], [350, 16, 54]][h % 4] as [number, number, number]
}

export const terrainFill = (terrain: string) => {
  const [h, s, l] = terrainTone(terrain)
  return `hsl(${h} ${s}% ${l}%)`
}
