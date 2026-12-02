import { useState } from 'react'
import {
  WANDER,
  PHASE_LABELS,
  REALM_NUMBERS,
  ATTRIBUTES,
  attributeSourceText,
  breakthroughChance,
  combatPower,
  formatRealm,
  playerAttributes,
  realmPhase,
  requiredCultivation,
  vergeLine,
  type AttributeEntry,
  type RealmPhase,
} from '@cg-game/engine'
import { canTravelNow, localRegionId, wanderIn } from '../map/flow'
import { ageLifespanText, formatNumber } from '../game/format'
import { useGameStore } from '../game/store'

const PHASE_STYLE: Record<RealmPhase, string> = {
  cultivating: 'border-line text-ink-soft',
  verge: 'border-gold text-gold',
  full: 'border-cinnabar bg-cinnabar text-paper',
}

const BTN =
  'min-h-11 rounded-sm border border-gold/60 px-3 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'

const MEDITATE_OPTIONS = [1, 10, 100]

/** 不计入战力的属性名（来自统一属性表），如「运」 */
const notInPower = ATTRIBUTES.filter((a) => !a.inPower)
  .map((a) => a.name)
  .join('、')

/** 一项属性：显示总值和加成部分，点开（或悬停）看来源明细，如「境界 100 · 实物 +15 · 功法 +15」 */
function AttributeRow({ entry }: { entry: AttributeEntry }) {
  const [open, setOpen] = useState(false)
  const detailId = `attr-detail-${entry.id}`
  const sources = attributeSourceText(entry)
  return (
    <div className="border-b border-line/60 last:border-0" data-attr={entry.id}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailId}
        title={`${entry.name}：${sources}`}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-9 w-full items-center justify-between gap-2 text-left text-xs text-ink-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-gold"
      >
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="w-3 text-center">
            {open ? '▾' : '▸'}
          </span>
          {entry.name}
          {!entry.inPower && <span className="rounded-sm border border-line px-1 text-[10px] leading-4">不计战力</span>}
        </span>
        <span className="text-ink" data-testid={`attr-${entry.id}`}>
          {formatNumber(entry.total)}
          {entry.bonus > 0 && <span className="text-gold">（+{formatNumber(Math.round(entry.bonus))}）</span>}
        </span>
      </button>
      {open && (
        <div id={detailId} className="pb-2 pl-4 text-xs leading-relaxed text-ink-soft">
          <div data-testid="attr-sources">{sources}</div>
          <div>{entry.desc}</div>
        </div>
      )}
    </div>
  )
}

