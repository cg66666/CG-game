// 物品的类别、效果、功法特质的随机生成：战利品（战斗）和机缘拾得（游历、赶路中的非交互小事件）走同一套逻辑。
// 品级由调用方定；名字和描述由 AI 现场写（或在 AI 失败时用占位名），所以这里只定「骨架」（PendingItem），再用 grantItem 放进行囊。
import { getRealm, type RealmState } from '../modules/realm'
import { hashPriceRoll, type PriceRoll } from '../modules/trade/value'
import { nextRandom } from '../random'
import type { GameState } from './index'
import type { Item, ItemData } from './item'
import { CATEGORY_LABELS, EFFECT_LABELS, ITEMS, gradeLabel, rollItemStage, type ArtifactEffect, type ItemCategory, type ItemEffect } from './items'
import { TECHNIQUE_EFFECT_LABELS, TECHNIQUE_TYPE_LABELS, rollTechniqueTraits, techniqueTypeOf } from './techniques'

/** 一件物品由代码定好的骨架：类别、效果，功法还有具体效果和适合度 */
export interface ItemTraits {
  category: ItemCategory
  effect: ItemEffect
  /** 功法（effect = 'technique'）的具体效果：被动型是 combatWin 等，属性型是 attrAtk 等 */
  techniqueEffect?: ArtifactEffect
  /** 功法的适合度（学习成功率），掷定后不变 */
  compatibility?: number
  /** 小境界下标（0 起）：实物和功法有，消耗品没有（用户 2026-12-08 定，见 items.ts 的 rollItemStage） */
  stage?: number
}

/** 待命名的物品：骨架 + 品级（大境界的 realmId）；名字和描述还没有 */
export interface PendingItem extends ItemTraits {
  grade: string
  /** 价格随机数（初始化时掷定的两个 [0,1) 数，价格由 itemValue 按当前身家现算）：交易里买到的货物带着，放进行囊时一并写入；战利品、拾得的物品没有，放进行囊时由 grantItem 按 id 哈希补（对玩家不可见） */
  priceRoll?: PriceRoll
}

/** 按权重表（键 → 权重）抽一个键：一个随机数，从前往后累加 */
function pickKey<K extends string>(weights: Record<K, number>, rng: number): [K, number] {
  const keys = Object.keys(weights) as K[]
  const total = keys.reduce((a, k) => a + weights[k], 0)
  const [v, next] = nextRandom(rng)
  let acc = 0
  for (const k of keys) {
    acc += weights[k]
    if (v * total < acc) return [k, next]
  }
  return [keys[keys.length - 1]!, next]
}

/** 这个品级可掷的实物效果权重：高于功法最高品级（苍穹境）时去掉功法 */
function artifactWeightsFor(grade: string | undefined): typeof ITEMS.artifactEffectWeights {
  const max = getRealm(ITEMS.techniqueMaxGrade)?.order ?? Infinity
  const order = grade === undefined ? undefined : getRealm(grade)?.order
  if (order === undefined || order <= max) return ITEMS.artifactEffectWeights
  // 权重为 0 的键不会被抽中（pickKey 在累加到它之前就已返回）
  return { ...ITEMS.artifactEffectWeights, technique: 0 }
}

/**
 * 掷一件物品的类别、效果和功法特质：按 ITEMS 的权重先掷消耗品还是实物，再掷效果；掷到功法再掷类型、具体效果和适合度。
 * 战斗掉落（planBattle）直接用它，随机数的消耗顺序和原来一致。返回 [骨架, 新随机数状态]。
 * 给了品级且它在 ITEMS.consumableOnlyGrades 里（炼体境没有实物和功法）时，类别照常掷（保持随机数消耗顺序）但改成消耗品；
 * 品级高于 ITEMS.techniqueMaxGrade（苍穹境以上没有功法）时，实物效果从去掉功法的权重里掷（同样只消耗一个随机数）。
 * 给了品级和参照境界 ref 且结果不是消耗品时，最后再掷小境界（rollItemStage，多消耗一个随机数）：战利品的 ref 是敌人的境界位置，
 * 机缘拾得和交易货物是主角当前境界。不给 ref 时不掷（stage 缺省）。
 */
