// 市集与拍卖：三个强制开关（逛市集必有拍卖会、拍得东西必遭截杀、得胜必有赎命）和「就地逛市集」按钮。
// 开关写入 localStorage（经 updateDevSettings），交易模块通过 activeDev() 读取；按钮直接调 trade/flow 的 visitMarket。
import { useGameStore } from '../game/store'
import { canTravelNow } from '../map/flow'
import { visitMarket } from '../trade/flow'
import { btnCls } from '../ui'
import { Section } from './common'
import { updateDevSettings, useDevSettings } from './useDevSettings'

export function MarketSection() {
  const dev = useDevSettings()
  const canVisit = useGameStore(canTravelNow)
  return (
    <Section title="市集与拍卖" hint="强制开关随存档外的设置保存，游戏中即时生效">
      <label className="flex min-h-11 items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1.5 size-4 accent-cinnabar"
          checked={dev.auctionAlways}
          onChange={(e) => updateDevSettings({ auctionAlways: e.target.checked })}
        />
        <span>
          <span className="block">逛市集必有拍卖会</span>
          <span className="block text-xs text-ink-soft">今年拍过了也重开</span>
        </span>
      </label>
      <label className="flex min-h-11 items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1.5 size-4 accent-cinnabar"
          checked={dev.waylayAlways}
          onChange={(e) => updateDevSettings({ waylayAlways: e.target.checked })}
        />
        <span>
          <span className="block">拍得东西必遭截杀</span>
          <span className="block text-xs text-ink-soft">散场时生效</span>
        </span>
      </label>
      <label className="flex min-h-11 items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1.5 size-4 accent-cinnabar"
          checked={dev.ransomAlways}
          onChange={(e) => updateDevSettings({ ransomAlways: e.target.checked })}
        />
        <span>
          <span className="block">得胜必有赎命</span>
          <span className="block text-xs text-ink-soft">只对游历里的战斗，不限敌人种类</span>
        </span>
      </label>
      <div>
        <button type="button" className={btnCls} disabled={!canVisit} onClick={() => void visitMarket({ anywhere: true })}>
          就地逛市集
        </button>
      </div>
    </Section>
  )
}
