import { z } from 'zod'
import { defineModule } from '../../module'

/** 游戏时间：year 是游戏纪年（开局为第 0 年），年龄 = year - birthYear */
export const timeStateSchema = z.object({
  year: z.number().int().min(0),
  birthYear: z.number().int(),
})
export type TimeState = z.infer<typeof timeStateSchema>

/** 主角开局年龄 */
export const START_AGE = 16

/** 开局时间：第 0 年，主角 16 岁 */
export const INITIAL_TIME: TimeState = { year: 0, birthYear: -START_AGE }

/** 当前年龄 */
export function ageOf(time: TimeState): number {
  return time.year - time.birthYear
}

/** 时间前进若干年；years 必须是非负整数 */
export function advanceYears(time: TimeState, years: number): TimeState {
  if (!Number.isInteger(years) || years < 0) throw new Error('前进的年数必须是非负整数')
  return { ...time, year: time.year + years }
}

export const timeModule = defineModule<TimeState>({
  id: 'time',
  name: '时间',
  description: '游戏纪年与主角年龄',
  schema: timeStateSchema,
  async init(_ctx) {
    return { ...INITIAL_TIME }
  },
})
