import { describe, expect, it } from 'vitest'
import type { AnyGameModule } from './module'
import { ModuleRegistry } from './registry'
import { templateModule } from './modules/_template'

const mod = (id: string, deps?: string[]): AnyGameModule => ({ id, name: id, deps })
const ids = (r: ModuleRegistry) => r.resolveOrder().map((m) => m.id)

describe('ModuleRegistry', () => {
  it('空注册表返回空数组', () => {
    expect(new ModuleRegistry().resolveOrder()).toEqual([])
  })

  it('重复 id 抛错', () => {
    expect(() => new ModuleRegistry([mod('a'), mod('a')])).toThrow('模块 id 重复：a')
  })

  it('非法 id 抛错', () => {
    for (const bad of ['A', '1a', 'a_b', '', 'a b']) {
      expect(() => new ModuleRegistry([mod(bad)])).toThrow('不合法')
    }
  })

  it('按依赖排序：被依赖的在前', () => {
    const r = new ModuleRegistry([mod('c', ['b']), mod('b', ['a']), mod('a')])
    expect(ids(r)).toEqual(['a', 'b', 'c'])
  })

  it('无依赖时保持注册顺序', () => {
    const r = new ModuleRegistry([mod('x'), mod('b'), mod('m')])
    expect(ids(r)).toEqual(['x', 'b', 'm'])
    expect(r.list().map((m) => m.id)).toEqual(['x', 'b', 'm'])
  })

  it('依赖未注册的模块抛错，信息含两个 id', () => {
    const r = new ModuleRegistry([mod('a', ['b'])])
    expect(() => r.resolveOrder()).toThrow('模块 a 依赖的 b 未注册')
  })

  it('循环依赖抛错并写出环路', () => {
    const r = new ModuleRegistry([mod('a', ['b']), mod('b', ['a'])])
    expect(() => r.resolveOrder()).toThrow('检测到循环依赖：a → b → a')
  })

  it('get / has', () => {
    const r = new ModuleRegistry([mod('a')])
    expect(r.has('a')).toBe(true)
    expect(r.has('z')).toBe(false)
    expect(r.get('a')?.id).toBe('a')
  })

  it('templateModule 可以注册并参与排序', () => {
    const r = new ModuleRegistry([mod('z', ['template']), templateModule])
    expect(ids(r)).toEqual(['template', 'z'])
  })
})
