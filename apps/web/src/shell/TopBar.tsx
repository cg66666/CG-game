import { useEffect, useRef, useState } from 'react'

const MENU_ITEMS = ['新游戏', '存档', '设置']

export function TopBar() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <header className="relative z-20 flex shrink-0 items-center gap-3 border-b border-line bg-paper-2 pt-[env(safe-area-inset-top)] pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))]">
      <div className="flex h-14 items-center gap-2.5">
        <span
          aria-hidden
          className="grid h-8 w-8 place-items-center rounded-[3px] bg-cinnabar font-serif-cn text-lg leading-none text-paper"
        >
          仙
        </span>
        <h1 className="m-0 font-serif-cn text-lg font-semibold tracking-[0.2em] whitespace-nowrap">
          文字修仙
          <span className="hidden text-sm font-normal tracking-normal text-ink-soft sm:inline">（暂名）</span>
        </h1>
      </div>

      <div className="hidden min-w-0 flex-1 justify-center sm:flex">
        <div className="max-w-full truncate rounded-sm border border-dashed border-line px-4 py-1 text-xs tracking-widest text-ink-soft">
          状态栏位 · 境界 / 时间
        </div>
      </div>
      <div className="flex-1 sm:hidden" />

      <div ref={ref} className="relative">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="菜单"
          onClick={() => setOpen((v) => !v)}
          className="grid h-11 w-11 place-items-center rounded-sm text-ink hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-gold"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M3 5.5h14M3 10h14M3 14.5h14" />
          </svg>
        </button>
        {open && (
          <ul
            role="menu"
            className="fade-in absolute top-full right-0 m-0 mt-1 w-44 list-none border border-line bg-paper-2 py-1 pl-0 shadow-lg"
          >
            {MENU_ITEMS.map((label) => (
              <li key={label} role="none">
                <button
                  type="button"
                  role="menuitem"
                  disabled
                  className="flex min-h-11 w-full cursor-not-allowed items-center justify-between px-4 text-sm text-ink-soft opacity-70"
                >
                  <span>{label}</span>
                  <span className="text-xs text-gold">待实现</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </header>
  )
}
