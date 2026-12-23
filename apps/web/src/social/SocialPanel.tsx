import { canInvite, canPresent, fightPreview, type Meeting } from '@cg-game/engine'
import { useState } from 'react'
import { useGameStore, type SocialUi } from '../game/store'
import { AiLoading } from '../shell/AiLoading'
import { socialBetray, socialDecide, socialHelp, socialInvite, socialLeave, socialPart, socialPick, socialPresent, socialWatch } from './flow'
import { PresentPicker } from './PresentPicker'

const WRAP =
  'shrink-0 border-t border-line bg-paper-2 pt-3 pr-[max(1rem,env(safe-area-inset-right))] pb-3 pl-[max(1rem,env(safe-area-inset-left))] md:pb-[max(0.75rem,env(safe-area-inset-bottom))]'

const BTN =
  'min-h-11 rounded-sm border border-gold/60 px-3 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'
const BTN_PRIMARY =
  'min-h-11 rounded-sm bg-cinnabar px-3 font-serif-cn text-sm tracking-widest text-paper focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50'
const BTN_SOFT =
  'min-h-11 rounded-sm border border-line px-3 text-xs tracking-widest text-ink-soft hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50'
const OPTION =
  'min-h-11 rounded-sm border border-gold/60 px-4 py-2 text-left font-serif-cn text-sm leading-relaxed text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50'

/** 忙碌提示：沿用 busy 文字（去掉结尾省略号，由动画代替），带动画和已等秒数；文字变了重新计时 */
function BusyText({ busy }: { busy: string | null }) {
  const text = (busy ?? '正在生成').replace(/[.…。]+$/, '')
  return <AiLoading key={text} text={text} />
}

/** 对方是谁：姓名、身份、外貌（不显示境界，实力只在按钮旁给对比） */
function Header({ social, meeting }: { social: SocialUi; meeting: Meeting }) {
  const p = meeting.person
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-serif-cn text-base tracking-widest text-cinnabar">{p.name}</span>
        <span className="text-xs text-ink-soft">{p.title}</span>
        {/* 熟人买卖不用这里的文字（交易面板自己生成），不标 */}
        {meeting.source === 'offline' && meeting.kind !== 'trade' && <span className="text-xs text-ink-soft">离线示例</span>}
      </div>
      {p.look && <p className="m-0 text-xs leading-relaxed text-ink-soft">{p.look}</p>}
      {social.offlineReason && <p className="m-0 text-xs leading-relaxed break-words text-ink-soft">生成失败：{social.offlineReason}</p>}
    </div>
  )
}

/** 一次抉择：局面、线索和打乱顺序的应对（评级和理由不显示，结束后复盘），外加固定的「拱手别过」 */
function ChoiceView({ social, meeting, order }: { social: SocialUi; meeting: Meeting; order: number[] }) {
  const choice = meeting.text.choice
  if (!choice) return null
  const busy = social.busy !== null
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 font-serif-cn text-sm leading-relaxed text-ink">{choice.prompt}</p>
      <p className="m-0 text-xs leading-relaxed text-ink-soft">线索：{choice.clue}</p>
      {order.map((i, k) => (
        <button key={`${k}-${choice.options[i]!.text}`} type="button" className={OPTION} disabled={busy} onClick={() => socialPick(k)} data-testid="social-option">
          {choice.options[i]!.text}
        </button>
      ))}
      <button type="button" className={BTN_SOFT} disabled={busy} onClick={socialLeave} data-testid="social-leave">
        拱手别过
      </button>
    </div>
  )
}

