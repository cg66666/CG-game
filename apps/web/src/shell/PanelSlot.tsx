import { useDevEnabled } from '../devmode/useDevSettings'
import { panels, type PanelDef } from '../panels'

const SLOT_LABEL = { left: '左侧面板位', right: '右侧面板位' } as const

export function EmptySlot({ slot }: { slot: PanelDef['slot'] }) {
  return (
    <div className="m-3 grid min-h-32 place-items-center rounded-sm border border-dashed border-line p-4 text-center text-sm leading-relaxed text-ink-soft">
      <div>
        <div className="font-serif-cn tracking-widest">{SLOT_LABEL[slot]}</div>
        <div className="mt-1 text-xs">
          在 <code className="break-all">apps/web/src/panels/index.ts</code> 注册
        </div>
      </div>
    </div>
  )
}

export function PanelView({ panel }: { panel: PanelDef }) {
  const C = panel.component
  return (
    <section aria-label={panel.title} className="border-b border-line p-4">
      <h2 className="m-0 mb-2 font-serif-cn text-sm tracking-[0.3em] text-gold">{panel.title}</h2>
      <C />
    </section>
  )
}

export function PanelSlot({ slot }: { slot: PanelDef['slot'] }) {
  const devEnabled = useDevEnabled()
  const list = panels.filter((p) => p.slot === slot && (!p.devOnly || devEnabled))
  if (list.length === 0) return <EmptySlot slot={slot} />
  return (
    <>
      {list.map((p) => (
        <PanelView key={p.id} panel={p} />
      ))}
    </>
  )
}
