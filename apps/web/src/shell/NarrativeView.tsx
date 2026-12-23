import { useEffect, useRef, useState } from 'react'
import { useAiActivity } from '../llm'
import { describeAi } from './aiActivity'
import { AiLoading } from './AiLoading'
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

  // 机缘（events:incident*）的经历要等模型第一行场景收齐才出字，起名时也没有文字：这段时间在叙事末尾放一个占位行，文字一出来（条目变多）就消失
  const incident = useAiActivity().find((c) => c.label.startsWith('events:incident'))
  const [base, setBase] = useState<{ id: number; len: number } | null>(null)
  if (incident && base?.id !== incident.id) setBase({ id: incident.id, len: entries.length })
  const waiting = incident !== undefined && base?.id === incident.id && entries.length <= base.len

  useEffect(() => {
    const el = ref.current
    if (el) el.scrollTo({ top: el.scrollHeight })
  }, [entries, waiting])

  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-6">
      <div role="log" aria-live="polite" className="mx-auto flex max-w-160 flex-col gap-4">
        {entries.map((e) => (
          <p key={e.id} data-kind={e.kind} className={`fade-in m-0 ${KIND_STYLE[e.kind]}`}>
            {e.kind === 'action' ? `› ${e.text}` : e.text}
          </p>
        ))}
        {waiting && incident && <AiLoading compact key={incident.id} text={describeAi(incident.label).text} className="fade-in justify-center" />}
      </div>
    </div>
  )
}
