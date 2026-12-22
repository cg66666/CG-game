import { describe, expect, it } from 'vitest'
import { ModuleRegistry } from '../../registry'
import {
  REALM_NUMBERS,
  REALMS,
  VERGE_RATIO,
  attemptBreakthrough,
  breakthroughChance,
  daoDeathRollback,
  failBreakthrough,
  isDaoStepTimeUp,
  isLifespanExhausted,
  formatRealm,
  formatRealmStatus,
  gainExperience,
  meditate,
  realmPhase,
  vergeLine,
  realmTotalCultivation,
  settleStages,
  nextPosition,
  realmModule,
  realmSystemText,
  requiredCultivation,
  stageCount,
} from '.'

describe('境界数据', () => {
  it('共 16 个大境界，顺序连续、id 唯一', () => {
    expect(REALMS).toHaveLength(16)
    expect(REALMS.map((r) => r.order)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1))
    expect(new Set(REALMS.map((r) => r.id)).size).toBe(16)
  })

  it('炼体九境、日月分月境日境', () => {
    expect(REALMS[0]!.stages).toHaveLength(9)
    expect(REALMS[0]!.stages[8]).toBe('炼体九境')
    expect(REALMS[2]!.stages).toEqual(['月境', '日境'])
  })

  it('特殊规则', () => {
    const byId = Object.fromEntries(REALMS.map((r) => [r.id, r]))
    expect(byId.tatian!.flags.tribulation).toBe('雷劫')
    expect(byId.tianren!.flags.watershed).toBe(true)
    expect(byId.jiashen!.flags.transitional).toBe(true)
    expect(byId.shen!.flags.infiniteLifespan).toBe(true)
    expect(byId.daowuya!.flags.infiniteLifespan).toBe(true)
    expect(byId.dao!.flags.dynamicSteps).toBe(true)
  })

  it('每个境界都有数值，修为项数与小境界数一致', () => {
    for (const r of REALMS) {
      const n = REALM_NUMBERS[r.id]
      expect(n, r.id).toBeDefined()
      if (r.flags.dynamicSteps) expect(n!.cultivationPerStep, r.id).toBeGreaterThan(0)
      else expect(n!.cultivation, r.id).toHaveLength(Math.max(1, r.stages.length))
    }
    expect(REALM_NUMBERS.chuangshi!.breakthroughRate).toBeNull()
  })
})

describe('境界推进', () => {
  it('小境界内晋升、跨大境界、到顶', () => {
    expect(nextPosition({ realmId: 'lianti', stage: 2, cultivation: 0 })).toEqual({
      realmId: 'lianti',
      stage: 3,
      crossRealm: false,
    })
    expect(nextPosition({ realmId: 'lianti', stage: 8, cultivation: 0 })).toEqual({
      realmId: 'xingchen',
      stage: 0,
      crossRealm: true,
    })
    expect(nextPosition({ realmId: 'riyue', stage: 0, cultivation: 0 })?.stage).toBe(1)
    expect(nextPosition({ realmId: 'chuangshi', stage: 0, cultivation: 0 })?.stage).toBe(1)
    expect(nextPosition({ realmId: 'chuangshi', stage: 4, cultivation: 0 })).toBeNull()
  })

  it('道境步数由 daoSteps 决定，未确定时报错', () => {
    expect(stageCount({ realmId: 'dao', stage: 0, cultivation: 0, daoSteps: 5 })).toBe(5)
    expect(nextPosition({ realmId: 'dao', stage: 4, cultivation: 0, daoSteps: 5 })?.realmId).toBe('daowuya')
    expect(() => stageCount({ realmId: 'dao', stage: 0, cultivation: 0 })).toThrow('daoSteps')
  })

  it('显示名与所需修为', () => {
    expect(formatRealm({ realmId: 'lianti', stage: 2, cultivation: 0 })).toBe('炼体三境')
    expect(formatRealm({ realmId: 'riyue', stage: 1, cultivation: 0 })).toBe('日境')
    expect(formatRealm({ realmId: 'xingchen', stage: 0, cultivation: 0 })).toBe('星辰境初期')
    expect(formatRealm({ realmId: 'shen', stage: 4, cultivation: 0 })).toBe('神境圆满')
    expect(formatRealm({ realmId: 'dao', stage: 1, cultivation: 0, daoSteps: 3 })).toBe('道境·第 2 步')
    expect(requiredCultivation({ realmId: 'lianti', stage: 0, cultivation: 0 })).toBe(100)
    expect(requiredCultivation({ realmId: 'dao', stage: 0, cultivation: 0, daoSteps: 3 })).toBe(300_000_000_000)
  })

  it('提示词说明文字包含全部境界', () => {
    const text = realmSystemText()
    for (const r of REALMS) expect(text).toContain(r.name)
  })
})

