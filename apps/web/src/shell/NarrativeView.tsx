import { useEffect, useRef } from 'react'
import type { EntryKind, NarrativeEntry } from './types'

const KIND_STYLE: Record<EntryKind, string> = {
  // 旁白：衬线、首行缩进、宽松行高
  narration: 'font-serif-cn text-[1.0625rem] leading-[1.9] indent-8 text-ink',
  // 玩家行动：朱砂色，左侧竖线
  action: 'font-serif-cn text-base leading-[1.8] border-l-2 border-cinnabar pl-3 text-cinnabar',
  // 系统提示：居中小字
  system: 'text-center text-xs leading-[1.8] tracking-widest text-ink-soft',
}

export function NarrativeView({ entries }: { entries: NarrativeEntry[] }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (el) el.scrollTo({ top: el.scrollHeight })
  }, [entries])

  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-6">
      <div role="log" aria-live="polite" className="mx-auto flex max-w-160 flex-col gap-4">
        {entries.map((e) => (
          <p key={e.id} data-kind={e.kind} className={`fade-in m-0 ${KIND_STYLE[e.kind]}`}>
            {e.kind === 'action' ? `› ${e.text}` : e.text}
          </p>
        ))}
      </div>
    </div>
  )
}