/** 撞见对方与人交战：相助 / 旁观 / 落井下石，动手的两项旁边写实力对比 */
function FightView({ social, meeting }: { social: SocialUi; meeting: Meeting }) {
  const game = useGameStore((s) => s.game)
  const preview = fightPreview(game, meeting)
  const busy = social.busy !== null
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => void socialHelp()} data-testid="social-help">
          相助
        </button>
        <span className="min-w-0 flex-1 text-xs leading-relaxed text-ink-soft">{preview.help}</span>
      </div>
      <button type="button" className={BTN} disabled={busy} onClick={socialWatch} data-testid="social-watch">
        旁观
      </button>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN} disabled={busy} onClick={() => void socialBetray()} data-testid="social-betray">
          落井下石
        </button>
        <span className="min-w-0 flex-1 text-xs leading-relaxed text-ink-soft">{preview.betray}</span>
      </div>
    </div>
  )
}

/** 得胜后处置对方：落井下石是斩杀或放走，挑衅、偷袭是斩杀或放过 */
function FateView({ social, meeting }: { social: SocialUi; meeting: Meeting }) {
  const busy = social.busy !== null
  const feud = meeting.kind === 'provoke' || meeting.kind === 'ambush'
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 font-serif-cn text-sm leading-relaxed text-ink">{feud ? meeting.text.feud?.win : meeting.text.lines?.betrayWin}</p>
      <p className="m-0 text-sm text-ink">要怎么处置？</p>
      <div className="mt-1 flex gap-2">
        <button type="button" className={`${BTN_PRIMARY} flex-1`} disabled={busy} onClick={() => socialDecide('kill')} data-testid="social-kill">
          斩杀
        </button>
        <button type="button" className={`${BTN} flex-1`} disabled={busy} onClick={() => socialDecide('spare')} data-testid="social-spare">
          {feud ? '放过' : '放走'}
        </button>
      </div>
    </div>
  )
}

/** 熟人相遇收场：邀其同行、赠礼，或就此别过 */
function InviteView({ social, meeting }: { social: SocialUi; meeting: Meeting }) {
  const busy = social.busy !== null
  const invitable = useGameStore((s) => canInvite(s.game, meeting.person.id))
  const presentable = useGameStore((s) => canPresent(s.game, meeting.person.id))
  const [picking, setPicking] = useState(false)
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-sm text-ink">{invitable ? `要邀${meeting.person.name}结伴同行吗？` : '临别之际，可还有什么要做？'}</p>
      {picking && presentable && (
        <PresentPicker
          disabled={busy}
          onGive={(itemId) => {
            setPicking(false)
            socialPresent(itemId)
          }}
          onCancel={() => setPicking(false)}
        />
      )}
      <div className="flex gap-2">
        {invitable && (
          <button type="button" className={`${BTN_PRIMARY} flex-1`} disabled={busy} onClick={socialInvite} data-testid="social-invite">
            邀其同行
          </button>
        )}
        {presentable && !picking && (
          <button type="button" className={`${BTN} flex-1`} disabled={busy} onClick={() => setPicking(true)} data-testid="social-present">
            赠礼
          </button>
        )}
        <button type="button" className={`${BTN} flex-1`} disabled={busy} onClick={socialPart} data-testid="social-part">
          就此别过
        </button>
      </div>
    </div>
  )
}

/** 交际进行中替换行动区：对方是谁，加上抉择、撞见交战的三个走向、处置对方或邀同行 */
export function SocialPanel() {
  const social = useGameStore((s) => s.social)
  if (!social) return null
  const { meeting, view } = social
  return (
    <div className={WRAP} data-testid="social-panel">
      <div className="mx-auto flex max-h-[60dvh] max-w-160 flex-col gap-3 overflow-y-auto overscroll-contain">
        {!meeting ? (
          <BusyText busy={social.busy} />
        ) : (
          <>
            {social.busy !== null && <BusyText busy={social.busy} />}
            <Header social={social} meeting={meeting} />
            {view.kind === 'choice' ? (
              <ChoiceView social={social} meeting={meeting} order={view.order} />
            ) : view.kind === 'fight' ? (
              <FightView social={social} meeting={meeting} />
            ) : view.kind === 'fate' ? (
              <FateView social={social} meeting={meeting} />
            ) : view.kind === 'invite' ? (
              <InviteView key={social.id} social={social} meeting={meeting} />
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
