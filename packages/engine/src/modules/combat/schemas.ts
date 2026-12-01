import { z } from 'zod'
import { itemSchema } from '../../game/item'

/** 敌人：战斗开始时由 AI 即时生成（提示词 enemy.md 的 output） */
export const enemySchema = z.object({
  name: z.string().trim().min(1),
  /** 称号或身份 */
  title: z.string().trim().min(1),
  /** 外貌与气息 */
  appearance: z.string().trim().min(1),
  abilities: z.array(z.string().trim().min(1)).min(1).max(3),
  /** 战利品：只有开打前定了「有战利品」才要求写 */
  loot: itemSchema.optional(),
})
export type Enemy = z.infer<typeof enemySchema>

/** 按开打前的安排生成敌人：有战利品时 loot 必填 */
export function enemySchemaFor(hasLoot: boolean) {
  if (!hasLoot) return enemySchema
  return enemySchema.refine((e) => e.loot !== undefined, { message: '这个敌人带战利品，必须写 loot', path: ['loot'] })
}

const choiceBase = z.object({
  prompt: z.string().trim().min(1),
  options: z
    .array(z.object({ text: z.string().trim().min(1), correct: z.boolean() }))
    .min(2)
    .max(4),
})

/** 抉择（提示词 choice.md 的 output）：至少有一个错误选项 */
export const choiceSchema = choiceBase.refine((c) => c.options.some((o) => !o.correct), {
  message: '至少要有一个错误选项',
  path: ['options'],
})
export type Choice = z.infer<typeof choiceSchema>

/** 限时的抉择一定有正确答案；不限时的等同 choiceSchema（可以全错，代表陷阱） */
export function choiceSchemaFor(timed: boolean) {
  if (!timed) return choiceSchema
  return choiceSchema.refine((c) => c.options.some((o) => o.correct), {
    message: '限时的抉择至少要有一个正确选项',
    path: ['options'],
  })
}

/** 超时视为选了第一个错误选项，返回它的下标 */
export function timeoutAnswer(choice: Choice): number {
  const i = choice.options.findIndex((o) => !o.correct)
  if (i < 0) throw new Error('抉择没有错误选项')
  return i
}
