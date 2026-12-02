// 地图渲染用的小工具：多边形点串、视图（viewBox）、点击命中、地形的水墨色调。
// 几何全部在引擎里算好了，用的是同一个全局坐标系（最高一级区域是 [0, 1000]²）：每个格子的多边形直接是全局坐标，
// 子格子正好拼满父格子，这里不再有局部坐标、缩放变换和 clipPath。
import { pointInConvex, type GeoCell, type GeoMap, type GeoRegion, type Point } from '@cg-game/engine'

export const toPoints = (poly: readonly Point[]) => poly.map((p) => `${p[0]},${p[1]}`).join(' ')

export interface View {
  cx: number
  cy: number
  size: number
}

const ROOT_SIZE = 1000
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** 视图不能超出 [0, 1000]²：边长不超过 1000，中心夹在 [size/2, 1000 − size/2] 里，最高一级时正好是 0 0 1000 1000，不留空白 */
export function fitView(v: View): View {
  const size = clamp(v.size, 1e-6, ROOT_SIZE)
  return { cx: clamp(v.cx, size / 2, ROOT_SIZE - size / 2), cy: clamp(v.cy, size / 2, ROOT_SIZE - size / 2), size }
}

/** 缩放到一个区域：取它外接矩形的较长边，四周留一点点空（最高一级时没有空，正好铺满），不超出 [0, 1000]² */
export function viewOf(region: Pick<GeoRegion, 'bounds'>, pad = 1.06): View {
  const b = region.bounds
  return fitView({ cx: b.x + b.w / 2, cy: b.y + b.h / 2, size: Math.max(b.w, b.h) * pad })
}

/** 全局坐标里的一个点落在哪个格子：从最高一级往下找，直到 rank 那一级（或没有下级了）；点在图外返回 null */
export function pickAt(geo: GeoMap, p: Point, rank: number): GeoCell | null {
  let region: GeoRegion | undefined = geo.root
  while (region) {
    const cell: GeoCell | undefined = region.cells.find((c) => pointInConvex(c.polygon, p, -1e-9))
    if (!cell) return null
    if (region.rank <= rank || !cell.child) return cell
    region = cell.child
  }
  return null
}

// ---- 地形色调：低饱和的水墨色块，按地形词里的字归类 ----

const TONES: [RegExp, [number, number, number]][] = [
  [/魔|渊|幽|冥|死|寂|墓|煞|混沌|虚/, [272, 16, 44]],
  [/火|熔|焰|焚|岩浆/, [12, 38, 52]],
  [/雪|冰|霜|寒/, [200, 18, 74]],
  [/海|洋|泽|湖|河|水|江|溪|潭|塘|渡/, [205, 28, 54]],
  [/沙|漠|荒|原|草|平|田|野|坡/, [40, 34, 62]],
  [/林|竹|森|木|苍|莽|妖|园|圃/, [138, 24, 44]],
  [/山|岭|峰|丘|谷|崖|仙|岛|脉|巅|堑|裂|洞|矿/, [30, 14, 52]],
  [/村|镇|驿|桥|庙|营|城|集/, [20, 22, 58]],
]

const FALLBACK: [number, number, number][] = [
  [35, 16, 56],
  [160, 14, 50],
  [250, 12, 50],
  [350, 16, 54],
]

/** 地形词 → [色相, 饱和度, 亮度]；认不出的按字符串哈希在几种墨色里选 */
export function terrainTone(terrain: string): [number, number, number] {
  for (const [re, tone] of TONES) if (re.test(terrain)) return tone
  let h = 0
  for (const ch of terrain) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return FALLBACK[h % FALLBACK.length]!
}

export const terrainFill = (terrain: string) => {
  const [h, s, l] = terrainTone(terrain)
  return `hsl(${h} ${s}% ${l}%)`
}
