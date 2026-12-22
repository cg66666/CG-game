import { LAYER_LABEL, LINKS, LINK_LABEL, NODE_BY_ID, STATUS_LABEL, formatPercent, nodeProbability } from './data'
import type { LinkKind, ModuleNode, Status } from './data'
import { LINK_CSS_COLOR, STATUS_COLOR } from './scene'

interface Props {
  node: ModuleNode
  /** 支撑层被隐藏时，相关列表里不显示支撑层节点 */
  showSupport: boolean
  onSelect: (id: string) => void
  onClose: () => void
}

const KIND_ORDER: LinkKind[] = ['flow', 'effect', 'planned']

/** 星点小圆：白心 + 状态色外圈，点亮的带微光 */
function StarDot({ status, size = 10 }: { status: Status; size?: number }) {
  const c = STATUS_COLOR[status]
  return (
    <span
      className="mm-dot shrink-0"
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle, #fff 0 22%, ${c} 55%)`,
        boxShadow: status === 'placeholder' ? 'none' : `0 0 7px ${c}`,
        opacity: status === 'placeholder' ? 0.75 : 1,
      }}
    />
  )
}

/** 节点详情：桌面在右侧，手机（窄屏）是底部抽屉；夜空玻璃风格 */
export function DetailPanel({ node, showSupport, onSelect, onClose }: Props) {
  const prob = nodeProbability(node)
  const related = LINKS.flatMap((l) => {
    if (l.source !== node.id && l.target !== node.id) return []
    const outgoing = l.source === node.id
    const other = NODE_BY_ID.get(outgoing ? l.target : l.source)
    if (!other || (!showSupport && other.layer === 'support')) return []
    return [{ link: l, other, outgoing }]
  })
  const statusColor = STATUS_COLOR[node.status]

  return (
    <aside
      className="mm-glass mm-panel absolute inset-x-0 bottom-0 z-20 max-h-[58%] overflow-y-auto rounded-t-2xl px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:inset-x-auto sm:top-16 sm:right-3 sm:bottom-3 sm:max-h-none sm:w-80 sm:rounded-2xl"
      aria-label={`${node.name}详情`}
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="mm-title m-0 flex items-center gap-2 text-xl tracking-widest">
          <StarDot status={node.status} size={12} />
          {node.name}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭详情"
          className="mm-btn-ghost -mt-1 -mr-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center text-xl"
        >
          ×
        </button>
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
        <span
          className="rounded-full border px-2 py-0.5"
          style={{
            color: statusColor,
            borderColor: `${statusColor}88`,
            background: `${statusColor}14`,
            boxShadow: node.status === 'placeholder' ? 'none' : `0 0 10px ${statusColor}33`,
          }}
        >
          {STATUS_LABEL[node.status]}
        </span>
        <span className="mm-chip rounded-full px-2 py-0.5">{LAYER_LABEL[node.layer]}</span>
      </div>

      {prob && (
        <p className="mm-soft mt-3 mb-0 text-sm">
          {prob.label}
          <span className="mm-gold ml-2 font-serif-cn text-2xl tracking-wider">{formatPercent(prob.value)}</span>
        </p>
      )}

      <p className="mt-3 mb-0 text-sm leading-relaxed">{node.desc}</p>

      <dl className="mm-rule mt-3 mb-0 grid grid-cols-[3.2rem_1fr] gap-x-2 gap-y-1 border-t pt-3 text-xs">
        <dt className="mm-soft">引擎</dt>
        <dd className="m-0 break-all">{node.engine}</dd>
        <dt className="mm-soft">前端</dt>
        <dd className="m-0 break-all">{node.web}</dd>
      </dl>

      {related.length > 0 && (
        <section className="mt-4">
          <h3 className="mm-soft m-0 mb-1 text-xs tracking-widest">相关模块</h3>
          <ul className="m-0 list-none p-0">
            {KIND_ORDER.flatMap((kind) => related.filter((r) => r.link.kind === kind)).map(({ link, other, outgoing }) => (
              <li key={`${link.source}>${link.target}`}>
                <button
                  type="button"
                  onClick={() => onSelect(other.id)}
                  className="mm-row flex min-h-11 w-full items-center gap-2 py-1 text-left text-sm"
                >
                  <StarDot status={other.status} />
                  <span className="mm-soft shrink-0">{outgoing ? '→' : '←'}</span>
                  <span className="shrink-0">{other.name}</span>
                  <span className="mm-soft min-w-0 flex-1 truncate text-xs">{link.note}</span>
                  <span className="shrink-0 text-xs" style={{ color: LINK_CSS_COLOR[link.kind] }}>
                    {LINK_LABEL[link.kind]}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  )
}
