import { useEffect, useState } from 'react'
import { CombatPanel } from '../combat/CombatPanel'
import { useGameStore } from '../game/store'
import { MapProgressOverlay } from '../map/MapProgressOverlay'
import { TravelEventCard } from '../map/TravelEventCard'
import { localRegionId, useMapSync, wanderIn } from '../map/flow'
import { panels } from '../panels'
import { DeathOverlay } from '../panels/RealmPanel'
import { ActionBar } from './ActionBar'
import { demoActions, WANDER_LOCAL } from './demo'
import { MobileTabBar, PLAY_TAB } from './MobileTabBar'
import { NarrativeView } from './NarrativeView'
import { EmptySlot, PanelSlot, PanelView } from './PanelSlot'
import { TopBar } from './TopBar'
import { useLayout, type Layout } from './useLayout'

const GRID: Record<Layout, string> = {
  desktop: 'grid grid-cols-[280px_minmax(0,1fr)_300px]',
  tablet: 'grid grid-cols-[minmax(0,1fr)_300px]',
  mobile: 'flex flex-col',
}

const ASIDE = 'min-h-0 overflow-y-auto overscroll-contain bg-paper-2/60'

export function GameShell() {
  const entries = useGameStore((s) => s.entries)
  const sendAction = useGameStore((s) => s.sendAction)
  const combatPhase = useGameStore((s) => s.combat?.phase ?? null)
  const inCombat = combatPhase !== null
  const hasPendingEvent = useGameStore((s) => s.pendingEvent !== null)
  useMapSync()
  // 「游历本地」选项走游历流程，其余文字仍是占位
  const send = (text: string) => {
    if (text !== WANDER_LOCAL) return sendAction(text)
    const id = localRegionId(useGameStore.getState().game)
    if (id) void wanderIn(id)
  }
  const [tab, setTab] = useState(PLAY_TAB)
  const layout = useLayout()

  const mobile = layout === 'mobile'

  // 手机上战斗开始（可能从「境界」「地图」标签发起）、进入下一阶段或游历遇到事件时，切回「推演」标签
  useEffect(() => {
    if (mobile && (combatPhase !== null || hasPendingEvent)) setTab(PLAY_TAB)
  }, [mobile, combatPhase, hasPendingEvent])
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
            {inCombat ? <CombatPanel /> : hasPendingEvent ? <TravelEventCard /> : <ActionBar actions={demoActions} onSubmit={send} />}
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
      <DeathOverlay />
      <MapProgressOverlay />
    </div>
  )
}
