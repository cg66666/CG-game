// 人脉：结识过的人。只显示玩家知道的事——好感、好友 / 仇人之类的标签、天资、推演后的真实境界一律不显示，
// 排序和样式也只看是否同行、最后见到的年份与是否已听说死讯（见 docs/social.md「面板」）。
// 修为相去太远、遇不到的人可以「寻访」（花时间），出不出按钮只看引擎的 canSeek（见 docs/social.md「寻访」）。
import { canPresent, canSeek, clampYears, formatRealm, seekYears, type Person } from '@cg-game/engine'
import { useState } from 'react'
import { formatNumber } from '../game/format'
import { useGameStore } from '../game/store'
import { canTravelNow, seek } from '../map/flow'
import { companionPresent, socialDismiss } from '../social/flow'
import { PresentPicker } from '../social/PresentPicker'

const TAG = 'rounded-sm border px-1.5 py-0.5 text-xs tracking-widest'

const knownDead = (p: Person) => p.death !== undefined && p.deathKnown === true

/** 正在同行（同行者身故会由引擎当场告知，这里只认活着的） */
const isCompanion = (p: Person) => p.companionSince !== undefined && p.death === undefined

/** 编号里的序号：同年见到的按结识先后排（不让别的字段影响顺序） */
const serial = (p: Person) => Number(p.id.replace(/\D+/g, '')) || 0

/** 同行的排最前，已听说死讯的排最后，其余按最后见到的年份从近到远 */
function sortPeople(people: readonly Person[]): Person[] {
  return [...people].sort(
    (a, b) =>
      Number(isCompanion(b)) - Number(isCompanion(a)) || Number(knownDead(a)) - Number(knownDead(b)) || b.seen.year - a.seen.year || serial(b) - serial(a),
  )
}

/** 「道别」：战斗、交易、交际、待选事件时（以及坐化后）置灰 */
function DismissButton({ person }: { person: Person }) {
  const disabled = useGameStore((s) => s.combat !== null || s.trade !== null || s.social !== null || s.pendingEvent !== null || s.game.status === 'dead')
  return (
    <button
      type="button"
      className="min-h-11 rounded-sm border border-line px-4 text-xs tracking-widest text-ink-soft hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
      disabled={disabled}
      aria-label={`与${person.name}道别`}
      onClick={() => socialDismiss(person.id)}
      data-testid="person-dismiss"
    >
      道别
    </button>
  )
}

/** 同行者的「道别」与「赠礼」；赠礼的禁用条件同道别，另加不能送时置灰并说明原因 */
function CompanionActions({ person }: { person: Person }) {
  const busy = useGameStore((s) => s.combat !== null || s.trade !== null || s.social !== null || s.pendingEvent !== null || s.game.status === 'dead')
  const reason = useGameStore((s) =>
    s.game.status === 'dead' || canPresent(s.game, person.id) ? null : s.game.inventory.length === 0 ? '行囊空空' : '今年已赠过',
  )
  const [picking, setPicking] = useState(false)
  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <DismissButton person={person} />
        <button
          type="button"
          className="min-h-11 rounded-sm border border-line px-4 text-xs tracking-widest text-ink-soft hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
          disabled={busy || reason !== null}
          aria-label={`赠礼给${person.name}`}
          aria-expanded={picking}
          onClick={() => setPicking(!picking)}
          data-testid="person-present"
        >
          赠礼
        </button>
        {reason && <span className="text-xs text-ink-soft">{reason}</span>}
      </div>
      {picking && !reason && (
        <PresentPicker
          disabled={busy}
          onGive={(itemId) => {
            setPicking(false)
            companionPresent(person.id, itemId)
          }}
          onCancel={() => setPicking(false)}
        />
      )}
    </div>
  )
}

/** 「寻访」：只在引擎认为可以寻访时出现；不能游历时置灰，所需年数超出剩余寿元时提示（不禁用） */
function SeekAction({ person }: { person: Person }) {
  const visible = useGameStore((s) => canSeek(s.game, person))
  const years = useGameStore((s) => seekYears(s.game))
  const short = useGameStore((s) => clampYears(s.game, seekYears(s.game)) < seekYears(s.game))
  const canGo = useGameStore(canTravelNow)
  if (!visible) return null
  return (
    <div className="mt-2">
      <p className="m-0 text-xs leading-relaxed text-ink-soft">
        修为相去已远，再难偶遇
        {short && '。所需年岁已超出你剩余的寿元'}
      </p>
      <button
        type="button"
        className="mt-2 min-h-11 rounded-sm border border-line px-4 text-xs tracking-widest text-ink-soft hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
        disabled={!canGo}
        aria-label={`寻访${person.name}，约 ${formatNumber(years)} 年`}
        onClick={() => void seek(person.id)}
        data-testid="person-seek"
      >
        寻访（约 {formatNumber(years)} 年）
      </button>
    </div>
  )
}

function PersonCard({ person }: { person: Person }) {
  return (
    <li className="rounded-sm border border-line px-3 py-2 text-sm" data-testid="person-item">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-serif-cn text-base tracking-widest">{person.name}</span>
        <span className="text-xs text-ink-soft">{person.title}</span>
        {knownDead(person) && <span className={`${TAG} border-line text-ink-soft`}>已故</span>}
        {isCompanion(person) && <span className={`${TAG} border-gold/60 text-gold`}>同行</span>}
      </div>
      <p className="m-0 mt-1 text-xs leading-relaxed text-ink-soft">{person.personality}</p>
      <p className="m-0 mt-1 text-xs leading-relaxed text-ink-soft">{person.look}</p>
      <dl className="m-0 mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs leading-relaxed">
        <dt className="text-ink-soft">上次见面</dt>
        <dd className="m-0 text-ink">
          第 {formatNumber(person.seen.year)} 年，{formatRealm(person.seen.realm)}
        </dd>
        <dt className="text-ink-soft">相遇地</dt>
        <dd className="m-0 text-ink">{person.home.placeText}</dd>
      </dl>
      {person.deeds.length > 0 && (
        <details className="mt-1">
          <summary className="min-h-11 cursor-pointer py-3 text-xs tracking-widest text-ink-soft focus-visible:outline-2 focus-visible:outline-gold">
            往来记录（{person.deeds.length}）
          </summary>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {person.deeds.map((d, i) => (
              <li key={`${i}-${d.year}`} className="text-xs leading-relaxed text-ink">
                <span className="text-ink-soft">第 {formatNumber(d.year)} 年　</span>
                {d.text}
              </li>
            ))}
          </ul>
        </details>
      )}
      {isCompanion(person) && <CompanionActions person={person} />}
      <SeekAction person={person} />
    </li>
  )
}

/** 人脉：列出结识过的人，同行的排在最前 */
export function PeoplePanel() {
  const people = useGameStore((s) => s.game.social.people)
  if (people.length === 0) {
    return <p className="m-0 py-4 text-center text-sm tracking-widest text-ink-soft">尚未结识什么人</p>
  }
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {sortPeople(people).map((p) => (
        <PersonCard key={p.id} person={p} />
      ))}
    </ul>
  )
}
