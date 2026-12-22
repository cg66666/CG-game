import { describe, expect, it } from 'vitest'
import { hashSeed, nextRandom } from '../../random'
import {
  ACQUAINTANCE_TRADE,
  acquaintanceBuyPrice,
  acquaintanceSellPrice,
  favorFactor,
  itemOnlyChance,
  judgeSwap,
  rollAcquaintancePayMode,
} from './acquaintance'

/** 推进 n 次后的状态，用来验证随机数消耗个数 */
function advance(state: number, n: number): number {
  let s = state
  for (let i = 0; i < n; i++) s = nextRandom(s)[1]
  return s
}

describe('favorFactor', () => {
  it('20→0，60→0.5，100→1，超出截断', () => {
    expect(favorFactor(20)).toBe(0)
    expect(favorFactor(60)).toBe(0.5)
    expect(favorFactor(100)).toBe(1)
    expect(favorFactor(0)).toBe(0)
    expect(favorFactor(-30)).toBe(0)
    expect(favorFactor(250)).toBe(1)
  })
})

describe('itemOnlyChance', () => {
  it('同境界 0.2；高 2 个序号 0.36', () => {
    expect(itemOnlyChance('xingchen', 'xingchen')).toBeCloseTo(0.2)
    expect(itemOnlyChance('rongtian', 'riyue')).toBeCloseTo(0.36)
  })
  it('高很多封顶 0.45，低很多不低于 0.1', () => {
    expect(itemOnlyChance('rongtian', 'lianti')).toBe(0.45)
    expect(itemOnlyChance('lianti', 'rongtian')).toBe(0.1)
  })
  it('对方越高越大（单调不减）', () => {
    const ids = ['lianti', 'xingchen', 'riyue', 'rongtian']
    for (let i = 1; i < ids.length; i++) {
      expect(itemOnlyChance(ids[i], 'xingchen')).toBeGreaterThanOrEqual(itemOnlyChance(ids[i - 1], 'xingchen'))
    }
    expect(itemOnlyChance('rongtian', 'xingchen')).toBeGreaterThan(itemOnlyChance('lianti', 'xingchen'))
  })
})

describe('rollAcquaintancePayMode', () => {
  it('同境界时钱或物约 80%，只消耗 1 个随机数', () => {
    let money = 0
    const n = 2000
    for (let i = 0; i < n; i++) {
      const seed = hashSeed('pm-' + i)
      const [mode, next] = rollAcquaintancePayMode(seed, 'xingchen', 'xingchen')
      expect(next).toBe(advance(seed, 1))
      if (mode === 'moneyOrItem') money++
    }
    expect(money / n).toBeGreaterThan(0.75)
    expect(money / n).toBeLessThan(0.85)
  })
})

describe('买卖价', () => {
  it('估值 1000 两：好感 20/60/100 买价 1000/900/800，卖价 600/750/900', () => {
    expect([20, 60, 100].map((f) => acquaintanceBuyPrice(1000n, f))).toEqual([1000n, 900n, 800n])
    expect([20, 60, 100].map((f) => acquaintanceSellPrice(1000n, f))).toEqual([600n, 750n, 900n])
  })
  it('超大估值保持 3 位有效数字', () => {
    expect(acquaintanceBuyPrice(123456789012345678901234n, 100)).toBe(98800000000000000000000n)
  })
})

describe('judgeSwap', () => {
  it('好感 100、出价与目标等值：大多成交', () => {
    let ok = 0
    for (let i = 0; i < 200; i++) {
      const [v] = judgeSwap(hashSeed('sw-' + i), [1000n], 1000n, 100)
      if (v.accepted) ok++
    }
    expect(ok).toBeGreaterThan(160)
  })

  it('出价远低于目标（1/3）一定 refuse', () => {
    for (let i = 0; i < 200; i++) {
      const [v] = judgeSwap(hashSeed('lo-' + i), [333n], 1000n, 100)
      expect(v.accepted).toBe(false)
      expect(v.mood).toBe('refuse')
    }
  })

  it('模糊区既有成交也有不成交', () => {
    let yes = 0
    let no = 0
    for (let i = 0; i < 400; i++) {
      const [v] = judgeSwap(hashSeed('fz-' + i), [1000n], 1000n, 20)
      if (v.mood !== 'hesitant') continue
      if (v.accepted) yes++
      else no++
    }
    expect(yes).toBeGreaterThan(0)
    expect(no).toBeGreaterThan(0)
  })

  it('同一 rng 同一输入结果相同', () => {
    const seed = hashSeed('same')
    expect(judgeSwap(seed, [500n, 700n], 1500n, 50)).toEqual(judgeSwap(seed, [500n, 700n], 1500n, 50))
  })

  it('随机数消耗 = 件数 + 1', () => {
    const seed = hashSeed('cost')
    for (const k of [1, 2, 3]) {
      const offered = Array.from({ length: k }, () => 800n)
      const [, next] = judgeSwap(seed, offered, 1000n, 60)
      expect(next).toBe(advance(seed, k + 1))
    }
  })

  it('超过 maxOffer 件 throw', () => {
    const offered = Array.from({ length: ACQUAINTANCE_TRADE.swap.maxOffer + 1 }, () => 100n)
    expect(() => judgeSwap(1, offered, 100n, 60)).toThrow()
  })

  it('空数组 refuse、ratio 0，不消耗随机数', () => {
    const [v, next] = judgeSwap(123, [], 1000n, 60)
    expect(v.accepted).toBe(false)
    expect(v.mood).toBe('refuse')
    expect(v.ratio).toBe(0)
    expect(next).toBe(123)
  })
})
