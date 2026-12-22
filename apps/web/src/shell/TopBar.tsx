import { useEffect, useRef, useState } from 'react'
import { formatRealmStatus, locationLabel } from '@cg-game/engine'
import { useDevEnabled } from '../devmode/useDevSettings'
import { ageLifespanText, formatNumber } from '../game/format'
import { useGameStore } from '../game/store'

const MENU_ITEM =
  'flex min-h-11 w-full items-center px-4 text-sm text-ink no-underline hover:bg-line/50'

export function TopBar() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const game = useGameStore((s) => s.game)
  const newGame = useGameStore((s) => s.newGame)
  const devEnabled = useDevEnabled()

  const startNewGame = () => {
    setOpen(false)
    if (window.confirm('确定开新游戏吗？当前进度和叙事将被清空。')) newGame()
  }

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
        {devEnabled && (
          <span
            data-testid="dev-badge"
            title="开发模式已开启：可随意修改存档、强制事件（设置页可关闭）"
            className="rounded-sm border border-cinnabar px-1.5 py-0.5 text-[11px] leading-none tracking-wider whitespace-nowrap text-cinnabar"
          >
            开发模式
          </span>
        )}
      </div>

      <div className="flex min-w-0 flex-1 justify-center" aria-label="状态栏">
        <div className="flex max-w-full min-w-0 items-center gap-x-4 truncate text-xs tracking-widest text-ink-soft sm:text-sm">
          <span data-testid="status-realm" className="truncate font-serif-cn text-ink">
            {formatRealmStatus(game.realm)}
          </span>
          {/* 手机上只显示境界状态 */}
          <span className="hidden whitespace-nowrap sm:inline">{ageLifespanText(game)}</span>
          <span className="hidden whitespace-nowrap sm:inline">第 {formatNumber(game.time.year)} 年</span>
          {/* 手机上省略当前位置 */}
          {locationLabel(game) && (
            <span data-testid="status-location" className="hidden whitespace-nowrap sm:inline">
              {locationLabel(game)}
            </span>
          )}
        </div>
      </div>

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
            <li role="none">
              <button type="button" role="menuitem" onClick={startNewGame} className={MENU_ITEM}>
                新游戏
              </button>
            </li>
            <li role="none">
              <button
                type="button"
                role="menuitem"
                disabled
                className="flex min-h-11 w-full cursor-not-allowed items-center px-4 text-sm text-ink-soft opacity-70"
              >
                存档（已自动保存）
              </button>
            </li>
            <li role="none">
              <a role="menuitem" href="#/settings" onClick={() => setOpen(false)} className={MENU_ITEM}>
                设置
              </a>
            </li>
          </ul>
        )}
      </div>
    </header>
  )
}
