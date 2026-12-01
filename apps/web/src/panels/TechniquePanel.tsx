import {
  ARTIFACT_MODULES,
  ARTIFACT_MODULE_LABELS,
  ATTR_LABELS,
  ITEMS,
  TECHNIQUES,
  TECHNIQUE_TYPE_LABELS,
  expToNextLevel,
  getRealm,
  isTechniqueExpired,
  techniqueAttributeBonus,
  techniqueLevelName,
  techniqueSuccessRate,
  techniqueTriggerChance,
  type Technique,
} from '@cg-game/engine'
import { formatNumber } from '../game/format'
import { useGameStore } from '../game/store'

const TAG = 'rounded-sm border px-1.5 py-0.5 text-xs tracking-widest'

const BTN =
  'min-h-11 rounded-sm border border-gold/60 px-4 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'

const pct = (v: number) => `${Math.round(v * 100)}%`

/** 被动效果触发后的具体作用，数值和实物一样 */
function passiveNote(effect: Technique['effect']): string {
  switch (effect) {
    case 'combatWin':
      return `胜率 +${pct(ITEMS.combatWinBonus)}`
    case 'combatExp':
      return `胜利修为 +${pct(ITEMS.combatExpBonus)}`
    case 'combatGuard':
      return '落败时护住修为'
    case 'meditationExp':
      return `打坐修为 +${pct(ITEMS.meditationExpBonus)}`
    default:
      return '生效'
  }
}

/** 当前效果的数值说明 */
function effectText(tech: Technique, realmId: string): string {
  if (tech.level <= 0) return '未入门，暂无效果'
  if (tech.type === 'attribute') {
    const b = techniqueAttributeBonus(tech)
    return b ? `常驻${ATTR_LABELS[b.key]} +${formatNumber(Math.round(b.value))}` : '暂无效果'
  }
  const module = ARTIFACT_MODULE_LABELS[ARTIFACT_MODULES[tech.effect]]
  return `${module}触发概率 ${pct(techniqueTriggerChance(tech, realmId))}：${passiveNote(tech.effect)}`
}

function TechniqueCard({ tech }: { tech: Technique }) {
  const realmId = useGameStore((s) => s.game.realm.realmId)
  const dead = useGameStore((s) => s.game.status === 'dead')
  const busy = useGameStore((s) => s.combat !== null)
  const mountedNum = useGameStore((s) => s.game.techniques.filter((t) => t.mounted).length)
  const mountTechnique = useGameStore((s) => s.mountTechnique)

  const expired = isTechniqueExpired(tech, realmId)
  const full = tech.level >= 4
  const need = expToNextLevel(tech, realmId)
  const rate = techniqueSuccessRate(tech, realmId)
  const suppressed = Math.abs(rate - tech.compatibility) > 1e-9
  const mountDisabled = dead || busy || (!tech.mounted && (full || mountedNum >= TECHNIQUES.maxMounted))

  return (
    <li
      className={`rounded-sm border border-line px-3 py-2 text-sm ${expired ? 'opacity-60' : ''}`}
      data-testid="technique-item"
      data-expired={expired || undefined}
      data-mounted={tech.mounted || undefined}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-serif-cn text-base tracking-widest">《{tech.name}》</span>
        <span className={`${TAG} border-line text-ink-soft`}>{getRealm(tech.grade)?.name ?? tech.grade}</span>
        <span className={`${TAG} border-gold text-gold`}>{TECHNIQUE_TYPE_LABELS[tech.type]}</span>
        <span className={`${TAG} ${full ? 'border-cinnabar bg-cinnabar text-paper' : 'border-line text-ink'}`} data-testid="technique-level">
          {techniqueLevelName(tech)}
        </span>
      </div>
      <p className="m-0 mt-1 text-xs leading-relaxed text-ink-soft">{tech.description}</p>

      <div className="mt-2">
        <div
          role="progressbar"
          aria-label={`《${tech.name}》修炼进度`}
          aria-valuemin={0}
          aria-valuemax={full ? 1 : need}
          aria-valuenow={full ? 1 : tech.exp}
          className="h-2 overflow-hidden rounded-sm border border-line bg-paper"
        >
          <div className="h-full bg-gold/70" style={{ width: `${full ? 100 : Math.min(100, (tech.exp / need) * 100)}%` }} />
        </div>
        <div className="mt-1 text-xs text-ink-soft" data-testid="technique-progress">
          {full ? '已臻圆满' : `经验 ${formatNumber(tech.exp)} / ${formatNumber(need)}`}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 text-xs leading-relaxed">
          {!full && (
            <div className="text-ink-soft" data-testid="technique-rate">
              {suppressed ? `适合度 ${pct(tech.compatibility)} · 品级压制后 ${pct(rate)}` : `适合度 ${pct(tech.compatibility)}`}
            </div>
          )}
          {full && <div className="text-ink-soft">适合度 {pct(tech.compatibility)}</div>}
          {expired ? (
            <div className="text-ink-soft" data-testid="technique-expired">
              已失效（低于你两个大境界）
            </div>
          ) : (
            <div className="text-ink" data-testid="technique-effect">
              {effectText(tech, realmId)}
            </div>
          )}
        </div>
        <button type="button" className={BTN} disabled={mountDisabled} onClick={() => mountTechnique(tech.id, !tech.mounted)}>
          {tech.mounted ? '卸下' : '挂载'}
        </button>
      </div>
      {!tech.mounted && full && <p className="m-0 mt-1 text-xs text-ink-soft">已圆满，无需再挂载修炼</p>}
    </li>
  )
}

/** 功法：参悟后收进来；最多挂载两部，打坐和游历时每年按适合度掷骰涨经验。 */
export function TechniquePanel() {
  const techniques = useGameStore((s) => s.game.techniques)
  const mounted = techniques.filter((t) => t.mounted).length
  if (techniques.length === 0) {
    return <p className="m-0 py-4 text-center text-sm tracking-widest text-ink-soft">尚无功法，可在历练中获得</p>
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="text-xs tracking-widest text-ink-soft" data-testid="mounted-count">
        已挂载 {mounted}/{TECHNIQUES.maxMounted}
      </div>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {techniques.map((t) => (
          <TechniqueCard key={t.id} tech={t} />
        ))}
      </ul>
    </div>
  )
}
