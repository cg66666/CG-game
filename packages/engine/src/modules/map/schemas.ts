import { z } from 'zod'

const point = z.tuple([z.number(), z.number()])

export const mapCellSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  terrain: z.string(),
  description: z.string(),
  center: point,
  polygon: z.array(point).min(3),
  neighbors: z.array(z.string()),
})

export const mapRegionSchema = z.object({
  id: z.string().min(1),
  level: z.number().int().min(1).max(16),
  name: z.string(),
  terrain: z.string(),
  description: z.string(),
  cells: z.array(mapCellSchema).min(1),
  parentCellId: z.string().optional(),
  named: z.boolean(),
})

/** 存档里的地图状态（可序列化）；用于校验旧存档 / 被改坏的存档 */
export const mapStateSchema = z.object({
  regions: z.array(mapRegionSchema).min(1),
  locationCellId: z.string().min(1),
})

export type MapCell = z.infer<typeof mapCellSchema>
export type MapRegion = z.infer<typeof mapRegionSchema>
export type MapState = z.infer<typeof mapStateSchema>

// ---- AI 输出（名字要和提示词 frontmatter 的 output 一致） ----

/** 一个格子（或区域本身）的 AI 输出 */
export const cellOutSchema = z.object({
  name: z.string().trim().min(1).max(12),
  terrain: z.string().trim().min(1).max(8),
  description: z.string().trim().min(1),
})
export type CellOut = z.infer<typeof cellOutSchema>

/** world.md：最大一级区域本身 + 它的全部格子 */
export const worldSchema = z.object({ region: cellOutSchema, cells: z.array(cellOutSchema).min(1) })
export type WorldOut = z.infer<typeof worldSchema>

/** region-children.md：一个区域细分出的格子 */
export const cellsSchema = z.object({ cells: z.array(cellOutSchema).min(1) })
export type CellsOut = z.infer<typeof cellsSchema>

/** region-parent.md：包含原区域的更大区域 + 与原区域并列的区域 */
export const parentSchema = z.object({ parent: cellOutSchema, siblings: z.array(cellOutSchema).min(1) })
export type ParentOut = z.infer<typeof parentSchema>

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
