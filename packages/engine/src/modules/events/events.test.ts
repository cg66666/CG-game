import { describe, expect, it } from 'vitest'
import { newGame } from '../../game'
import { nextRandom } from '../../random'
import { TRAVEL_EVENTS } from '../map/data'
import calamitySrc from '../../../../../apps/web/src/events/calamity.ts?raw'
import combatSrc from '../../../../../apps/web/src/events/combat.ts?raw'
import encounterSrc from '../../../../../apps/web/src/events/encounter.ts?raw'
import enlightenmentSrc from '../../../../../apps/web/src/events/enlightenment.ts?raw'
import exploreSrc from '../../../../../apps/web/src/events/explore.ts?raw'
import indexSrc from '../../../../../apps/web/src/events/index.ts?raw'
import questSrc from '../../../../../apps/web/src/events/quest.ts?raw'
import sectSrc from '../../../../../apps/web/src/events/sect.ts?raw'
import socialSrc from '../../../../../apps/web/src/events/social.ts?raw'
import tradeSrc from '../../../../../apps/web/src/events/trade.ts?raw'
import treasureSrc from '../../../../../apps/web/src/events/treasure.ts?raw'
import {
  ENGINE_EVENT_HANDLERS,
  EVENT_TABLE,
  EVENT_TYPES,
  buildTravelEvent,
  placeholderResultText,
  rollAvoidable,
  rollEventType,
  type EventType,
} from '.'

const WEB_SOURCES: Record<EventType, string> = {
  combat: combatSrc,
  social: socialSrc,
  treasure: treasureSrc,
  explore: exploreSrc,
  trade: tradeSrc,
  quest: questSrc,
  encounter: encounterSrc,
  sect: sectSrc,
  enlightenment: enlightenmentSrc,
  calamity: calamitySrc,
}

describe('事件类型表', () => {
  it('十种类型，概率合计为 1，每种都有名称、预兆和占位结果文字', () => {
    expect([...EVENT_TYPES]).toEqual(['combat', 'social', 'treasure', 'explore', 'trade', 'quest', 'encounter', 'sect', 'enlightenment', 'calamity'])
    expect(EVENT_TYPES.reduce((s, t) => s + EVENT_TABLE[t].chance, 0)).toBeCloseTo(1, 9)
    for (const t of EVENT_TYPES) {
      const d = EVENT_TABLE[t]
      expect(d.name.length).toBeGreaterThan(0)
      expect(d.placeholder).toBe(`（${d.name}模块尚未接入，此事暂且略过）`)
      if (t !== 'combat') expect(d.omen.length).toBeGreaterThan(5)
    }
    expect(EVENT_TABLE.combat.chance).toBe(0.25)
    expect(EVENT_TABLE.combat.avoidable).toBe('roll')
    expect(EVENT_TABLE.calamity.avoidable).toBe('never')
    expect(EVENT_TYPES.filter((t) => t !== 'combat' && t !== 'calamity').every((t) => EVENT_TABLE[t].avoidable === 'always')).toBe(true)
    expect(placeholderResultText('social')).toBe('（交友模块尚未接入，此事暂且略过）')
    expect(EVENT_TABLE.calamity.omen).toBe('天色骤变，狂风卷着砂石扑面而来。')
  })

  it('大量种子下各类型的出现频率接近表里的概率', () => {
    const N = 30_000
    const count: Record<string, number> = {}
    for (let i = 0; i < N; i++) {
      const [t] = rollEventType((i * 2654435761) >>> 0)
      count[t] = (count[t] ?? 0) + 1
    }
    for (const t of EVENT_TYPES) expect(Math.abs((count[t] ?? 0) / N - EVENT_TABLE[t].chance)).toBeLessThan(0.012)
  })

  it('rollEventType 同样的状态结果相同，只消耗一个随机数', () => {
    expect(rollEventType(12345)).toEqual(rollEventType(12345))
    expect(rollEventType(12345)[1]).toBe(nextRandom(12345)[1])
  })

  it('可避免：天灾一定不可避免，其他占位类型一定可避免，战斗按 roll（不可避免约 unavoidableChance）', () => {
    for (let i = 0; i < 200; i++) {
      expect(rollAvoidable('calamity', i)[0]).toBe(false)
      for (const t of EVENT_TYPES) {
        if (t !== 'combat' && t !== 'calamity') expect(rollAvoidable(t, i)[0]).toBe(true)
      }
      // always / never 不消耗随机数
      expect(rollAvoidable('social', i)[1]).toBe(i)
      expect(rollAvoidable('calamity', i)[1]).toBe(i)
    }
    const N = 20_000
    let un = 0
    for (let i = 0; i < N; i++) if (!rollAvoidable('combat', (i * 2654435761) >>> 0)[0]) un++
    expect(Math.abs(un / N - TRAVEL_EVENTS.unavoidableChance)).toBeLessThan(0.015)
  })
})

describe('事件入口表', () => {
  const g = newGame('events')

  it('引擎侧入口覆盖全部类型：除战斗外都是 null（模块待作者定义）', () => {
    expect(Object.keys(ENGINE_EVENT_HANDLERS).sort()).toEqual([...EVENT_TYPES].sort())
    for (const t of EVENT_TYPES) expect(ENGINE_EVENT_HANDLERS[t] === null).toBe(t !== 'combat')
  })

  it('前端入口覆盖全部类型：每种事件一个文件，导出 run，文件顶部写明「模块入口」，index 里都有对应的项', () => {
    for (const t of EVENT_TYPES) {
      const src = WEB_SOURCES[t]
      expect(src, `${t}.ts`).toContain('export const run')
      expect(src, `${t}.ts`).toContain('模块入口')
      expect(indexSrc, `index.ts 里的 ${t}`).toMatch(new RegExp(`\\b${t}\\s*:`))
    }
    expect(indexSrc).toContain('EVENT_RUNNERS')
    // 占位类型的入口追加的是引擎表里的占位结果文字
    expect(socialSrc).toContain("'social'")
  })

  it('占位类型：生成的事件只带预兆文字，不花时间、不改随机数以外的状态', () => {
    for (const t of EVENT_TYPES) {
      if (t === 'combat') continue
      const { game, event } = buildTravelEvent(g, t, '某地', 'wander')
      expect(event).toEqual({ type: t, avoidable: t !== 'calamity', context: 'wander', omen: EVENT_TABLE[t].omen })
      expect(game.time).toEqual(g.time)
      expect(game.realm).toEqual(g.realm)
      expect(game.rng).toBe(g.rng) // 占位类型不消耗额外的随机数
    }
  })

  it('战斗：交给引擎侧入口，生成安排和推测，地形取事件发生的地点，按 roll 定能否避开', () => {
    const { game, event } = buildTravelEvent(g, 'combat', '落霞镇（集镇）', 'travel')
    expect(event.type).toBe('combat')
    if (event.type !== 'combat') return
    expect(event.plan.terrain).toBe('落霞镇（集镇）')
    expect(event.estimate.risk.label.length).toBeGreaterThan(0)
    expect(event.context).toBe('travel')
    expect(game.rng).not.toBe(g.rng)
    expect(JSON.stringify(buildTravelEvent(g, 'combat', '落霞镇（集镇）', 'travel'))).toBe(JSON.stringify({ game, event }))
  })
})
