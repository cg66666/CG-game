// 行囊：添加物品（品级、小境界、类别、效果、名字）、删除物品。用引擎的 fallbackItemData / grantItem 放进行囊，效果范围受 ITEMS 限制。
import { useState } from 'react'
import {
  CATEGORY_LABELS,
  EFFECT_LABELS,
  ITEMS,
  REALMS,
  TECHNIQUES,
  TECHNIQUE_EFFECT_LABELS,
  clampStage,
  fallbackItemData,
  getRealm,
  gradeLabel,
  grantItem,
  type ArtifactEffect,
  type ItemCategory,
  type ItemEffect,
  type PendingItem,
} from '@cg-game/engine'
import { btnCls, btnPrimaryCls, inputCls } from '../ui'
import { Field, Notice, Section, readGame, useGame, writeGame } from './common'

const keysOf = <K extends string>(o: Partial<Record<K, number>>): K[] => (Object.keys(o) as K[]).filter((k) => (o[k] ?? 0) > 0)

const CONSUMABLE_EFFECTS = keysOf(ITEMS.consumableEffectWeights) as ItemEffect[]
const ARTIFACT_EFFECTS = keysOf(ITEMS.artifactEffectWeights) as ItemEffect[]
const TECHNIQUE_EFFECTS = [...new Set([...keysOf(TECHNIQUES.passiveEffectWeights), ...keysOf(TECHNIQUES.attributeEffectWeights)])] as ArtifactEffect[]

/** 这个品级能出的类别 / 效果，和引擎掉落的限制一致：炼体只有消耗品，苍穹以上没有功法 */
function allowedFor(grade: string, category: ItemCategory): ItemEffect[] {
  if (category === 'consumable') return CONSUMABLE_EFFECTS
  const order = getRealm(grade)?.order ?? 0
  const techMax = getRealm(ITEMS.techniqueMaxGrade)?.order ?? Infinity
  return ARTIFACT_EFFECTS.filter((e) => e !== 'technique' || order <= techMax)
}

export function InventorySection() {
  const game = useGame()
  const [grade, setGrade] = useState(game.realm.realmId)
  const [stage, setStage] = useState(0)
  const [category, setCategory] = useState<ItemCategory>('consumable')
  const [effect, setEffect] = useState<ItemEffect>('exp')
  const [techEffect, setTechEffect] = useState<ArtifactEffect>('attrPower')
  const [name, setName] = useState('')
  const [count, setCount] = useState('1')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  // 当前选择可能因为换了品级而不再成立：用派生值，不回写 state
  const consumableOnly = ITEMS.consumableOnlyGrades.includes(grade)
  const cat: ItemCategory = consumableOnly ? 'consumable' : category
  const effects = allowedFor(grade, cat)
  const eff: ItemEffect = effects.includes(effect) ? effect : (effects[0] ?? 'exp')
  // 小境界（非消耗品才有）：换了品级后越界的下标截断到该大境界的范围
  const stageNames = getRealm(grade)?.stages ?? []
  const st = clampStage(grade, stage)

  const add = () => {
    const n = Math.floor(Number(count))
    if (!Number.isFinite(n) || n < 1 || n > 50) return setResult({ ok: false, text: '数量要填 1–50 的整数' })
    const pending: PendingItem = {
      grade,
      category: cat,
      effect: eff,
      ...(cat !== 'consumable' ? { stage: st } : {}),
      ...(eff === 'technique' ? { techniqueEffect: techEffect, compatibility: TECHNIQUES.compatibilityRange[1] } : {}),
    }
    const data = fallbackItemData(pending)
    if (name.trim()) data.name = name.trim()
    let g = readGame()
    for (let i = 0; i < n; i++) g = grantItem(g, pending, data).game
    writeGame(g)
    setResult({ ok: true, text: `已放入行囊：${data.name} ×${n}` })
  }

  const remove = (id: string, label: string) => {
    if (!window.confirm(`确定删除「${label}」吗？`)) return
    const cur = readGame()
    writeGame({ ...cur, inventory: cur.inventory.filter((it) => it.id !== id) })
  }

  return (
    <Section title="行囊" hint="新物品的类别和效果范围与引擎掉落一致；功法适合度取上限，方便测试">
      <div className="grid grid-cols-2 gap-3">
        <Field label="品级（大境界）">
          <select className={inputCls} value={grade} onChange={(e) => setGrade(e.target.value)}>
            {REALMS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="类别" hint={consumableOnly ? '炼体境只有消耗品' : undefined}>
          <select className={inputCls} value={cat} onChange={(e) => setCategory(e.target.value as ItemCategory)}>
            {(Object.keys(CATEGORY_LABELS) as ItemCategory[]).map((c) => (
              <option key={c} value={c} disabled={consumableOnly && c !== 'consumable'}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {cat !== 'consumable' && stageNames.length > 0 && (
        <Field label="小境界">
          <select className={inputCls} value={st} onChange={(e) => setStage(Number(e.target.value))}>
            {stageNames.map((n, i) => (
              <option key={n} value={i}>
                {n}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="效果">
        <select className={inputCls} value={eff} onChange={(e) => setEffect(e.target.value as ItemEffect)}>
          {effects.map((e) => (
            <option key={e} value={e}>
              {EFFECT_LABELS[e]}
            </option>
          ))}
        </select>
      </Field>
      {eff === 'technique' && (
        <Field label="功法的具体效果">
          <select className={inputCls} value={techEffect} onChange={(e) => setTechEffect(e.target.value as ArtifactEffect)}>
            {TECHNIQUE_EFFECTS.map((e) => (
              <option key={e} value={e}>
                {TECHNIQUE_EFFECT_LABELS[e] ?? EFFECT_LABELS[e]}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <Field label="名字（留空用占位名）">
          <input className={inputCls} value={name} placeholder="无名丹药 / 无名宝物 / 无名功法" onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="数量">
          <input className={inputCls} type="number" inputMode="numeric" min={1} max={50} value={count} onChange={(e) => setCount(e.target.value)} />
        </Field>
      </div>
      <div>
        <button type="button" className={btnPrimaryCls} onClick={add}>
          添加物品
        </button>
      </div>
      <Notice result={result} />

      <div className="mt-1 text-xs text-ink-soft">现有 {game.inventory.length} 件</div>
      {game.inventory.length > 0 && (
        <ul className="m-0 flex max-h-72 list-none flex-col overflow-y-auto pl-0">
          {game.inventory.map((it) => {
            const label = `${it.name}（${gradeLabel(it.grade, it.category === 'consumable' ? undefined : (it.stage ?? 0))}·${CATEGORY_LABELS[it.category]}）`
            return (
              <li key={it.id} className="flex items-center justify-between gap-2 border-b border-line/60 py-1 text-xs last:border-0">
                <span className="min-w-0 flex-1 break-words">{label}</span>
                <button type="button" className={`${btnCls} shrink-0`} aria-label={`删除 ${it.name}`} onClick={() => remove(it.id, label)}>
                  删除
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}