export function RealmPanel() {
  const game = useGameStore((s) => s.game)
  const meditate = useGameStore((s) => s.meditate)
  const breakthrough = useGameStore((s) => s.breakthrough)
  const gainExp = useGameStore((s) => s.gainExp)
  const inCombat = useGameStore((s) => s.combat !== null)
  const canWander = useGameStore(canTravelNow)
  const regionId = localRegionId(game)
  const [expText, setExpText] = useState('100')

  const { realm } = game
  const dead = game.status === 'dead'
  const phase = realmPhase(realm)
  const required = requiredCultivation(realm)
  const verge = vergeLine(realm)
  const speed = REALM_NUMBERS[realm.realmId]?.meditationPerYear ?? 0
  const attrs = playerAttributes(game)
  const mountedTechniques = game.techniques.filter((t) => t.mounted)
  const pillBonus = game.buffs.breakthroughBonus
  const chance = breakthroughChance(realm.realmId, pillBonus)

  const meditateBlock = dead
    ? '已坐化'
    : inCombat
      ? '历练进行中'
      : speed === 0
        ? '此境界无法靠打坐增加修为'
        : phase === 'verge'
          ? '已达临破，打坐无法再精进，需在外历练补足修为'
          : phase === 'full'
            ? '修为已圆满，等待突破'
            : null

  const exp = Number(expText)
  const expValid = expText.trim() !== '' && Number.isFinite(exp) && exp > 0

  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-serif-cn text-lg tracking-widest">{formatRealm(realm)}</span>
        <span
          data-testid="phase-badge"
          className={`rounded-sm border px-2 py-0.5 text-xs tracking-widest ${PHASE_STYLE[phase]}`}
        >
          {PHASE_LABELS[phase]}
        </span>
      </div>

      <div>
        <div
          role="progressbar"
          aria-label="修为"
          aria-valuemin={0}
          aria-valuemax={required}
          aria-valuenow={Math.floor(realm.cultivation)}
          className="relative h-3 overflow-hidden rounded-sm border border-line bg-paper"
        >
          <div className="h-full bg-gold/70" style={{ width: `${Math.min(100, (realm.cultivation / required) * 100)}%` }} />
          {/* 临破线 */}
          <div
            aria-hidden
            className="absolute inset-y-0 w-0.5 bg-cinnabar"
            style={{ left: `${(verge / required) * 100}%` }}
          />
        </div>
        <div className="mt-1.5 text-xs leading-relaxed text-ink-soft">
          修为 {formatNumber(realm.cultivation)} / {formatNumber(required)}（临破线 {formatNumber(verge)}）
        </div>
      </div>

      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-ink-soft">
        <dt>年龄</dt>
        <dd className="m-0 text-ink">{ageLifespanText(game)}</dd>
        <dt>纪年</dt>
        <dd className="m-0 text-ink">第 {formatNumber(game.time.year)} 年</dd>
      </dl>

      <section aria-label="属性" className="flex flex-col gap-1" data-testid="attributes">
        <div className="flex flex-col">
          {attrs.entries.map((e) => (
            <AttributeRow key={e.id} entry={e} />
          ))}
        </div>
        <div className="text-xs text-ink-soft">
          战力 <span className="text-ink" data-testid="combat-power">{formatNumber(combatPower(attrs.total))}</span>
          <span className="ml-1">（{notInPower}不计入战力）</span>
        </div>
      </section>

      <section aria-label="打坐" className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          {MEDITATE_OPTIONS.map((y) => (
            <button key={y} type="button" className={BTN} disabled={dead || meditateBlock !== null} onClick={() => meditate(y)}>
              打坐 {y} 年
            </button>
          ))}
        </div>
        {meditateBlock && !dead && <p className="m-0 text-xs leading-relaxed text-ink-soft">{meditateBlock}</p>}
        {mountedTechniques.length > 0 && (
          <p className="m-0 text-xs leading-relaxed text-ink-soft" data-testid="mounted-techniques">
            修炼中：{mountedTechniques.map((t) => `《${t.name}》`).join('')}
          </p>
        )}
      </section>

      <section aria-label="游历" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={BTN}
            disabled={dead || !canWander || !regionId}
            onClick={() => regionId && void wanderIn(regionId)}
          >
            {inCombat ? '游历中……' : '游历本地'}
          </button>
          <span className="text-xs text-ink-soft">
            每年约 {Math.round(WANDER.eventChancePerYear * 100)}% 遇事，遇事即止，至多 {WANDER.maxYears} 年；除战斗外的事件暂为占位
          </span>
        </div>
        <p className="m-0 text-xs text-ink-soft">途中或有小机缘（消耗运）</p>
        {game.buffs.healCharges > 0 && (
          <p className="m-0 text-xs text-gold">疗伤 ×{game.buffs.healCharges}（下次落败免养伤）</p>
        )}
      </section>

      <section aria-label="突破" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={BTN} disabled={dead || inCombat || phase !== 'full' || chance === null} onClick={() => breakthrough()}>
            突破
          </button>
          <span className="text-xs text-ink-soft">
            {chance === null ? '已是最高境界' : `成功率 ${Math.round(chance * 10_000) / 100}%`}
          </span>
          {pillBonus > 0 && chance !== null && (
            <span className="text-xs text-gold">破境丹加成 +{Math.round(pillBonus * 10_000) / 100}%</span>
          )}
        </div>
        {realm.realmId === 'tongtian' && (
          <p className="m-0 text-xs leading-relaxed text-gold">突破踏天境需渡雷劫。</p>
        )}
        {!dead && phase !== 'full' && <p className="m-0 text-xs leading-relaxed text-ink-soft">小境界修为圆满后方可突破。</p>}
      </section>

      <details className="rounded-sm border border-dashed border-line px-3 py-2">
        <summary className="cursor-pointer text-xs leading-relaxed text-ink-soft">
          调试：外部经验（战斗、奇遇接入前临时使用）
        </summary>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (expValid) gainExp(exp)
          }}
        >
          <input
            type="number"
            min={1}
            inputMode="numeric"
            aria-label="经验数值"
            value={expText}
            onChange={(e) => setExpText(e.target.value)}
            className="min-h-11 min-w-0 flex-1 rounded-sm border border-line bg-paper px-3 text-base text-ink focus:border-gold focus:outline-none"
          />
          <button type="submit" className={BTN} disabled={dead || inCombat || !expValid}>
            获得经验
          </button>
        </form>
      </details>
    </div>
  )
}

/** 坐化遮罩：主角身故后盖住整个界面，只能重新开始 */
export function DeathOverlay() {
  const game = useGameStore((s) => s.game)
  const newGame = useGameStore((s) => s.newGame)
  if (game.status !== 'dead') return null
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="death-title"
      className="fixed inset-0 z-30 grid place-items-center bg-paper/90 p-6"
    >
      <div className="fade-in flex max-w-sm flex-col items-center gap-4 text-center">
        <h2 id="death-title" className="m-0 font-serif-cn text-5xl tracking-[0.5em] text-cinnabar">
          坐化
        </h2>
        <p className="m-0 font-serif-cn leading-relaxed text-ink-soft">{game.deathReason ?? '身死道消'}</p>
        <p className="m-0 text-xs text-ink-soft">
          享年 {formatNumber(game.time.year - game.time.birthYear)} 岁 · 纪年第 {formatNumber(game.time.year)} 年
        </p>
        <button
          type="button"
          onClick={() => newGame()}
          autoFocus
          className="min-h-11 rounded-sm bg-cinnabar px-6 text-sm tracking-widest text-paper focus-visible:outline-2 focus-visible:outline-gold"
        >
          重新开始
        </button>
      </div>
    </div>
  )
}
