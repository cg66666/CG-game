import { ACT_INPUT_MAX } from '@cg-game/engine'
import { useState, type FormEvent } from 'react'

const BTN =
  'min-h-11 rounded-sm border border-gold/60 px-4 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50'

interface Props {
  actions: string[]
  /** 点了行动按钮 */
  onAction: (action: string) => void
  /** 自由输入发送 */
  onSubmit: (text: string) => void
  /** 正在推演或正忙：输入框和发送按钮置灰 */
  busy: boolean
  /** 待确认的提议；null 表示没有 */
  proposal: string | null
  onAccept: () => void
  onDecline: () => void
}

export function ActionBar({ actions, onAction, onSubmit, busy, proposal, onAccept, onDecline }: Props) {
  const [text, setText] = useState('')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const t = text.trim()
    if (!t || busy) return
    onSubmit(t)
    setText('')
  }

  return (
    <div className="shrink-0 border-t border-line bg-paper-2 pt-3 pr-[max(1rem,env(safe-area-inset-right))] pb-3 pl-[max(1rem,env(safe-area-inset-left))] md:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto flex max-w-160 flex-col gap-3">
        {proposal !== null && (
          <div data-testid="act-proposal" className="flex flex-wrap items-center gap-2">
            <p role="status" className="m-0 min-w-0 flex-1 basis-full font-serif-cn md:basis-48 text-base text-ink">
              {proposal}
            </p>
            <button type="button" data-testid="act-accept" className={`${BTN} border-cinnabar text-cinnabar`} disabled={busy} onClick={onAccept}>
              就这么办
            </button>
            <button type="button" data-testid="act-decline" className={BTN} onClick={onDecline}>
              作罢
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {actions.map((a) => (
            <button key={a} type="button" onClick={() => onAction(a)} className={BTN}>
              {a}
            </button>
          ))}
        </div>
        <form onSubmit={submit} className="flex gap-2">
          <input
            data-testid="act-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={busy}
            maxLength={ACT_INPUT_MAX}
            placeholder="想做什么？如：在溪边坐一会儿、打坐十年"
            aria-label="自由输入行动"
            enterKeyHint="send"
            className="min-h-11 min-w-0 flex-1 rounded-sm border border-line bg-paper px-3 text-base text-ink placeholder:text-ink-soft focus:border-gold focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          />
          <button
            type="submit"
            data-testid="act-send"
            disabled={busy}
            className="min-h-11 min-w-16 rounded-sm bg-cinnabar px-4 text-sm tracking-widest text-paper focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50"
          >
            发送
          </button>
        </form>
      </div>
    </div>
  )
}
