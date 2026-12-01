import type { AnyGameModule } from './module'

const ID_PATTERN = /^[a-z][a-z0-9-]*$/

/** 模块注册表：保存模块并按依赖关系排出执行顺序 */
export class ModuleRegistry {
  private readonly map = new Map<string, AnyGameModule>()

  constructor(modules: readonly AnyGameModule[] = []) {
    for (const m of modules) this.register(m)
  }

  register(m: AnyGameModule): void {
    if (!ID_PATTERN.test(m.id)) {
      throw new Error(`模块 id 不合法：${m.id}（需小写字母开头，只含小写字母、数字、短横线）`)
    }
    if (this.map.has(m.id)) {
      throw new Error(`模块 id 重复：${m.id}`)
    }
    this.map.set(m.id, m)
  }

  get(id: string): AnyGameModule | undefined {
    return this.map.get(id)
  }

  has(id: string): boolean {
    return this.map.has(id)
  }

  /** 按注册顺序返回副本 */
  list(): AnyGameModule[] {
    return [...this.map.values()]
  }

  /** 按 deps 拓扑排序，被依赖的在前；无依赖关系的保持注册顺序 */
  resolveOrder(): AnyGameModule[] {
    const result: AnyGameModule[] = []
    const done = new Set<string>()
    const path: string[] = []

    const visit = (m: AnyGameModule): void => {
      if (done.has(m.id)) return
      const idx = path.indexOf(m.id)
      if (idx !== -1) {
        throw new Error(`检测到循环依赖：${[...path.slice(idx), m.id].join(' → ')}`)
      }
      path.push(m.id)
      for (const depId of m.deps ?? []) {
        const dep = this.map.get(depId)
        if (!dep) throw new Error(`模块 ${m.id} 依赖的 ${depId} 未注册`)
        visit(dep)
      }
      path.pop()
      done.add(m.id)
      result.push(m)
    }

    for (const m of this.map.values()) visit(m)
    return result
  }
}
