import { useDevEnabled } from '../devmode/useDevSettings'
import { panels } from '../panels'

// 标签 id 不符合模块 id 规则 /^[a-z][a-z0-9-]*$/，不会与任何面板 id 冲突
export const PLAY_TAB = '__play__'
export const PANELS_TAB = '__panels__'

export function MobileTabBar({ tab, onChange }: { tab: string; onChange: (t: string) => void }) {
  const devEnabled = useDevEnabled()
  const visible = panels.filter((p) => !p.devOnly || devEnabled)
  const tabs =
    visible.length > 0
      ? [{ id: PLAY_TAB, label: '推演' }, ...visible.map((p) => ({ id: p.id, label: p.shortTitle ?? p.title }))]
      : [
          { id: PLAY_TAB, label: '推演' },
          { id: PANELS_TAB, label: '面板' },
        ]
  return (
    <nav
      aria-label="底部标签"
      className="flex shrink-0 border-t border-line bg-paper-2 pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:hidden"
    >
      {tabs.map((t) => {
        const active = t.id === tab
        return (
          <button
            key={t.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => onChange(t.id)}
            className={`min-h-12 min-w-0 flex-1 truncate border-t-2 px-2 font-serif-cn text-sm tracking-[0.25em] ${
              active ? 'border-cinnabar text-cinnabar' : 'border-transparent text-ink-soft'
            }`}
          >
            {t.label}
          </button>
        )
      })}
    </nav>
  )
}