export function rollLootTraits(rng: number, grade?: string, ref?: Pick<RealmState, 'realmId' | 'stage'>): [ItemTraits, number] {
  let r = rng
  let category: ItemCategory
  ;[category, r] = pickKey(ITEMS.categoryWeights, r)
  if (grade !== undefined && ITEMS.consumableOnlyGrades.includes(grade)) category = 'consumable'
  let effect: ItemEffect
  ;[effect, r] = category === 'consumable' ? pickKey(ITEMS.consumableEffectWeights, r) : pickKey(artifactWeightsFor(grade), r)
  const traits: ItemTraits = { category, effect }
  if (effect === 'technique') {
    const [t, r2] = rollTechniqueTraits(r)
    r = r2
    traits.techniqueEffect = t.effect
    traits.compatibility = t.compatibility
  }
  if (grade !== undefined && ref && category !== 'consumable') {
    const [stage, r3] = rollItemStage(r, grade, ref)
    r = r3
    traits.stage = stage
  }
  return [traits, r]
}

/** 给定品级掷出一件待命名的物品（随机数写回返回的 game）；实物和功法的小境界以 ref（缺省主角当前境界）为参照掷定 */
export function rollItemTraits(game: GameState, grade: string, ref: Pick<RealmState, 'realmId' | 'stage'> = game.realm): { game: GameState; item: PendingItem } {
  const [traits, rng] = rollLootTraits(game.rng, grade, ref)
  return { game: { ...game, rng }, item: { grade, ...traits } }
}

/** 给提示词用的说明：品级名（有小境界时是全名，如「星辰境中期」）、类别（功法写成「实物·功法（被动型）」）、效果文字 */
export function describePendingItem(p: PendingItem): { grade: string; category: string; effect: string } {
  const grade = gradeLabel(p.grade, p.category === 'consumable' ? undefined : p.stage)
  if (p.effect === 'technique' && p.techniqueEffect) {
    const e = p.techniqueEffect
    return {
      grade,
      category: `实物·功法（${TECHNIQUE_TYPE_LABELS[techniqueTypeOf(e)]}）`,
      effect: TECHNIQUE_EFFECT_LABELS[e] ?? EFFECT_LABELS[e],
    }
  }
  return { grade, category: CATEGORY_LABELS[p.category], effect: EFFECT_LABELS[p.effect] }
}

/** AI 没写成时的占位物品：无名丹药 / 无名功法 / 无名宝物，效果说明当描述 */
export function fallbackItemData(p: PendingItem): ItemData {
  const d = describePendingItem(p)
  const kind = p.category === 'consumable' ? '丹药' : p.effect === 'technique' ? '功法' : '宝物'
  return { name: `无名${kind}`, kind, description: `来历不明的${kind}，${d.effect}。` }
}

/**
 * 把一件物品放进行囊：补上 id、品级（含小境界，消耗品不写）、类别、效果、获得年份，功法带上具体效果和适合度，并写入价格随机数 priceRoll（价格不存，itemValue 按当前身家现算）。
 * id 用一个随机数（写回 game.rng），可复现。返回新的 game 和放进去的物品。
 */
export function grantItem(game: GameState, pending: PendingItem, data: ItemData): { game: GameState; item: Item } {
  const [v, rng] = nextRandom(game.rng)
  const item: Item = {
    ...data,
    id: `item-${game.time.year}-${Math.floor(v * 0x100000000).toString(36)}`,
    obtainedYear: game.time.year,
    grade: pending.grade,
    ...(pending.category !== 'consumable' && pending.stage !== undefined ? { stage: pending.stage } : {}),
    category: pending.category,
    effect: pending.effect,
    ...(pending.techniqueEffect !== undefined ? { techniqueEffect: pending.techniqueEffect } : {}),
    ...(pending.compatibility !== undefined ? { compatibility: pending.compatibility } : {}),
    ...(pending.priceRoll !== undefined ? { priceRoll: pending.priceRoll } : {}),
  }
  // 所有物品放进行囊时就有价格随机数（用户 2026-12-10 定，对玩家不可见）：没带的按 id 哈希补，不消耗 game.rng
  if (item.priceRoll === undefined) item.priceRoll = hashPriceRoll(item.id)
  return { game: { ...game, rng, inventory: [...game.inventory, item] }, item }
}
