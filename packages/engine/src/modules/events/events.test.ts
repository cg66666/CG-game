import { describe, expect, it } from 'vitest'
import { newGame } from '../../game'
import { nextRandom } from '../../random'
import { TRAVEL_EVENTS } from '../map/data'
import { devEventOverrides, parseDevSettings } from '../../../../../apps/web/src/devmode/parse'
import { tradeWhoOfContent, tradeContentOfWho } from '../trade'
import combatSrc from '../../../../../apps/web/src/events/combat.ts?raw'
import encounterSrc from '../../../../../apps/web/src/events/encounter.ts?raw'
import indexSrc from '../../../../../apps/web/src/events/index.ts?raw'
import questSrc from '../../../../../apps/web/src/events/quest.ts?raw'
import sectSrc from '../../../../../apps/web/src/events/sect.ts?raw'
import socialSrc from '../../../../../apps/web/src/events/social.ts?raw'
import tradeSrc from '../../../../../apps/web/src/events/trade.ts?raw'
import {
  ENGINE_EVENT_HANDLERS,
  EVENT_TABLE,
  EVENT_TYPES,
  buildTravelEvent,
  contentPathTitle,
  eventTitle,
  listEventContents,
  parseEventContentKey,
  parseSceneHeader,
  resolveEventContent,
  rollContentPath,
  placeholderResultText,
  rollAvoidable,
  rollEventType,
  type EventType,
} from '.'

const WEB_SOURCES: Record<EventType, string> = {
  combat: combatSrc,
  social: socialSrc,
  trade: tradeSrc,
  encounter: encounterSrc,
  quest: questSrc,
  sect: sectSrc,
}

