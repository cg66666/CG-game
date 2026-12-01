import { useState } from 'react'
import { useLlmLogs } from '../llm'
import { btnCls } from '../ui'

const KIND_LABEL = { text: '文本', stream: '流式', object: '结构化' } as const

function fmtTime(t: number): string {
  return new Date(t).toLocaleTimeString('zh-CN', { hour12: false })
}

export function CallLogs() {
  const { available, error, logs, clear } = useLlmLogs()
  const [openId, setOpenId] = useState<string | null>(null)

  if (!available) {
    return (
      <p className="border-l-2 border-cinnabar pl-3 text-cinnabar">
        LLM 接入层尚未就绪{error ? `（${error}）` : ''}
      </p>
    )
  }

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="m-0 font-serif-cn text-lg">最近调用（{logs.length}）</h2>
        <button type="button" className={btnCls} disabled={logs.length === 0} onClick={clear}>
          清空
        </button>
      </div>
      {logs.length === 0 ? (
        <p className="text-ink-soft">暂无调用记录。</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {logs.map((l) => {
            const open = openId === l.id
            return (
              <li key={l.id} className="border-b border-line">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpenId(open ? null : l.id)}
                  className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left text-sm"
                >
                  <span className="text-ink-soft tabular-nums">{fmtTime(l.startedAt)}</span>
                  <span className={l.ok ? 'text-gold' : 'text-cinnabar'}>{l.ok ? '成功' : '失败'}</span>
                  <span className="break-all">{l.label ?? '（无标签）'}</span>
                  <span className="text-ink-soft">
                    {l.tier} · {l.model} · {KIND_LABEL[l.kind]}
                  </span>
                  <span className="text-ink-soft tabular-nums">{l.durationMs} ms</span>
                  {l.usage?.totalTokens !== undefined && (
                    <span className="text-ink-soft tabular-nums">{l.usage.totalTokens} tokens</span>
                  )}
                </button>
                {open && (
                  <div className="pb-3 text-sm">
                    {l.error && <p className="text-cinnabar">{l.error}</p>}
                    <h3 className="m-0 mb-1 text-xs tracking-widest text-gold">messages</h3>
                    <pre className="m-0 mb-3 max-h-80 overflow-auto border border-line bg-paper-2 p-2 text-xs leading-relaxed break-words whitespace-pre-wrap">
                      {l.messages.map((m) => `[${m.role}]\n${m.content}`).join('\n\n')}
                    </pre>
                    <h3 className="m-0 mb-1 text-xs tracking-widest text-gold">
                      output{l.repairs ? `（修复重试 ${l.repairs} 次）` : ''}
                    </h3>
                    <pre className="m-0 max-h-80 overflow-auto border border-line bg-paper-2 p-2 text-xs leading-relaxed break-words whitespace-pre-wrap">
                      {l.output ?? '（无输出）'}
                    </pre>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
