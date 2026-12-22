// 人脉：结识过的人。只显示玩家知道的事——好感、好友 / 仇人之类的标签、天资、推演后的真实境界一律不显示，
// 排序和样式也只看最后见到的年份与是否已听说死讯（见 docs/social.md「面板」）。
import { formatRealm, type Person } from '@cg-game/engine'
import { formatNumber } from '../game/format'
import { useGameStore } from '../game/store'

const TAG = 'rounded-sm border px-1.5 py-0.5 text-xs tracking-widest'

const knownDead = (p: Person) => p.death !== undefined && p.deathKnown === true

/** 编号里的序号：同年见到的按结识先后排（不让别的字段影响顺序） */
const serial = (p: Person) => Number(p.id.replace(/\D+/g, '')) || 0

/** 最后见到的年份从近到远；已听说死讯的排在最后 */
function sortPeople(people: readonly Person[]): Person[] {
  return [...people].sort((a, b) => Number(knownDead(a)) - Number(knownDead(b)) || b.seen.year - a.seen.year || serial(b) - serial(a))
}

function PersonCard({ person }: { person: Person }) {
  return (
    <li className="rounded-sm border border-line px-3 py-2 text-sm" data-testid="person-item">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-serif-cn text-base tracking-widest">{person.name}</span>
        <span className="text-xs text-ink-soft">{person.title}</span>
        {knownDead(person) && <span className={`${TAG} border-line text-ink-soft`}>已故</span>}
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
    </li>
  )
}

/** 人脉：按最后见到的年份从近到远列出结识过的人 */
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
