// 其他调试：外部修为（战斗、奇遇接入前临时使用）。从境界面板搬来。
import { useState } from 'react'
import { useGameStore } from '../game/store'
import { btnCls, inputCls } from '../ui'
import { Section } from './common'

export function ExpSection() {
  const gainExp = useGameStore((s) => s.gainExp)
  const dead = useGameStore((s) => s.game.status === 'dead')
  const inCombat = useGameStore((s) => s.combat !== null)
  const [expText, setExpText] = useState('100')
  const exp = Number(expText)
  const expValid = expText.trim() !== '' && Number.isFinite(exp) && exp > 0

  return (
    <Section title="其他调试" hint="外部修为（战斗、奇遇接入前临时使用）：按「历练」获得修为，可越过临破线">
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (expValid) gainExp(exp)
        }}
      >
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-ink-soft">
          <span>修为数值</span>
          <input type="number" min={1} inputMode="numeric" value={expText} onChange={(e) => setExpText(e.target.value)} className={inputCls} />
        </label>
        <button type="submit" className={`${btnCls} shrink-0`} disabled={dead || inCombat || !expValid}>
          获得修为
        </button>
      </form>
    </Section>
  )
}