describe('境界模块', () => {
  it('可注册，开局为炼体一境', async () => {
    const reg = new ModuleRegistry([realmModule])
    expect(reg.resolveOrder().map((m) => m.id)).toEqual(['realm'])
    const state = await realmModule.init!({ seed: 'test' })
    expect(realmModule.schema!.parse(state)).toEqual({ realmId: 'lianti', stage: 0, cultivation: 0 })
  })
})

describe('数值规则', () => {
  const finite = REALMS.filter((r) => REALM_NUMBERS[r.id]!.lifespan !== null)

  it('基础成功率不高于 30%，且低于丹药加成上限', () => {
    for (const r of REALMS) {
      const n = REALM_NUMBERS[r.id]!
      if (n.breakthroughRate === null) continue
      expect(n.breakthroughRate, r.id).toBeLessThanOrEqual(0.3)
      expect(n.breakthroughRate, r.id).toBeLessThan(n.maxRate!)
      expect(n.maxRate!, r.id).toBeLessThanOrEqual(0.95)
    }
  })

  it('丹药加成提高成功率，但不超过上限', () => {
    expect(breakthroughChance('lianti')).toBe(0.3)
    expect(breakthroughChance('lianti', 0.2)).toBe(0.5)
    expect(breakthroughChance('lianti', 5)).toBe(0.8)
    expect(breakthroughChance('chuangshi', 0.5)).toBeNull()
    expect(() => breakthroughChance('lianti', -0.1)).toThrow()
  })

  it('寿元相邻至少 2 倍、境界总修为相邻至少 3 倍', () => {
    for (let i = 1; i < finite.length; i++) {
      expect(REALM_NUMBERS[finite[i]!.id]!.lifespan!, finite[i]!.id).toBeGreaterThanOrEqual(
        REALM_NUMBERS[finite[i - 1]!.id]!.lifespan! * 2,
      )
    }
    for (let i = 1; i < REALMS.length; i++) {
      expect(realmTotalCultivation(REALMS[i]!.id), REALMS[i]!.id).toBeGreaterThanOrEqual(
        realmTotalCultivation(REALMS[i - 1]!.id) * 3,
      )
    }
  })

  it('只靠打坐无法突破：每个小境界坐再久也停在临破线', () => {
    expect(VERGE_RATIO).toBeLessThan(1)
    for (const r of REALMS) {
      const extra = r.flags.dynamicSteps ? { daoSteps: 3 } : {}
      const count = stageCount({ realmId: r.id, stage: 0, cultivation: 0, ...extra })
      for (let stage = 0; stage < count; stage++) {
        const start = { realmId: r.id, stage, cultivation: 0, ...extra }
        const { state: after, phase } = meditate(start, 1e12)
        const canMeditate = REALM_NUMBERS[r.id]!.meditationPerYear > 0
        expect(after.stage, `${r.id}#${stage}`).toBe(stage)
        expect(phase, `${r.id}#${stage}`).toBe(canMeditate ? 'verge' : 'cultivating')
        expect(after.cultivation, `${r.id}#${stage}`).toBe(canMeditate ? vergeLine(start) : 0)
        expect(after.cultivation, `${r.id}#${stage}`).toBeLessThan(requiredCultivation(start))
      }
    }
  })

  it('只靠打坐无法突破：整段寿元（道境为每步时限）的打坐量也不够', () => {
    for (const r of finite) {
      const n = REALM_NUMBERS[r.id]!
      expect(n.meditationPerYear * n.lifespan!, r.id).toBeLessThan(realmTotalCultivation(r.id))
    }
    const dao = REALM_NUMBERS.dao!
    expect(dao.meditationPerYear * dao.stepTimeLimitYears!).toBeLessThan(dao.cultivationPerStep!)
  })

  it('轮回境及以上无法打坐加经验，以下都可以', () => {
    const shenOrder = REALMS.find((r) => r.id === 'lunhui')!.order
    for (const r of REALMS) {
      const rate = REALM_NUMBERS[r.id]!.meditationPerYear
      if (r.order >= shenOrder) expect(rate, r.id).toBe(0)
      else expect(rate, r.id).toBeGreaterThan(0)
    }
    expect(meditate({ realmId: 'lunhui', stage: 0, cultivation: 0 }, 1e9).gained).toBe(0)
    expect(gainExperience({ realmId: 'shen', stage: 0, cultivation: 0 }, 1000).state.cultivation).toBe(1000)
  })

  it('打坐速度（用户 2026-12-09 定）：一辈子打坐能攒到本境界总修为的比例随寿元递减，炼体约 30% → 苍穹约 5%；速度都是偶数', () => {
    const ids = ['lianti', 'xingchen', 'riyue', 'tianren', 'rongtian', 'huatian', 'tongtian', 'tatian', 'cangqiong']
    const ratios = ids.map((id) => {
      const n = REALM_NUMBERS[id]!
      return (n.meditationPerYear * n.lifespan!) / n.cultivation.reduce((a, b) => a + b, 0)
    })
    expect(ratios[0]).toBeCloseTo(0.3, 1)
    expect(ratios[ratios.length - 1]).toBeCloseTo(0.05, 2)
    for (let i = 1; i < ratios.length; i++) expect(ratios[i]!).toBeLessThan(ratios[i - 1]!)
    for (const id of ids) expect(REALM_NUMBERS[id]!.meditationPerYear % 2).toBe(0)
  })

  it('打坐到临破线停止；临破时打坐不再增加修为', () => {
    const s = { realmId: 'lianti', stage: 0, cultivation: 0 }
    expect(meditate(s, 1)).toMatchObject({ state: { cultivation: 24 }, gained: 24, phase: 'cultivating' })
    const verge = meditate(s, 100)
    expect(verge.state).toEqual({ realmId: 'lianti', stage: 0, cultivation: 60 })
    expect(verge.phase).toBe('verge')
    expect(meditate(verge.state, 1000).gained).toBe(0)
    expect(meditate({ ...s, cultivation: 90 }, 10).gained).toBe(0)
    expect(meditate({ realmId: 'xingchen', stage: 0, cultivation: 0 }, 1e6).state.cultivation).toBe(3_600)
  })

  it('外部经验不受临破限制：补满后小境界自动晋升，多出的带到下一个小境界', () => {
    const verge = { realmId: 'lianti', stage: 0, cultivation: 60 }
    expect(gainExperience(verge, 40)).toEqual({
      state: { realmId: 'lianti', stage: 1, cultivation: 0 },
      stagesGained: 1,
      phase: 'cultivating',
    })
    expect(gainExperience(verge, 190).state).toEqual({ realmId: 'lianti', stage: 1, cultivation: 150 })
    expect(() => gainExperience(verge, -1)).toThrow()
  })

  it('最后一个小境界补满为待突破，经验不再累积，也不会自动跨大境界', () => {
    const r = gainExperience({ realmId: 'lianti', stage: 8, cultivation: 0 }, 1e9)
    expect(r.state).toEqual({ realmId: 'lianti', stage: 8, cultivation: 4400 })
    expect(r.phase).toBe('full')
    expect(settleStages({ realmId: 'xingchen', stage: 0, cultivation: 99_999_999 })).toEqual({
      realmId: 'xingchen',
      stage: 4,
      cultivation: 15_000,
    })
  })

  it('除炼体、日月、道境外，其余境界都是初期到圆满五个小境界', () => {
    for (const r of REALMS) {
      if (['lianti', 'riyue', 'dao'].includes(r.id)) continue
      expect(r.stages, r.id).toEqual(['初期', '中期', '后期', '巅峰', '圆满'].map((s) => r.name + s))
    }
    expect(realmSystemText()).toContain('2. 星辰境（初期、中期、后期、巅峰、圆满）')
  })

  it('状态显示', () => {
    expect(realmPhase({ realmId: 'lianti', stage: 2, cultivation: 0 })).toBe('cultivating')
    expect(formatRealmStatus({ realmId: 'lianti', stage: 2, cultivation: 0 })).toBe('炼体三境')
    expect(formatRealmStatus({ realmId: 'lianti', stage: 2, cultivation: 156 })).toBe('炼体三境（临破）')
    expect(formatRealmStatus({ realmId: 'xingchen', stage: 1, cultivation: 4_500 })).toBe('星辰境中期（临破）')
    expect(formatRealmStatus({ realmId: 'xingchen', stage: 4, cultivation: 15_000 })).toBe('星辰境圆满（待突破）')
  })
})

