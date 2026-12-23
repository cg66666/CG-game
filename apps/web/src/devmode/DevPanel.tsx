// 开发面板：开发模式开着时显示在左栏。可以随意修改游戏状态、强制游历事件，方便测试。
// 状态写入走 store 的 setGame（persist 照常存档）；强制项存在 localStorage（settings.ts），游历时由 map/flow.ts 读取。
import { EventSection } from './EventSection'
import { ExpSection } from './ExpSection'
import { InventorySection } from './InventorySection'
import { MarketSection } from './MarketSection'
import { PeopleSection } from './PeopleSection'
import { RealmSection } from './RealmSection'
import { SaveSection } from './SaveSection'
import { WalletSection } from './WalletSection'
import { useDevEnabled } from './useDevSettings'

export function DevPanel() {
  const enabled = useDevEnabled()
  if (!enabled) return null
  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="m-0 text-xs leading-relaxed text-cinnabar">开发模式：以下改动直接写入存档，可在设置页关闭。</p>
      <SaveSection />
      <RealmSection />
      <WalletSection />
      <InventorySection />
      <PeopleSection />
      <EventSection />
      <MarketSection />
      <ExpSection />
    </div>
  )
}
