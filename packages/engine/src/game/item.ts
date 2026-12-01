import { z } from 'zod'
import type { ArtifactEffect, ItemCategory, ItemEffect } from './items'

/**
 * 物品的内容部分：战利品由 AI 在生成敌人时一起写出（提示词 enemy.md 的 loot 字段）。
 * AI 只写外观和来历；类别（category）和效果（effect）由代码在掉落时决定，品级由代码填入。
 */
export const itemSchema = z.object({
  name: z.string().trim().min(1),
  /** 种类名，AI 写，如「丹药」「玉佩」，两到四个字 */
  kind: z.string().trim().min(2).max(4),
  description: z.string().trim().min(1),
})
export type ItemData = z.infer<typeof itemSchema>

/** 行囊里的物品 */
export interface Item extends ItemData {
  id: string
  /** 消耗品用一次就消失；实物被动生效 */
  category: ItemCategory
  /** 效果类型；null 表示没有效果（旧存档里的旧物品） */
  effect: ItemEffect | null
  /** 品级就是境界：大境界的 realmId，由代码在放进行囊时填入，不由 AI 输出 */
  grade: string
  obtainedYear: number
  /** 功法物品的适合度（学习成功率），掉落时定下 */
  compatibility?: number
  /** 功法物品（effect = 'technique'）的具体效果：被动型是 combatWin 等，属性型是 attrAtk 等 */
  techniqueEffect?: ArtifactEffect
}
