import { describe, expect, it } from 'vitest'
import { EVENT_TABLE, EVENT_TYPES, WANDER, listEventContents } from '@cg-game/engine'
import { LINKS, NODES, NODE_BY_ID, formatPercent, nodeProbability, pathProbability } from './data'

const prob = (id: string) => nodeProbability(NODE_BY_ID.get(id)!)?.value

describe('模块链图数据', () => {
  it('概率与引擎表一致：机缘约 5%、任务约 33.6%、劫匪假扮约 1.5%', () => {
    expect(prob('fortune')).toBeCloseTo(0.05, 3)
    expect(prob('quest')).toBeCloseTo(0.336, 6)
    expect(prob('bandit')).toBeCloseTo(0.015, 3)
    expect(prob('adventure')).toBeCloseTo(0.19, 2)
    expect(prob('sect')).toBeCloseTo(0.096, 6)
    expect(prob('trade1')).toBeCloseTo(0.144, 6)
    expect(prob('combat')).toBeCloseTo(0.048, 6)
    expect(prob('social')).toBeCloseTo(0.096, 6)
    expect(prob('events')).toBeCloseTo(1 - WANDER.noEventChance, 10)
  })

  it('各模块概率之和加上无事概率为 1', () => {
    const modules = EVENT_TYPES.map((t) => pathProbability([t])!)
    const sum = modules.reduce((s, v) => s + v, 0) + WANDER.noEventChance
    expect(sum).toBeCloseTo(1, 10)
  })

  it('子项概率之和等于父项：历险三项、交易三项、机缘三类', () => {
    expect(prob('treasure')! + prob('explore')! + prob('calamity')!).toBeCloseTo(prob('adventure')!, 10)
    expect(prob('merchant')! + prob('bandit')! + prob('mystic')!).toBeCloseTo(prob('trade1')!, 6)
    expect(prob('enlightenment')! + prob('goodLuck')! + prob('setback')!).toBeCloseTo(prob('fortune')!, 10)
    expect(prob('fortune')! + prob('adventure')!).toBeCloseTo(pathProbability(['encounter'])!, 10)
  })

  it('每个带事件表路径的节点都能在引擎表里找到，且引擎表的每个具体内容都有节点', () => {
    for (const n of NODES.filter((x) => x.path)) expect(pathProbability(n.path!), n.id).not.toBeNull()
    expect(pathProbability(['nope'])).toBeNull()
    expect(pathProbability(['encounter', 'nope'])).toBeNull()
    const covered = new Set(NODES.filter((n) => n.path).map((n) => n.path!.join('/')))
    for (const t of EVENT_TYPES) {
      for (const c of listEventContents(t)) {
        // 每个模块要么整体有节点，要么它的每项内容都有节点
        const moduleCovered = covered.has(t) || covered.has(`${t}/${c.path.join('/')}`) || [...covered].some((k) => k.startsWith(`${t}/${c.path.join('/')}/`))
        expect(moduleCovered, c.key).toBe(true)
      }
      expect(EVENT_TABLE[t].contents.length).toBeGreaterThan(0)
    }
  })

  it('节点 id 唯一、连线两端都存在、没有环（分层布局要求无环）', () => {
    const ids = new Set(NODES.map((n) => n.id))
    expect(ids.size).toBe(NODES.length)
    for (const l of LINKS) {
      expect(ids.has(l.source), `${l.source}→${l.target}`).toBe(true)
      expect(ids.has(l.target), `${l.source}→${l.target}`).toBe(true)
    }
    const out = new Map<string, string[]>()
    for (const l of LINKS) out.set(l.source, [...(out.get(l.source) ?? []), l.target])
    const state = new Map<string, 1 | 2>()
    const visit = (id: string): boolean => {
      if (state.get(id) === 2) return true
      if (state.get(id) === 1) return false
      state.set(id, 1)
      for (const t of out.get(id) ?? []) if (!visit(t)) return false
      state.set(id, 2)
      return true
    }
    for (const n of NODES) expect(visit(n.id), `环经过 ${n.id}`).toBe(true)
  })

  it('交易二期：四项契机都已实现，连线按 游历 → 市集 → 拍卖会 → 截杀 → 战斗 → 赎命 串起来', () => {
    for (const id of ['trade2', 'market', 'auction', 'ambush', 'ransom']) expect(NODE_BY_ID.get(id)?.status, id).toBe('done')
    const has = (source: string, target: string) => LINKS.some((l) => l.source === source && l.target === target)
    expect(has('trade1', 'trade2')).toBe(true)
    expect(has('trade2', 'market')).toBe(true)
    expect(has('travel', 'market')).toBe(true)
    expect(has('market', 'auction')).toBe(true)
    expect(has('auction', 'ambush')).toBe(true)
    expect(has('ambush', 'combat')).toBe(true)
    expect(has('combat', 'ransom')).toBe(true)
    expect(LINKS.some((l) => l.kind === 'planned')).toBe(false)
  })

  it('百分数保留两位小数', () => {
    expect(formatPercent(0.144)).toBe('14.40%')
    expect(formatPercent(0.05)).toBe('5.00%')
  })
})
