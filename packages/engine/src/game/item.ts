import { z } from 'zod'
import type { ArtifactEffect, ItemCategory, ItemEffect } from './items'
import type { PriceRoll } from '../modules/trade/value'
import { isRecentName, recentClashMessage } from './recent'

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

/** 起名用的 itemSchema：名字和去重缓存里的物品名完全相同时校验不通过（交给接入层发回模型修复）；没有要避开的名字时就是 itemSchema */
export function itemSchemaAvoiding(items?: readonly string[]) {
  if (!items || items.length === 0) return itemSchema
  return itemSchema.superRefine((v, ctx) => {
    if (isRecentName(v.name, items)) ctx.addIssue({ code: 'custom', message: recentClashMessage('items', v.name), path: ['name'] })
  })
}

/** 行囊里的物品 */
export interface Item extends ItemData {
  id: string
  /** 消耗品用一次就消失；实物被动生效 */
  category: ItemCategory
  /** 效果类型；null 表示没有效果（旧存档里的旧物品） */
  effect: ItemEffect | null
  /** 品级就是境界：大境界的 realmId，由代码在放进行囊时填入，不由 AI 输出 */
  grade: string
  /**
   * 小境界下标（0 起），用户 2026-12-08 定：除消耗品外的实物和功法都有，区分同一大境界内的强弱，掉落时由代码掷定（见 items.ts 的 rollItemStage）。
   * 消耗品不写；旧存档里缺的按 0（数值和加小境界之前一样）。
   */
  stage?: number
  obtainedYear: number
  /** 功法物品的适合度（学习成功率），掉落时定下 */
  compatibility?: number
  /** 功法物品（effect = 'technique'）的具体效果：被动型是 combatWin 等，属性型是 attrAtk 等 */
  techniqueEffect?: ArtifactEffect
  /**
   * 价格随机数：初始化（放进行囊）时掷定的两个 [0,1) 数 [评分浮动, 价格浮动]，对玩家不可见（用户 2026-12-10 定）。
   * 价格不存：itemValue 按物品数值（效果、功法适合度、小境界）、当前身家和当前估值规则现算（见 modules/trade/value.ts），身家或规则改了全部物品联动。
   * 旧物品缺省时，迁移（upgradeSavedGame）或 itemValue 按 id 哈希补，同一件物品永远同一组随机数。
   */
  priceRoll?: PriceRoll
}
