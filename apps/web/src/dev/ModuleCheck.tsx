import { ModuleRegistry, modules, type AnyGameModule } from '@cg-game/engine'

function resolve(): { list: AnyGameModule[]; error?: string } {
  try {
    return { list: new ModuleRegistry(modules).resolveOrder() }
  } catch (e) {
    return { list: [], error: e instanceof Error ? e.message : String(e) }
  }
}

/** 模块自检：已注册模块按依赖排序后的列表 */
export function ModuleCheck() {
  const { list, error } = resolve()
  return (
    <div className="leading-relaxed">
      <h2 className="font-serif-cn text-lg">已注册模块（{list.length}）</h2>
      {error ? (
        <p className="text-cinnabar">{error}</p>
      ) : list.length === 0 ? (
        <p>暂无模块，在 packages/engine/src/modules/index.ts 注册</p>
      ) : (
        <ul>
          {list.map((m) => (
            <li key={m.id}>
              <strong>{m.name}</strong> <code>{m.id}</code>
              {m.deps && m.deps.length > 0 && <span>（依赖：{m.deps.join('、')}）</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
