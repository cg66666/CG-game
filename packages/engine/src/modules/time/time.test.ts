import { describe, expect, it } from 'vitest'
import { ModuleRegistry } from '../../registry'
import { START_AGE, advanceYears, ageOf, timeModule, timeStateSchema } from '.'

describe('时间模块', () => {
  it('开局第 0 年，主角 16 岁', async () => {
    const state = await timeModule.init!({ seed: 's' })
    expect(state).toEqual({ year: 0, birthYear: -16 })
    expect(START_AGE).toBe(16)
    expect(ageOf(state)).toBe(16)
    expect(timeStateSchema.safeParse(state).success).toBe(true)
  })

  it('advanceYears 推进纪年并增加年龄，不改原对象', () => {
    const t = { year: 0, birthYear: -16 }
    const next = advanceYears(t, 10)
    expect(next).toEqual({ year: 10, birthYear: -16 })
    expect(ageOf(next)).toBe(26)
    expect(t.year).toBe(0)
    expect(advanceYears(t, 0)).toEqual(t)
  })

  it('年数必须是非负整数', () => {
    const t = { year: 0, birthYear: -16 }
    expect(() => advanceYears(t, -1)).toThrow()
    expect(() => advanceYears(t, 1.5)).toThrow()
    expect(() => advanceYears(t, Number.NaN)).toThrow()
  })

  it('schema 拒绝负纪年和非整数', () => {
    expect(timeStateSchema.safeParse({ year: -1, birthYear: 0 }).success).toBe(false)
    expect(timeStateSchema.safeParse({ year: 1.5, birthYear: 0 }).success).toBe(false)
  })

  it('可以注册进注册表', () => {
    const reg = new ModuleRegistry()
    reg.register(timeModule)
    expect(reg.resolveOrder().map((m) => m.id)).toEqual(['time'])
  })
})
