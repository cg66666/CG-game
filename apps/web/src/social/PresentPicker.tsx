// 赠礼时挑一件行囊里的东西：列表里点选，再确认「赠出 / 作罢」。相遇收场和人脉面板共用。
import { gradeLabel, presentItemName } from '@cg-game/engine'
import { useState } from 'react'
import { useGameStore } from '../game/store'

const BTN =
  'min-h-11 flex-1 rounded-sm border border-gold/60 px-3 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50'
const BTN_PRIMARY =
  'min-h-11 flex-1 rounded-sm bg-cinnabar px-3 font-serif-cn text-sm tracking-widest text-paper focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50'

export function PresentPicker({ disabled, onGive, onCancel }: { disabled: boolean; onGive: (itemId: string) => void; onCancel: () => void }) {
  const inventory = useGameStore((s) => s.game.inventory)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const picked = inventory.find((i) => i.id === pickedId)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ul className="m-0 flex max-h-[30dvh] list-none flex-col gap-2 overflow-y-auto overscroll-contain p-0">
        {inventory.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className={`min-h-11 w-full rounded-sm border px-3 py-2 text-left hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50 ${item.id === pickedId ? 'border-cinnabar bg-line/50' : 'border-line'}`}
              disabled={disabled}
              aria-pressed={item.id === pickedId}
              onClick={() => setPickedId(item.id)}
              data-testid="present-item"
            >
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-serif-cn text-sm tracking-widest break-all text-ink">{presentItemName(item)}</span>
                <span className="text-xs text-ink-soft">{item.kind}</span>
                <span className="text-xs text-ink-soft">{gradeLabel(item.grade, item.category === 'consumable' ? undefined : (item.stage ?? 0))}</span>
              </span>
              <span className="mt-1 block text-xs leading-relaxed break-words text-ink-soft">{item.description}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        {picked && (
          <button type="button" className={BTN_PRIMARY} disabled={disabled} onClick={() => onGive(picked.id)} data-testid="present-confirm">
            赠出
          </button>
        )}
        <button type="button" className={BTN} onClick={onCancel}>
          作罢
        </button>
      </div>
    </div>
  )
}