describe('突破判定与失败惩罚', () => {
  const full = (realmId: string, stage: number, extra: { daoSteps?: number } = {}) => {
    const s = { realmId, stage, cultivation: 0, ...extra }
    return { ...s, cultivation: requiredCultivation(s) }
  }

  it('失败掉的档数随境界升高不减少，且不超过本境界的小境界数', () => {
    let prev = 0
    for (const r of REALMS) {
      const drop = REALM_NUMBERS[r.id]!.failDrop
      if (drop === null) continue
      expect(drop, r.id).toBeGreaterThanOrEqual(prev)
      expect(drop, r.id).toBeLessThan(Math.max(1, r.stages.length))
      prev = drop
    }
  })

  it('未到待突破不能突破，最高境界也不能突破', () => {
    expect(() => attemptBreakthrough({ realmId: 'xingchen', stage: 4, cultivation: 0 }, 0)).toThrow('尚未圆满')
    expect(() => attemptBreakthrough(full('chuangshi', 4), 0)).toThrow('最高境界')
  })

  it('成功进入下一大境界的第一个小境界，修为清零', () => {
    expect(attemptBreakthrough(full('xingchen', 4), 0.1)).toEqual({
      outcome: 'success',
      state: { realmId: 'riyue', stage: 0, cultivation: 0 },
    })
  })

  it('丹药加成能把失败变成功', () => {
    expect(attemptBreakthrough(full('lianti', 8), 0.45).outcome).toBe('dropped')
    expect(attemptBreakthrough(full('lianti', 8), 0.45, { pillBonus: 0.2 }).outcome).toBe('success')
  })

  it('失败掉境界、修为清零，不会死', () => {
    expect(attemptBreakthrough(full('xingchen', 4), 0.99)).toEqual({
      outcome: 'dropped',
      state: { realmId: 'xingchen', stage: 3, cultivation: 0 },
      stagesLost: 1,
    })
    expect(failBreakthrough(full('riyue', 1)).state).toEqual({ realmId: 'riyue', stage: 0, cultivation: 0 })
    expect(failBreakthrough(full('tongtian', 4)).state.stage).toBe(1)
    expect(failBreakthrough(full('lunhui', 4)).state.stage).toBe(0)
  })

  it('进入道境必须给出步数', () => {
    expect(() => attemptBreakthrough(full('shen', 4), 0)).toThrow('daoSteps')
    expect(attemptBreakthrough(full('shen', 4), 0, { daoSteps: 7 }).state).toEqual({
      realmId: 'dao',
      stage: 0,
      cultivation: 0,
      daoSteps: 7,
    })
  })

  it('道境失败即死，回档到神境初期', () => {
    const r = attemptBreakthrough(full('dao', 2, { daoSteps: 3 }), 0.99)
    expect(r.outcome).toBe('daoDeath')
    expect(r.state).toEqual(daoDeathRollback())
    expect(r.state).toEqual({ realmId: 'shen', stage: 0, cultivation: 0 })
  })

  it('寿元耗尽即坐化；寿命无限的境界不会耗尽；道境每步限时一百万年', () => {
    expect(isLifespanExhausted('lianti', 149)).toBe(false)
    expect(isLifespanExhausted('lianti', 150)).toBe(true)
    expect(isLifespanExhausted('shen', 1e15)).toBe(false)
    expect(REALM_NUMBERS.dao!.stepTimeLimitYears).toBe(1_000_000)
    expect(isDaoStepTimeUp(999_999)).toBe(false)
    expect(isDaoStepTimeUp(1_000_000)).toBe(true)
  })
})
