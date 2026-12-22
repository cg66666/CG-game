import { z } from 'zod'
import { itemSchema } from '../../game/item'
import { isRecentName, recentClashMessage, type RecentAvoid } from '../../game/recent'

/** 敌人：战斗开始时由 AI 即时生成（提示词 enemy.md 的 output） */
export const enemySchema = z.object({
  name: z.string().trim().min(1),
  /** 称号或身份 */
  title: z.string().trim().min(1),
  /** 外貌与气息 */
  appearance: z.string().trim().min(1),
  abilities: z.array(z.string().trim().min(1)).min(1).max(3),
  /** 这次遭遇的具体小场景，如「五谷庙殿角」（写进环境缓存，叙事沿用） */
  scene: z.string().trim().min(1).max(16),
  /** 景物意象，如「香灰未冷」「夕照」（写进环境缓存，叙事沿用） */
  mood: z.string().trim().min(1).max(10),
  /** 战利品：只有开打前定了「有战利品」才要求写 */
  loot: itemSchema.optional(),
})
export type Enemy = z.infer<typeof enemySchema>

/**
 * 按开打前的安排生成敌人：有战利品时 loot 必填；
 * avoid 是去重缓存里的人物名和物品名，敌人名字、战利品名字和其中某一条完全相同时校验不通过（接入层发回模型修复）。
 */
export function enemySchemaFor(hasLoot: boolean, avoid: RecentAvoid = {}) {
  if (!hasLoot && !avoid.characters?.length && !avoid.items?.length) return enemySchema
  return enemySchema.superRefine((e, ctx) => {
    if (hasLoot && e.loot === undefined) ctx.addIssue({ code: 'custom', message: '这个敌人带战利品，必须写 loot', path: ['loot'] })
    if (isRecentName(e.name, avoid.characters)) ctx.addIssue({ code: 'custom', message: recentClashMessage('characters', e.name), path: ['name'] })
    if (e.loot && isRecentName(e.loot.name, avoid.items)) ctx.addIssue({ code: 'custom', message: recentClashMessage('items', e.loot.name), path: ['loot', 'name'] })
  })
}

/** 选项评级：4 上策、3 中策、2 下策、1 败招 */
export type Rating = 1 | 2 | 3 | 4

const ratingSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])

/**
 * 抉择（提示词 choice.md 的 output）：clue 是前文里的关键线索；3 到 4 个选项，rating 取 1–4（4 上策、3 中策、2 下策、1 败招），
 * 可以重复，但至少有一个 rating ≥ 3（能提高胜率）、至少有一个 rating ≤ 2（会降低胜率）；reason 说明为什么是这个评级。
 */
export const choiceSchema = z
  .object({
    prompt: z.string().trim().min(1),
    clue: z.string().trim().min(1),
    options: z
      .array(z.object({ text: z.string().trim().min(1), rating: ratingSchema, reason: z.string().trim().min(1) }))
      .min(3)
      .max(4),
  })
  .refine((c) => c.options.some((o) => o.rating >= 3), { message: '至少要有一个评级 3 或 4 的选项', path: ['options'] })
  .refine((c) => c.options.some((o) => o.rating <= 2), { message: '至少要有一个评级 1 或 2 的选项', path: ['options'] })
export type Choice = z.infer<typeof choiceSchema>

/** 限时与否用同一个规则，保留这个函数是为了调用方不用改 */
export function choiceSchemaFor(_timed: boolean) {
  return choiceSchema
}

/** 这次抉择里评级最高的选项（有多个取第一个） */
export function bestOption(choice: Choice): Choice['options'][number] {
  return choice.options.reduce((best, o) => (o.rating > best.rating ? o : best))
}

/** 超时视为选了评级最低的选项，返回它的下标；有多个最低的取第一个 */
export function timeoutAnswer(choice: Choice): number {
  if (choice.options.length === 0) throw new Error('抉择没有选项')
  let idx = 0
  choice.options.forEach((o, i) => {
    if (o.rating < choice.options[idx]!.rating) idx = i
  })
  return idx
}
