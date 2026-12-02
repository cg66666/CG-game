import { z } from 'zod'

// ---- 存档里的地图：一棵只存名字的树，几何在读档时按种子重新算出来（见 tree.ts 的 hydrateMap） ----

/**
 * 区域里的一个格子。第 k 级区域的格子是第 k−1 级的东西；格子有下级区域时存在 child。
 * 最低一级区域的格子没有 child，它们就是可以前往的地点。
 */
export interface MapCell {
  name: string
  terrain: string
  /**
   * 描述。最低两级（地点、乡野）的格子里它只是十字以内的「特点」，批量生成；
   * 更高一级的格子里它是一句话描述（world / region-parent 一并写的）。
   */
  description: string
  /** 详细描述（60–120 字 / 40–80 字），懒加载：主角走到这个地点（或进入它所在的上级区域）后才生成；还没有就不存在 */
  detail?: string
  child?: MapRegion
}

/**
 * 一个区域（树的一层）。只有最高一级区域自己带名字、地形、描述；
 * 下级区域的这三项就是它在上级里对应格子的那三项，不重复存。
 */
export interface MapRegion {
  level: number
  /** 几何种子的盐：同一个游戏种子 + 同一个 key + 格子数，得到同样的几何。区域在树里换位置（向外扩展）时 key 不变，几何就不变 */
  key: string
  /** 这个区域的格子是否都已拿到 AI 起的名字（false 表示还是占位名，可以重试） */
  named: boolean
  cells: MapCell[]
  name?: string
  terrain?: string
  description?: string
}

export interface MapState {
  root: MapRegion
  /** 主角所在的最低一级格子的 id（id 由种子、区域 key 和格子下标派生） */
  locationCellId: string
  /** 去过的：走到某个地点时，把它自己的 id 和它所在的各级区域的 id 都记进来（只影响界面显示哪些描述） */
  visited: string[]
}

const cellSchema: z.ZodType<MapCell> = z.lazy(() =>
  z.object({
    name: z.string(),
    terrain: z.string(),
    description: z.string(),
    detail: z.string().optional(),
    child: regionSchema.optional(),
  }),
)

const regionSchema: z.ZodType<MapRegion> = z.lazy(() =>
  z.object({
    level: z.number().int().min(1).max(16),
    key: z.string().min(1),
    named: z.boolean(),
    cells: z.array(cellSchema).min(3).max(12),
    name: z.string().optional(),
    terrain: z.string().optional(),
    description: z.string().optional(),
  }),
)

/** 存档里的地图状态；用于校验旧存档 / 被改坏的存档 */
export const mapStateSchema: z.ZodType<MapState> = z.object({
  root: regionSchema,
  locationCellId: z.string().min(1),
  visited: z.array(z.string()).default([]),
})

// ---- AI 输出（名字要和提示词 frontmatter 的 output 一致） ----

/** 一个格子（或区域本身）的 AI 输出 */
export const cellOutSchema = z.object({
  name: z.string().trim().min(1).max(12),
  terrain: z.string().trim().min(1).max(8),
  description: z.string().trim().min(1),
})
export type CellOut = z.infer<typeof cellOutSchema>

/** world.md：最高一级区域本身 + 它的全部格子 */
export const worldSchema = z.object({ region: cellOutSchema, cells: z.array(cellOutSchema).min(1) })
export type WorldOut = z.infer<typeof worldSchema>

/** region-children.md：一个区域细分出的格子 */
export const cellsSchema = z.object({ cells: z.array(cellOutSchema).min(1) })
export type CellsOut = z.infer<typeof cellsSchema>

/** region-parent.md：包含原区域的更大区域 + 与原区域并列的区域 */
export const parentSchema = z.object({ parent: cellOutSchema, siblings: z.array(cellOutSchema).min(1) })
export type ParentOut = z.infer<typeof parentSchema>

/** region-subtree.md：一次细分两级——下属区域，以及每个下属区域里的更小区域 */
export const subtreeSchema = z.object({
  cells: z.array(cellOutSchema.extend({ cells: z.array(cellOutSchema).min(1) })).min(1),
})
export type SubtreeOut = z.infer<typeof subtreeSchema>

/** locations-detail.md / regions-detail.md：一批地点或下属区域的详细描述，按顺序一一对应 */
export const detailsSchema = z.object({ details: z.array(z.object({ description: z.string().trim().min(1) })).min(1) })
export type DetailsOut = z.infer<typeof detailsSchema>

const sameCount = (n: number) => `数量必须正好是 ${n} 个`

/** 按实际个数校验：数组长度必须正好等于要求的数量 */
export function worldSchemaFor(count: number) {
  return worldSchema.refine((w) => w.cells.length === count, { message: `cells ${sameCount(count)}`, path: ['cells'] })
}
export function cellsSchemaFor(count: number) {
  return cellsSchema.refine((w) => w.cells.length === count, { message: `cells ${sameCount(count)}`, path: ['cells'] })
}
export function parentSchemaFor(siblingCount: number) {
  return parentSchema.refine((w) => w.siblings.length === siblingCount, {
    message: `siblings ${sameCount(siblingCount)}`,
    path: ['siblings'],
  })
}
/** 按实际个数校验 */
export function detailsSchemaFor(count: number) {
  return detailsSchema.refine((d) => d.details.length === count, { message: `details ${sameCount(count)}`, path: ['details'] })
}
/** counts[i] 是第 i 个下属区域里更小区域的个数 */
export function subtreeSchemaFor(counts: readonly number[]) {
  return subtreeSchema
    .refine((s) => s.cells.length === counts.length, { message: `cells ${sameCount(counts.length)}`, path: ['cells'] })
    .refine((s) => s.cells.every((c, i) => c.cells.length === counts[i]), {
      message: `每个下属区域里的 cells 数量必须和结构一致：${counts.join('、')}`,
      path: ['cells'],
    })
}