describe('事件类型表', () => {
  it('六种类型（用户 2026-12-04 定：十种合并成五种，再新增任务），概率合计为 1，每种都有名称、预兆和占位结果文字', () => {
    expect([...EVENT_TYPES]).toEqual(['combat', 'encounter', 'quest', 'sect', 'trade', 'social'])
    expect(Object.keys(EVENT_TABLE).sort()).toEqual([...EVENT_TYPES].sort())
    expect(EVENT_TYPES.reduce((s, t) => s + EVENT_TABLE[t].chance, 0)).toBeCloseTo(1, 9)
    for (const t of EVENT_TYPES) {
      const d = EVENT_TABLE[t]
      expect(d.name.length).toBeGreaterThan(0)
      expect(d.placeholder).toBe(`（${d.name}模块尚未接入，此事暂且略过）`)
      if (t !== 'combat') expect(d.omen.length).toBeGreaterThan(5)
    }
    expect(EVENT_TABLE.combat.chance).toBe(0.05) // 从 0.263 降下来
    expect(resolveEventContent('combat', ['skirmish'])!.avoidable).toBe('roll')
    // 第一层模块概率（用户 2026-12-08 定）：奇遇 0.25、任务 0.35、交易 0.15、交际 0.10、宗门 0.10、战斗 0.05
    expect(EVENT_TABLE.encounter.chance).toBe(0.25)
    expect(EVENT_TABLE.quest.chance).toBe(0.35)
    expect(EVENT_TABLE.quest.name).toBe('任务')
    expect(EVENT_TABLE.sect.chance).toBe(0.1)
    expect(EVENT_TABLE.sect.omen).not.toBe(EVENT_TABLE.quest.omen)
    expect(EVENT_TABLE.trade.chance).toBe(0.15)
    expect(EVENT_TABLE.social.chance).toBe(0.1)
    // 出卡的内容：除战斗（roll）和历险·天灾（never）外都可避开
    for (const t of EVENT_TYPES) {
      for (const o of listEventContents(t)) {
        if (o.container) continue
        const c = resolveEventContent(t, o.path)!
        const want = t === 'combat' ? 'roll' : o.key === 'encounter/adventure/calamity' || o.key === 'social/acquaintance/ambush' ? 'never' : 'always'
        if (c.card) expect(c.avoidable, o.key).toBe(want)
      }
    }
    expect(placeholderResultText('social')).toBe('（交际模块尚未接入，此事暂且略过）')
  })

  it('被合并掉的旧类型不在表里，也掷不出来', () => {
    const old = ['treasure', 'explore', 'enlightenment', 'calamity']
    for (const t of old) {
      expect((EVENT_TYPES as readonly string[]).includes(t)).toBe(false)
      expect(t in EVENT_TABLE).toBe(false)
    }
    const seen = new Set<string>()
    for (let i = 0; i < 20_000; i++) seen.add(rollEventType((i * 2654435761) >>> 0)[0])
    expect([...seen].sort()).toEqual([...EVENT_TYPES].sort())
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

  it('rollEventType 的 forceType：直接返回该类型，仍只消耗一个随机数；不给则与原来一致', () => {
    for (const t of EVENT_TYPES) {
      expect(rollEventType(12345, t)).toEqual([t, nextRandom(12345)[1]])
    }
    expect(rollEventType(12345, undefined)).toEqual(rollEventType(12345))
  })

  it('rollEventType 同样的状态结果相同，只消耗一个随机数', () => {
    expect(rollEventType(12345)).toEqual(rollEventType(12345))
    expect(rollEventType(12345)[1]).toBe(nextRandom(12345)[1])
  })

  it('可避免：always 一定可避免、never 一定不可避免（都不消耗随机数），roll 按 unavoidableChance', () => {
    for (let i = 0; i < 200; i++) {
      expect(rollAvoidable('always', i)).toEqual([true, i])
      expect(rollAvoidable('never', i)).toEqual([false, i])
    }
    const N = 20_000
    let un = 0
    for (let i = 0; i < N; i++) if (!rollAvoidable('roll', (i * 2654435761) >>> 0)[0]) un++
    expect(Math.abs(un / N - TRAVEL_EVENTS.unavoidableChance)).toBeLessThan(0.015)
  })
})

describe('事件入口表', () => {
  const g = newGame('events')

  it('引擎侧入口覆盖全部类型：除战斗、奇遇、交际外都是 null（模块待作者定义）', () => {
    expect(Object.keys(ENGINE_EVENT_HANDLERS).sort()).toEqual([...EVENT_TYPES].sort())
    for (const t of EVENT_TYPES) expect(ENGINE_EVENT_HANDLERS[t] === null).toBe(!['combat', 'encounter', 'social'].includes(t))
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
    expect(questSrc).toContain("'quest'")
  })

  it('占位模块（只有一项内容）：生成的事件只带路径和预兆文字，不花时间、不消耗随机数', () => {
    for (const t of ['quest', 'sect'] as const) {
      const { game, event } = buildTravelEvent(g, t, '某地', 'wander')
      expect(event).toEqual({ type: t, path: [t], avoidable: true, context: 'wander', omen: EVENT_TABLE[t].omen })
      expect(game.time).toEqual(g.time)
      expect(game.realm).toEqual(g.realm)
      expect(game.rng).toBe(g.rng) // 只有一项内容：不消耗随机数
    }
  })

  it('交际：没有人脉时生人四档照常抽，只多掷一次档位；强制内容按强制的来，熟人权重 0 但可以强制', () => {
    const { game, event } = buildTravelEvent(g, 'social', '某地', 'wander')
    expect(event).toMatchObject({ type: 'social', avoidable: true, context: 'wander' })
    expect(event!.path[0]).toBe('stranger')
    expect(['choice', 'pass', 'nod', 'fight']).toContain(event!.path[1])
    expect(game.rng).toBe(nextRandom(g.rng)[1])
    const forced = buildTravelEvent(g, 'social', '某地', 'wander', undefined, ['stranger', 'fight'])
    expect(forced.event).toMatchObject({ path: ['stranger', 'fight'], omen: resolveEventContent('social', ['stranger', 'fight'])!.omen })
    expect(forced.game.rng).toBe(g.rng)
    // 人脉里没有活人：强制熟人也按无事处理
    expect(buildTravelEvent(g, 'social', '某地', 'wander', undefined, ['acquaintance']).event).toBeNull()
  })

  it('奇遇·机缘：交给机缘的入口直接结算，不出事件卡；运为 0 时强制机缘按无事处理', () => {
    // 运放到上限：「转运」（不扣运）会改成修为，任何结果都扣运
    const { game, event } = buildTravelEvent({ ...g, luck: 100 }, 'encounter', '某地', 'travel', undefined, ['fortune'])
    expect(event).toMatchObject({ type: 'encounter', path: ['fortune'], avoidable: false, context: 'travel' })
    if (!event || event.type !== 'encounter') return
    expect(event.incident!.luckCost).toBeGreaterThan(0)
    expect(game.luck).toBe(100 - event.incident!.luckCost)
    const dry = buildTravelEvent({ ...g, luck: 0 }, 'encounter', '某地', 'travel', undefined, ['fortune'])
    expect(dry.event).toBeNull()
  })

  it('奇遇·历险：出事件卡和各自的预兆，不结算；寻宝、探险可避开，天灾不可避开', () => {
    for (const [id, avoidable] of [['treasure', true], ['explore', true], ['calamity', false]] as const) {
      const { game, event } = buildTravelEvent({ ...g, luck: 50 }, 'encounter', '某地', 'wander', undefined, ['adventure', id])
      expect(event).toEqual({ type: 'encounter', path: ['adventure', id], avoidable, context: 'wander', omen: resolveEventContent('encounter', ['adventure', id])!.omen })
      expect(game.luck).toBe(50)
      expect(game.time).toEqual(g.time)
    }
    const omens = ['treasure', 'explore', 'calamity'].map((id) => resolveEventContent('encounter', ['adventure', id])!.omen)
    expect(new Set(omens).size).toBe(3)
    for (const o of omens) expect(o.length).toBeGreaterThan(5)
  })

  it('战斗：交给引擎侧入口，生成安排和推测，地形取事件发生的地点，按 roll 定能否避开', () => {
    const { game, event } = buildTravelEvent(g, 'combat', '落霞镇（集镇）', 'travel')
    expect(event?.type).toBe('combat')
    if (!event || event.type !== 'combat') return
    expect(event.plan.terrain).toBe('落霞镇（集镇）')
    expect(event.estimate.risk.label.length).toBeGreaterThan(0)
    expect(event.context).toBe('travel')
    expect(game.rng).not.toBe(g.rng)
    expect(JSON.stringify(buildTravelEvent(g, 'combat', '落霞镇（集镇）', 'travel'))).toBe(JSON.stringify({ game, event }))
  })
})

describe('开发模式设置里的强制事件类型（apps/web/src/devmode/parse.ts）', () => {
  const load = (forceEvent: unknown) => parseDevSettings(JSON.stringify({ enabled: true, forceEvent })).forceEvent

  it('只认现有的类型；旧版合并掉的类型、乱写的值一律按 null（正常掷）', () => {
    for (const t of EVENT_TYPES) expect(load(t)).toBe(t)
    for (const t of ['treasure', 'explore', 'enlightenment', 'calamity', 'nope', '', 5, null, {}]) expect(load(t)).toBeNull()
    expect(parseDevSettings(JSON.stringify({ enabled: true, forceEvent: 'calamity' })).enabled).toBe(true)
    expect(parseDevSettings(null).forceEvent).toBeNull()
    expect(parseDevSettings('不是 JSON').enabled).toBe(false)
  })
})

describe('parseSceneHeader：机缘叙事第一行的「场景｜意象」', () => {
  it('表头收齐前不显示，收齐后取出场景并从正文里去掉', () => {
    expect(parseSceneHeader('')).toEqual({ header: null, body: '', ready: false })
    expect(parseSceneHeader('场景：蔓延')).toEqual({ header: null, body: '', ready: false })
    expect(parseSceneHeader('场景：蔓延河畔｜夕照\n你沿河')).toEqual({ header: { scene: '蔓延河畔', mood: '夕照' }, body: '你沿河', ready: true })
    expect(parseSceneHeader('【场景：五谷庙殿角|香灰未冷】\n\n殿角')).toMatchObject({ header: { scene: '五谷庙殿角', mood: '香灰未冷' }, body: '殿角' })
    expect(parseSceneHeader('场景：渡口｜霜落芦花', true)).toEqual({ header: { scene: '渡口', mood: '霜落芦花' }, body: '', ready: true })
  })

  it('模型没照格式写：整段当正文', () => {
    expect(parseSceneHeader('你行至溪边')).toEqual({ header: null, body: '你行至溪边', ready: true })
    expect(parseSceneHeader('你行至溪边，\n忽见')).toMatchObject({ header: null, body: '你行至溪边，\n忽见' })
    expect(parseSceneHeader('场景描写如下\n正文')).toMatchObject({ header: null, body: '场景描写如下\n正文' })
    expect(parseSceneHeader('场景' + '很'.repeat(50))).toMatchObject({ ready: true, header: null })
  })
})

describe('两层概率表（用户 2026-12-08 定）', () => {
  const g = { ...newGame('two-layer'), luck: 50 }
  /** 大量种子下统计某个模块里抽到的路径 */
  const tally = (game: typeof g, type: EventType, n: number) => {
    const count: Record<string, number> = {}
    for (let i = 0; i < n; i++) {
      const r = rollContentPath({ ...game, rng: (i * 2654435761 + 17) >>> 0 }, type)
      const k = r.path ? r.path.join('/') : 'null'
      count[k] = (count[k] ?? 0) + 1
    }
    return count
  }

  it('每个模块都有内容表；第一层概率合计为 1', () => {
    expect(Object.fromEntries(EVENT_TYPES.map((t) => [t, EVENT_TABLE[t].chance]))).toEqual({
      combat: 0.05, encounter: 0.25, quest: 0.35, sect: 0.1, trade: 0.15, social: 0.1,
    })
    expect(listEventContents('combat').map((o) => o.key)).toEqual(['combat/skirmish'])
    expect(listEventContents('quest').map((o) => o.key)).toEqual(['quest/quest'])
    expect(listEventContents('sect').map((o) => o.key)).toEqual(['sect/sect'])
    expect(listEventContents('social').map((o) => o.key)).toEqual([
      'social/stranger', 'social/stranger/choice', 'social/stranger/pass', 'social/stranger/nod', 'social/stranger/fight', 'social/acquaintance',
      ...['reunion', 'discuss', 'gift', 'trade', 'clash', 'provoke', 'ambush'].map((k) => `social/acquaintance/${k}`),
    ])
    expect(listEventContents('trade').map((o) => [o.key, o.label])).toEqual([
      ['trade/merchant', '普通行商'], ['trade/bandit', '劫匪假扮'], ['trade/mystic', '神秘商人'],
    ])
    expect(listEventContents('encounter').map((o) => [o.key, o.label, o.container])).toEqual([
      ['encounter/fortune', '机缘', false],
      ['encounter/adventure', '历险', true],
      ['encounter/adventure/treasure', '历险·寻宝', false],
      ['encounter/adventure/explore', '历险·探险', false],
      ['encounter/adventure/calamity', '历险·天灾', false],
    ])
  })

  it('奇遇内：机缘 0.2083、历险 0.7917（机缘每次游历约 5%）；历险内：寻宝 0.475、探险 0.475、天灾 0.05', () => {
    const N = 40_000
    const c = tally(g, 'encounter', N)
    expect(Math.abs((c['fortune'] ?? 0) / N - 0.2083)).toBeLessThan(0.008)
    const adv = N - (c['fortune'] ?? 0)
    expect(Math.abs(adv / N - 0.7917)).toBeLessThan(0.008)
    expect(Math.abs((c['adventure/treasure'] ?? 0) / adv - 0.475)).toBeLessThan(0.012)
    expect(Math.abs((c['adventure/explore'] ?? 0) / adv - 0.475)).toBeLessThan(0.012)
    expect(Math.abs((c['adventure/calamity'] ?? 0) / adv - 0.05)).toBeLessThan(0.005)
  })

  it('运为 0 时奇遇全是历险（机缘不参与抽取）', () => {
    const c = tally({ ...g, luck: 0 }, 'encounter', 5000)
    expect(c['fortune']).toBeUndefined()
    expect(c['null']).toBeUndefined()
    expect((c['adventure/treasure'] ?? 0) + (c['adventure/explore'] ?? 0) + (c['adventure/calamity'] ?? 0)).toBe(5000)
  })

  it('交易来人：普通行商 0.7916、劫匪假扮 0.1042、神秘商人 0.1042（后两者每次游历各约 1.5%），换算成交易的来人', () => {
    const N = 40_000
    const c = tally(g, 'trade', N)
    expect(Math.abs((c['merchant'] ?? 0) / N - 0.7916)).toBeLessThan(0.01)
    expect(Math.abs((c['bandit'] ?? 0) / N - 0.1042)).toBeLessThan(0.008)
    expect(Math.abs((c['mystic'] ?? 0) / N - 0.1042)).toBeLessThan(0.008)
    expect([tradeWhoOfContent('merchant'), tradeWhoOfContent('bandit'), tradeWhoOfContent('mystic'), tradeWhoOfContent(undefined)]).toEqual(['normal', 'bandit', 'mystic', 'normal'])
    expect([tradeContentOfWho('normal'), tradeContentOfWho('bandit'), tradeContentOfWho('mystic')]).toEqual(['merchant', 'bandit', 'mystic'])
  })

  it('只有一项可用时不消耗随机数；多项时只消耗一个；同样的状态结果相同', () => {
    expect(rollContentPath(g, 'combat')).toEqual({ path: ['skirmish'], rng: g.rng })
    expect(rollContentPath(g, 'trade').rng).toBe(nextRandom(g.rng)[1])
    // 奇遇：抽到历险再抽子内容，共两个随机数
    for (let i = 0; i < 50; i++) {
      const s = { ...g, rng: i * 7919 + 1 }
      const r = rollContentPath(s, 'encounter')
      expect(rollContentPath(s, 'encounter')).toEqual(r)
      expect(r.rng).toBe(r.path![0] === 'fortune' ? nextRandom(s.rng)[1] : nextRandom(nextRandom(s.rng)[1])[1])
    }
  })

  it('强制内容：整条路径、只写前几层（余下照常抽）、表里没有的 id 忽略；强制不可用的内容按无事处理', () => {
    for (let i = 0; i < 50; i++) {
      const s = { ...g, rng: i * 31 + 5 }
      expect(rollContentPath(s, 'encounter', ['adventure', 'calamity']).path).toEqual(['adventure', 'calamity'])
      expect(rollContentPath(s, 'encounter', ['adventure']).path![0]).toBe('adventure')
      expect(rollContentPath(s, 'trade', ['bandit']).path).toEqual(['bandit'])
      expect(rollContentPath(s, 'trade', ['nope']).path).toEqual(rollContentPath(s, 'trade').path)
      expect(rollContentPath({ ...s, luck: 0 }, 'encounter', ['fortune']).path).toBeNull()
    }
  })

  it('buildTravelEvent 接收强制路径（rollTravelEvent / wander 经 overrides.forceContent 传进来，见 map 模块的单测）；可避免仍按内容表', () => {
    const r = buildTravelEvent(g, 'encounter', '某地', 'travel', undefined, ['adventure', 'calamity'])
    expect(r.event).toMatchObject({ type: 'encounter', path: ['adventure', 'calamity'], avoidable: false })
    const t = buildTravelEvent(g, 'trade', '某地', 'travel', undefined, ['mystic'])
    expect(t.event).toMatchObject({ type: 'trade', path: ['mystic'], avoidable: true, omen: EVENT_TABLE.trade.omen })
  })

  it('事件卡标题与占位文字：多层写完整路径；只有一项内容的模块只写模块名；交易的来人不进标题', () => {
    expect(eventTitle({ type: 'encounter', path: ['adventure', 'treasure'] })).toBe('【奇遇·历险·寻宝】')
    expect(eventTitle({ type: 'encounter', path: ['adventure', 'calamity'] })).toBe('【奇遇·历险·天灾】')
    expect(eventTitle({ type: 'encounter', path: ['fortune'] })).toBe('【奇遇·机缘】')
    expect(eventTitle({ type: 'quest', path: ['quest'] })).toBe('【任务】')
    expect(eventTitle({ type: 'combat', path: ['skirmish'] })).toBe('【战斗】')
    expect(eventTitle({ type: 'trade', path: ['bandit'] })).toBe('【交易】')
    expect(eventTitle({ type: 'trade', path: ['merchant'] })).toBe('【交易】')
    expect(eventTitle({ type: 'social' } as never)).toBe('【交际】') // 旧存档里没有路径
    expect(contentPathTitle('encounter', ['adventure', 'explore'])).toBe('历险·探险')
    expect(placeholderResultText('encounter', ['adventure', 'treasure'])).toBe('（历险·寻宝尚未接入，此事暂且略过）')
    expect(placeholderResultText('encounter', ['adventure', 'calamity'])).toBe('（历险·天灾尚未接入，此事暂且略过）')
    expect(placeholderResultText('quest', ['quest'])).toBe('（任务模块尚未接入，此事暂且略过）')
    expect(placeholderResultText('trade', ['bandit'])).toBe('（交易模块尚未接入，此事暂且略过）')
    expect(placeholderResultText('social')).toBe('（交际模块尚未接入，此事暂且略过）')
  })

  it('解析内容 key：认识的返回模块和路径，不认识的返回 null', () => {
    expect(parseEventContentKey('encounter/adventure/calamity')).toEqual({ type: 'encounter', path: ['adventure', 'calamity'] })
    expect(parseEventContentKey('encounter/adventure')).toEqual({ type: 'encounter', path: ['adventure'] })
    expect(parseEventContentKey('trade/bandit')).toEqual({ type: 'trade', path: ['bandit'] })
    for (const bad of ['encounter/incident', 'encounter', 'nope/x', 'encounter/adventure/x', '', 5, null, {}]) expect(parseEventContentKey(bad)).toBeNull()
  })
})

describe('开发模式的强制内容（apps/web/src/devmode）', () => {
  const load = (o: object) => parseDevSettings(JSON.stringify({ enabled: true, ...o }))

  it('forceContent：认识的值保留，旧值和乱值按 null；默认 null；旧的 tradeWho 照常解析', () => {
    expect(load({ forceContent: 'encounter/adventure/calamity' }).forceContent).toBe('encounter/adventure/calamity')
    expect(load({ forceContent: 'trade/mystic' }).forceContent).toBe('trade/mystic')
    for (const bad of ['encounter/incident', 'calamity', 'x/y', '', 3, null, {}]) expect(load({ forceContent: bad }).forceContent).toBeNull()
    expect(load({}).forceContent).toBeNull()
    expect(parseDevSettings(null).forceContent).toBeNull()
    expect(load({ tradeWho: 'bandit' }).tradeWho).toBe('bandit')
  })

  it('devEventOverrides：forceContent 转成按模块的强制路径；tradeWho 映射成强制交易内容（forceContent 选了交易时以它为准）', () => {
    const ov = (o: object) => devEventOverrides(load(o))
    expect(ov({ forceEvent: 'encounter', forceContent: 'encounter/adventure/calamity' })).toEqual({ forceType: 'encounter', forceContent: { encounter: ['adventure', 'calamity'] } })
    expect(ov({ tradeWho: 'bandit' })).toEqual({ forceContent: { trade: ['bandit'] } })
    expect(ov({ tradeWho: 'normal', forceContent: 'trade/mystic' })).toEqual({ forceContent: { trade: ['mystic'] } })
    expect(ov({ tradeWho: 'mystic', forceContent: 'encounter/fortune' })).toEqual({ forceContent: { trade: ['mystic'], encounter: ['fortune'] } })
    expect(ov({ forceContent: 'encounter/incident' })).toBeUndefined()
    expect(ov({ alwaysEvent: true })).toEqual({ alwaysEvent: true })
  })
})
