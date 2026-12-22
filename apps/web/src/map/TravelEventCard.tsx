import { currentLocation, eventTitle } from '@cg-game/engine'
import { useGameStore } from '../game/store'
import { acceptEvent, avoidEvent } from './flow'

const WRAP =
  'shrink-0 border-t border-line bg-paper-2 pt-3 pr-[max(1rem,env(safe-area-inset-right))] pb-3 pl-[max(1rem,env(safe-area-inset-left))] md:pb-[max(0.75rem,env(safe-area-inset-bottom))]'

const RISK_STYLE = ['text-ink-soft', 'text-ink', 'text-gold', 'text-cinnabar', 'text-cinnabar font-semibold']
const REWARD_STYLE = ['text-ink-soft', 'text-ink', 'text-gold']

/** 游历途中遇到可避免的事件：替换行动区，写出风险和收益的推测，让玩家选「前去一探」或「绕道而行」 */
export function TravelEventCard() {
  const ev = useGameStore((s) => s.pendingEvent)
  const place = useGameStore((s) => currentLocation(s.game)?.cell.name ?? '此地')
  if (!ev) return null
  const combat = ev.type === 'combat' ? ev : null
  /** 绕道要扣的运（目前只有仇人挑衅有） */
  const luckCost = ev.type === 'social' ? ev.avoidLuckCost : undefined

  return (
    <div className={WRAP} data-testid="travel-event-card">
      <div className="mx-auto flex max-w-160 flex-col gap-3">
        {combat ? (
          <p className="m-0 font-serif-cn text-base leading-relaxed text-cinnabar">{ev.context === 'wander' ? '游历途中' : `抵达${place}之前`}，前路似有动静……</p>
        ) : (
          <p className="m-0 font-serif-cn text-base leading-relaxed text-cinnabar" data-testid="event-omen">
            {eventTitle(ev)}
            {ev.type !== 'combat' ? ev.omen : ''}
          </p>
        )}
        {combat && <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm leading-relaxed">
          <dt className="text-ink-soft">风险</dt>
          <dd className="m-0" data-testid="event-risk">
            <span className={RISK_STYLE[combat.estimate.risk.level]}>{combat.estimate.risk.label}</span>
            <span className="text-ink-soft">　{combat.estimate.risk.hint}</span>
          </dd>
          <dt className="text-ink-soft">收益</dt>
          <dd className="m-0" data-testid="event-reward">
            <span className={REWARD_STYLE[combat.estimate.reward.level]}>{combat.estimate.reward.label}</span>
            <span className="text-ink-soft">　{combat.estimate.reward.hint}</span>
          </dd>
        </dl>}
        {combat && <p className="m-0 text-xs text-ink-soft">以上只是推测，未必准确。</p>}
        {luckCost ? <p className="m-0 text-sm text-ink">绕道要折损 {luckCost} 点运</p> : null}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void acceptEvent()}
            className="min-h-11 flex-1 rounded-sm bg-cinnabar px-4 font-serif-cn text-sm tracking-widest text-paper focus-visible:outline-2 focus-visible:outline-gold"
          >
            {luckCost ? '应战' : '前去一探'}
          </button>
          <button
            type="button"
            onClick={avoidEvent}
            className="min-h-11 flex-1 rounded-sm border border-gold/60 px-4 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold"
          >
            绕道而行
          </button>
        </div>
      </div>
    </div>
  )
}
