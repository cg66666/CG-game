import { useState } from 'react'
import { panels } from '../panels'
import { ActionBar } from './ActionBar'
import { demoActions, demoEntries } from './demo'
import { MobileTabBar, PLAY_TAB } from './MobileTabBar'
import { NarrativeView } from './NarrativeView'
import { EmptySlot, PanelSlot, PanelView } from './PanelSlot'
import { TopBar } from './TopBar'
import type { NarrativeEntry } from './types'
import { useLayout, type Layout } from './useLayout'

let seq = 0
const nextId = () => `e${++seq}-${Date.now()}`

const GRID: Record<Layout, string> = {
  desktop: 'grid grid-cols-[280px_minmax(0,1fr)_300px]',
  tablet: 'grid grid-cols-[minmax(0,1fr)_300px]',
  mobile: 'flex flex-col',
}

const ASIDE = 'min-h-0 overflow-y-auto overscroll-contain bg-paper-2/60'

export function GameShell() {
  const [entries, setEntries] = useState<NarrativeEntry[]>(demoEntries)
  const [tab, setTab] = useState(PLAY_TAB)
  const layout = useLayout()

  const send = (text: string) => {
    setEntries((prev) => [
      ...prev,
      { id: nextId(), kind: 'action', text },
      { id: nextId(), kind: 'system', text: '（推演尚未接入）' },
    ])
  }

  const mobile = layout === 'mobile'
  const showMain = !mobile || tab === PLAY_TAB
  const activePanel = panels.find((p) => p.id === tab)

  // 按当前布局只渲染需要的栏，保证每个面板任何时候最多挂载一份
  return (
    <div className="flex h-dvh flex-col">
      <TopBar />

      <div className={`min-h-0 flex-1 ${GRID[layout]}`}>
        {layout === 'desktop' && (
          <aside className={`${ASIDE} border-r border-line`} aria-label="左侧面板位">
            <PanelSlot slot="left" />
          </aside>
        )}

        {showMain && (
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            <NarrativeView entries={entries} />
            <ActionBar actions={demoActions} onSubmit={send} />
          </main>
        )}

        {layout === 'desktop' && (
          <aside className={`${ASIDE} border-l border-line`} aria-label="右侧面板位">
            <PanelSlot slot="right" />
          </aside>
        )}

        {/* 平板：单侧栏，左右面板位上下叠放 */}
        {layout === 'tablet' && (
          <aside className={`${ASIDE} border-l border-line`} aria-label="侧栏">
            <PanelSlot slot="left" />
            <PanelSlot slot="right" />
          </aside>
        )}

        {/* 手机：面板标签内容 */}
        {mobile && tab !== PLAY_TAB && (
          <div className={`${ASIDE} flex-1`}>
            {activePanel ? (
              <PanelView panel={activePanel} />
            ) : (
              <>
                <EmptySlot slot="left" />
                <EmptySlot slot="right" />
              </>
            )}
          </div>
        )}
      </div>

      {mobile && <MobileTabBar tab={tab} onChange={setTab} />}
    </div>
  )
}
