import { useEffect, useState } from 'react'
import { ESCAPE_CHOICE_TEXT } from '@cg-game/engine'
import { useGameStore, type CombatChoiceUi, type CombatPhase } from '../game/store'

const WRAP =
  'shrink-0 border-t border-line bg-paper-2 pt-3 pr-[max(1rem,env(safe-area-inset-right))] pb-3 pl-[max(1rem,env(safe-area-inset-left))] md:pb-[max(0.75rem,env(safe-area-inset-bottom))]'

const PHASE_TEXT: Record<CombatPhase, string> = {
  preparing: '遭遇强敌，正在探明对手……',
  narrating: '战局推演中……',
  choosing: '',
  ending: '胜负将分，正在落笔……',
}

const GIVE_UP =
  'min-h-11 rounded-sm border border-line px-4 text-xs tracking-widest text-ink-soft hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-gold'

/** 限时抉择的倒计时条 */
function Countdown({ choice }: { choice: CombatChoiceUi }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(id)
  }, [])
  if (choice.deadline === null || choice.totalSeconds === null) return <p className="m-0 text-xs text-ink-soft">不限时，慎重抉择</p>
  const left = Math.max(0, choice.deadline - now)
  const ratio = Math.min(1, left / (choice.totalSeconds * 1000))
  return (
    <div className="flex items-center gap-3">
      <div
        role="progressbar"
        aria-label="剩余时间"
        aria-valuemin={0}
        aria-valuemax={choice.totalSeconds}
        aria-valuenow={Math.ceil(left / 1000)}
        className="h-2 flex-1 overflow-hidden rounded-sm border border-line bg-paper"
      >
        <div className={`h-full ${ratio < 0.3 ? 'bg-cinnabar' : 'bg-gold/70'}`} style={{ width: `${ratio * 100}%` }} />
      </div>
      <span className="w-12 text-right text-xs tabular-nums text-ink-soft">{Math.ceil(left / 1000)} 秒</span>
    </div>
  )
}

/** 战斗进行中替换行动区：推演状态，或者抉择面板。选完不提示对错，对错由结局叙事交代。 */
export function CombatPanel() {
  const combat = useGameStore((s) => s.combat)
  const answerChoice = useGameStore((s) => s.answerChoice)
  const chooseEscape = useGameStore((s) => s.chooseEscape)
  if (!combat) return null
  const choice = combat.choice

  return (
    <div className={WRAP} data-testid="combat-panel">
      <div className="mx-auto flex max-w-160 flex-col gap-3">
        {choice ? (
          <>
            <p className="m-0 font-serif-cn text-base leading-relaxed text-cinnabar">{choice.prompt}</p>
            <Countdown key={choice.prompt} choice={choice} />
            <div className="flex flex-col gap-2">
              {choice.options.map((text, i) => (
                <button
                  key={`${i}-${text}`}
                  type="button"
                  onClick={() => answerChoice(i)}
                  className="min-h-11 rounded-sm border border-gold/60 px-4 py-2 text-left font-serif-cn text-sm leading-relaxed text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold"
                >
                  {text}
                </button>
              ))}
              {/* 代码固定加的逃跑选项：不是 AI 选项，没有评级，不参与打乱顺序，永远排在最后 */}
              <button
                type="button"
                data-testid="combat-escape"
                onClick={() => chooseEscape()}
                className="min-h-11 rounded-sm border border-dashed border-line px-4 py-2 text-left font-serif-cn text-sm leading-relaxed text-ink-soft hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold"
              >
                {ESCAPE_CHOICE_TEXT}（逃跑）
              </button>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <p role="status" className="m-0 text-sm tracking-widest text-ink-soft">
              {PHASE_TEXT[combat.phase]}
            </p>
            <button type="button" onClick={() => combat.abort.abort()} className={GIVE_UP}>
              放弃历练
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
