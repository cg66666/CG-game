// 人脉：看玩家看不到的部分（真实境界、天资、好感、生死），可改好感、设为 / 取消同行、设为已死、删除。
// 「设为同行」直接写数据，不看好感，名额满了置灰。四档和熟人各内容的强制走「游历事件」一节的「强制内容」。
import { useState } from 'react'
import { SOCIAL, canSeek, effectiveFavor, formatRealm, patchPerson, personAge, removePerson, type GameState, type Person, type Talent } from '@cg-game/engine'
import { formatNumber } from '../game/format'
import { btnCls, inputCls } from '../ui'
import { Notice, Section, parseNum, readGame, useGame, writeGame } from './common'

const TALENT_LABELS: Record<Talent, string> = { 0: '平庸', 1: '寻常', 2: '出众', 3: '绝顶' }

type Result = { ok: boolean; text: string } | null

function PersonRow({ person, game, full, report }: { person: Person; game: GameState; full: boolean; report: (r: Result) => void }) {
  const year = game.time.year
  const effective = effectiveFavor(game, person)
  /** null 表示没在改，输入框显示当前值 */
  const [draft, setDraft] = useState<string | null>(null)
  const dead = person.death

  const saveFavor = () => {
    const favor = parseNum(draft ?? String(person.favor))
    if (favor === null) return report({ ok: false, text: '好感要填数字' })
    writeGame(patchPerson(readGame(), person.id, { favor }))
    setDraft(null)
    report({ ok: true, text: `${person.name} 的好感已改为 ${favor}` })
  }

  const toggleCompanion = () => {
    const cur = readGame()
    const joining = person.companionSince === undefined
    writeGame(patchPerson(cur, person.id, { companionSince: joining ? cur.time.year : undefined }))
    report({ ok: true, text: joining ? `${person.name} 已设为同行` : `已取消 ${person.name} 的同行` })
  }

  const kill = () => {
    const cur = readGame()
    writeGame(patchPerson(cur, person.id, { death: { year: cur.time.year, reason: '开发模式指定' } }))
    report({ ok: true, text: `${person.name} 已设为已死（死讯要游历或赶路后才会听说）` })
  }

  const remove = () => {
    if (!window.confirm(`确定从人脉里删除「${person.name}」吗？`)) return
    writeGame(removePerson(readGame(), person.id))
    report({ ok: true, text: `已删除 ${person.name}` })
  }

  return (
    <li className="flex flex-col gap-1 border-b border-line/60 py-2 text-xs last:border-0" data-testid="dev-person">
      <div className="break-words text-ink">
        {person.name}（{person.title}）
      </div>
      <div className="leading-relaxed break-words text-ink-soft">
        {formatRealm(person.realm)}（推演到第 {formatNumber(person.updatedYear)} 年）· 天资{TALENT_LABELS[person.talent]} · {formatNumber(personAge(person, dead?.year ?? year))} 岁 ·{' '}
        {dead ? `已死（第 ${formatNumber(dead.year)} 年，${dead.reason}；${person.deathKnown ? '已听说' : '未听说'}）` : '在世'}
        {person.companionSince !== undefined && ` · 同行中（第 ${formatNumber(person.companionSince)} 年起）`}
        {canSeek(game, person) && ' · 已遇不到，只能寻访'}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-ink-soft">
          好感
          <input className={`${inputCls} w-20`} type="number" value={draft ?? String(person.favor)} onChange={(e) => setDraft(e.target.value)} />
        </label>
        {effective !== person.favor && <span className="text-ink-soft">按修为算 {effective}</span>}
        <button type="button" className={btnCls} aria-label={`改 ${person.name} 的好感`} onClick={saveFavor}>
          改
        </button>
        <button
          type="button"
          className={btnCls}
          disabled={person.companionSince === undefined && (dead !== undefined || full)}
          aria-label={person.companionSince === undefined ? `把 ${person.name} 设为同行` : `取消 ${person.name} 的同行`}
          onClick={toggleCompanion}
        >
          {person.companionSince === undefined ? '设为同行' : '取消同行'}
        </button>
        <button type="button" className={btnCls} disabled={dead !== undefined} aria-label={`把 ${person.name} 设为已死`} onClick={kill}>
          设为已死
        </button>
        <button type="button" className={btnCls} aria-label={`删除 ${person.name}`} onClick={remove}>
          删除
        </button>
      </div>
    </li>
  )
}

export function PeopleSection() {
  const game = useGame()
  const people = game.social.people
  const companions = people.filter((p) => p.companionSince !== undefined && !p.death).length
  const [result, setResult] = useState<Result>(null)

  return (
    <Section title="人脉" hint="这里的好感、天资、真实境界和未听说的死讯，玩家都看不到">
      <div className="text-xs text-ink-soft">
        现有 {people.length} 人，同行 {companions}/{SOCIAL.companionMax}
      </div>
      {people.length > 0 && (
        <ul className="m-0 flex max-h-96 list-none flex-col overflow-y-auto pl-0">
          {people.map((p) => (
            <PersonRow key={p.id} person={p} game={game} full={companions >= SOCIAL.companionMax} report={setResult} />
          ))}
        </ul>
      )}
      <Notice result={result} />
    </Section>
  )
}
