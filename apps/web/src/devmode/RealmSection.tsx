// 境界：大境界、小境界、修为、年龄、运、机缘战力。按引擎的约束写入（修为不超过当前小境界上限，满了自动晋升小境界）。
import { useState } from 'react'
import {
  DEFAULT_DAO_STEPS,
  LUCK,
  REALMS,
  REALM_NUMBERS,
  ageOf,
  getRealm,
  requiredCultivation,
  settleStages,
  vergeLine,
  type GameState,
  type RealmDef,
  type RealmState,
} from '@cg-game/engine'
import { btnPrimaryCls, inputCls } from '../ui'
import { Field, Notice, Section, parseNonNegInt, parseNum, useGame, writeGame } from './common'

/** 能选的大境界：数值表齐全的（后面的境界还没有修为数值，选了会算不出上限） */
const SELECTABLE: RealmDef[] = REALMS.filter((r) => {
  const n = REALM_NUMBERS[r.id]
  if (!n) return false
  return r.flags.dynamicSteps ? n.cultivationPerStep != null : n.cultivation.length > 0
})

/** 一个大境界的小境界名（道境是第几步） */
function stageNamesOf(r: RealmDef): string[] {
  if (r.flags.dynamicSteps) return Array.from({ length: DEFAULT_DAO_STEPS }, (_, i) => `第 ${i + 1} 步`)
  const count = REALM_NUMBERS[r.id]?.cultivation.length ?? 0
  return Array.from({ length: Math.max(1, count) }, (_, i) => r.stages[i] ?? `第 ${i + 1} 阶`)
}

function stateOf(realmId: string, stage: number, cultivation: number): RealmState {
  return { realmId, stage, cultivation, ...(getRealm(realmId)?.flags.dynamicSteps ? { daoSteps: DEFAULT_DAO_STEPS } : {}) }
}

type Result = { ok: boolean; text: string } | null

function RealmForm({ game, result, setResult }: { game: GameState; result: Result; setResult: (r: Result) => void }) {
  const [realmId, setRealmId] = useState(game.realm.realmId)
  const [stage, setStage] = useState(game.realm.stage)
  const [cult, setCult] = useState(String(Math.floor(game.realm.cultivation)))
  const [age, setAge] = useState(String(ageOf(game.time)))
  const [luck, setLuck] = useState(String(game.luck))
  const [power, setPower] = useState(String(game.powerBonus))

  const def = getRealm(realmId)
  const names = def ? stageNamesOf(def) : []
  const stageIdx = Math.min(stage, Math.max(0, names.length - 1))
  const draft = stateOf(realmId, stageIdx, 0)
  const required = (() => {
    try {
      return requiredCultivation(draft)
    } catch {
      return null
    }
  })()
  const lifespan = REALM_NUMBERS[realmId]?.lifespan
  const inList = SELECTABLE.some((r) => r.id === realmId)

  const apply = () => {
    if (required === null) return setResult({ ok: false, text: '这个境界缺少修为数值，无法设置' })
    const c = parseNum(cult)
    const a = parseNonNegInt(age)
    const l = parseNum(luck)
    const p = parseNum(power)
    if (c === null || c < 0) return setResult({ ok: false, text: '修为要填不小于 0 的数字' })
    if (a === null) return setResult({ ok: false, text: '年龄要填不小于 0 的整数' })
    if (l === null) return setResult({ ok: false, text: `运要填 ${LUCK.min}–${LUCK.max} 的数字` })
    if (p === null || p < 0) return setResult({ ok: false, text: '机缘战力要填不小于 0 的数字' })
    const cultivation = Math.min(c, required)
    const realm = settleStages(stateOf(realmId, stageIdx, cultivation))
    const changedRealm = realmId !== game.realm.realmId
    const next: GameState = {
      ...game,
      realm,
      time: { ...game.time, birthYear: game.time.year - a },
      luck: Math.min(LUCK.max, Math.max(LUCK.min, l)),
      powerBonus: p,
    }
    if (def?.flags.dynamicSteps) {
      // 道境：进入这一步的年份取现在，免得立刻超时
      if (changedRealm || game.daoStepStartYear === undefined || realm.stage !== game.realm.stage) next.daoStepStartYear = game.time.year
    } else {
      delete next.daoStepStartYear
    }
    writeGame(next)
    setResult({
      ok: true,
      text: `已应用${cultivation < c ? `（修为超过上限，已取 ${required}）` : ''}${changedRealm ? '；大境界变了，地图会自动按新境界整理' : ''}`,
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="大境界">
          <select
            className={inputCls}
            value={realmId}
            onChange={(e) => {
              setRealmId(e.target.value)
              setStage(0)
            }}
          >
            {!inList && <option value={realmId}>{def?.name ?? realmId}（不可选）</option>}
            {SELECTABLE.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="小境界">
          <select className={inputCls} value={stageIdx} onChange={(e) => setStage(Number(e.target.value))}>
            {names.map((n, i) => (
              <option key={i} value={i}>
                {n}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field
        label="修为"
        hint={required === null ? undefined : `当前小境界上限 ${required.toLocaleString('zh-CN')}（临破线 ${vergeLine(draft).toLocaleString('zh-CN')}）；超过上限按上限算，非最后一个小境界修为满了会自动晋升`}
      >
        <input className={inputCls} type="number" inputMode="decimal" min={0} value={cult} onChange={(e) => setCult(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="年龄" hint={lifespan == null ? '寿元无限' : `本境界寿元 ${lifespan.toLocaleString('zh-CN')} 年，到了会坐化`}>
          <input className={inputCls} type="number" inputMode="numeric" min={0} step={1} value={age} onChange={(e) => setAge(e.target.value)} />
        </Field>
        <Field label={`运（${LUCK.min}–${LUCK.max}）`}>
          <input className={inputCls} type="number" inputMode="decimal" min={LUCK.min} max={LUCK.max} value={luck} onChange={(e) => setLuck(e.target.value)} />
        </Field>
      </div>
      <Field label="机缘战力（永久加成）">
        <input className={inputCls} type="number" inputMode="decimal" min={0} value={power} onChange={(e) => setPower(e.target.value)} />
      </Field>
      <div>
        <button type="button" className={btnPrimaryCls} onClick={apply}>
          应用境界与属性
        </button>
      </div>
      <Notice result={result} />
    </div>
  )
}

export function RealmSection() {
  const game = useGame()
  // 提示放在表单外面：应用后游戏状态变了、表单会重建，提示不能跟着丢
  const [result, setResult] = useState<Result>(null)
  // 游戏状态变了（打坐、突破等）就用新值重建表单，免得输入框里是旧数
  const key = [game.realm.realmId, game.realm.stage, game.realm.cultivation, game.time.year, game.time.birthYear, game.luck, game.powerBonus].join('|')
  return (
    <Section title="境界">
      <RealmForm key={key} game={game} result={result} setResult={setResult} />
    </Section>
  )
}
