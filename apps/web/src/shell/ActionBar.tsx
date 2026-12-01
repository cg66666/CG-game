import { useState, type FormEvent } from 'react'

interface Props {
  actions: string[]
  onSubmit: (text: string) => void
}

export function ActionBar({ actions, onSubmit }: Props) {
  const [text, setText] = useState('')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const t = text.trim()
    if (!t) return
    onSubmit(t)
    setText('')
  }

  return (
    <div className="shrink-0 border-t border-line bg-paper-2 pt-3 pr-[max(1rem,env(safe-area-inset-right))] pb-3 pl-[max(1rem,env(safe-area-inset-left))] md:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto flex max-w-160 flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          {actions.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => onSubmit(a)}
              className="min-h-11 rounded-sm border border-gold/60 px-4 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold"
            >
              {a}
            </button>
          ))}
        </div>
        <form onSubmit={submit} className="flex gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="自由输入你的行动……"
            aria-label="自由输入行动"
            enterKeyHint="send"
            className="min-h-11 min-w-0 flex-1 rounded-sm border border-line bg-paper px-3 text-base text-ink placeholder:text-ink-soft focus:border-gold focus:outline-none"
          />
          <button
            type="submit"
            className="min-h-11 min-w-16 rounded-sm bg-cinnabar px-4 text-sm tracking-widest text-paper focus-visible:outline-2 focus-visible:outline-gold"
          >
            发送
          </button>
        </form>
      </div>
    </div>
  )
}
