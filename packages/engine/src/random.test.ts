import { describe, expect, it } from 'vitest'
import { hashSeed, nextRandom } from './random'

function sequence(seed: string, n: number): number[] {
  let state = hashSeed(seed)
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const [v, next] = nextRandom(state)
    out.push(v)
    state = next
  }
  return out
}

describe('种子随机数', () => {
  it('hashSeed 返回 32 位无符号整数，同种子同结果、不同种子大概率不同', () => {
    const h = hashSeed('修仙')
    expect(Number.isInteger(h)).toBe(true)
    expect(h).toBeGreaterThanOrEqual(0)
    expect(h).toBeLessThan(2 ** 32)
    expect(hashSeed('修仙')).toBe(h)
    expect(hashSeed('修仙2')).not.toBe(h)
  })

  it('同一个种子得到同一串数', () => {
    expect(sequence('abc', 20)).toEqual(sequence('abc', 20))
    expect(sequence('abc', 20)).not.toEqual(sequence('abd', 20))
  })

  it('值都在 [0, 1)，且不是常数', () => {
    const values = sequence('range', 2000)
    for (const v of values) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
    expect(new Set(values).size).toBeGreaterThan(1990)
  })

  it('nextRandom 是纯函数：同一状态重复调用结果一致', () => {
    expect(nextRandom(12345)).toEqual(nextRandom(12345))
  })
})
