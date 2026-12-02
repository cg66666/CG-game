import { z } from 'zod'
import { defineModule } from '../../module'
import { REALMS, type RealmDef } from './data'
import { REALM_NUMBERS, VERGE_RATIO, type RealmNumbers } from './numbers'

export * from './data'
export * from './numbers'
export * from './attributes'

/** 某个角色当前所处的境界位置（主角、NPC 通用） */
export const realmStateSchema = z.object({
  realmId: z.string(),
  /** 小境界下标；没有小境界时为 0；道境为当前第几步（从 0 开始） */
  stage: z.number().int().min(0),
  /** 当前小境界已积累的修为 */
  cultivation: z.number().min(0),
  /** 道境总步数，由所修之道的强度决定；进入道境前不填 */
  daoSteps: z.number().int().positive().optional(),
})
export type RealmState = z.infer<typeof realmStateSchema>

export function getRealm(id: string): RealmDef | undefined {
  return REALMS.find((r) => r.id === id)
}

function mustGetRealm(id: string): RealmDef {
  const realm = getRealm(id)
  if (!realm) throw new Error(`未知境界：${id}`)
  return realm
}

/** 当前大境界一共有几个小境界（步）；没有划分时算 1 个 */
export function stageCount(state: RealmState): number {
  const realm = mustGetRealm(state.realmId)
  if (realm.flags.dynamicSteps) {
    if (!state.daoSteps) throw new Error(`${realm.name}需要先确定步数（daoSteps）`)
    return state.daoSteps
  }
  return Math.max(1, realm.stages.length)
}

/** 显示用的境界名，如「炼体三境」「月境」「星辰境初期」「道境·第 2 步」 */
export function formatRealm(state: RealmState): string {
  const realm = mustGetRealm(state.realmId)
  if (realm.flags.dynamicSteps) return `${realm.name}·第 ${state.stage + 1} 步`
  return realm.stages[state.stage] ?? realm.name
}

function numbersOf(realmId: string): RealmNumbers {
  const nums = REALM_NUMBERS[realmId]
  if (!nums) throw new Error(`境界 ${realmId} 缺少数值`)
  return nums
}

/** 当前小境界圆满需要的修为（取自草稿数值） */
export function requiredCultivation(state: RealmState): number {
  const realm = mustGetRealm(state.realmId)
  const nums = numbersOf(realm.id)
  const value = realm.flags.dynamicSteps ? nums.cultivationPerStep : nums.cultivation[state.stage]
  if (value === undefined) throw new Error(`境界 ${realm.id} 第 ${state.stage} 个小境界缺少修为数值`)
  return value
}

/** 整个大境界所需的总修为；道境按 daoSteps 计算 */
export function realmTotalCultivation(realmId: string, daoSteps = 1): number {
  const realm = mustGetRealm(realmId)
  const nums = numbersOf(realmId)
  if (realm.flags.dynamicSteps) return (nums.cultivationPerStep ?? 0) * daoSteps
  return nums.cultivation.reduce((a, b) => a + b, 0)
}

/** 修炼状态：修炼中（可以打坐）/ 临破（打坐无效，需外部经验）/ 待突破（最后一个小境界已满，等待突破大境界） */
export type RealmPhase = 'cultivating' | 'verge' | 'full'

export const PHASE_LABELS: Record<RealmPhase, string> = { cultivating: '修炼中', verge: '临破', full: '待突破' }

/** 当前小境界的临破线 */
export function vergeLine(state: RealmState): number {
  return Math.floor(requiredCultivation(state) * VERGE_RATIO)
}

/** 由修为算出的修炼状态（不单独存储，不会和修为对不上） */
export function realmPhase(state: RealmState): RealmPhase {
  if (state.cultivation >= requiredCultivation(state)) return 'full'
  if (state.cultivation >= vergeLine(state)) return 'verge'
  return 'cultivating'
}

/** 带状态的显示名，如「炼体三境」「星辰境中期（临破）」「星辰境圆满（待突破）」 */
export function formatRealmStatus(state: RealmState): string {
  const phase = realmPhase(state)
  return phase === 'cultivating' ? formatRealm(state) : `${formatRealm(state)}（${PHASE_LABELS[phase]}）`
}

/**
 * 同一大境界内，修为满了就自动晋升小境界，多出的修为带到下一个小境界；
 * 最后一个小境界不自动晋升（要按成功率突破大境界），修为最多到圆满，不再累积。
 */
export function settleStages(state: RealmState): RealmState {
  const s = { ...state }
  const last = stageCount(s) - 1
  while (s.stage < last) {
    const req = requiredCultivation(s)
    if (s.cultivation < req) break
    s.cultivation -= req
    s.stage += 1
  }
  if (s.stage === last) s.cultivation = Math.min(s.cultivation, requiredCultivation(s))
  return s
}

/**
 * 打坐若干年。修为按打坐速度增长，最多到当前小境界的临破线；进入临破后打坐不再增加修为。
 * 所以只靠打坐，大小境界都突破不了。
 */
export function meditate(state: RealmState, years: number): { state: RealmState; gained: number; phase: RealmPhase } {
  if (!(years >= 0)) throw new Error('打坐年数必须是非负数')
  const s = settleStages(state)
  const line = vergeLine(s)
  if (s.cultivation >= line) return { state: s, gained: 0, phase: realmPhase(s) }
  const next = Math.min(s.cultivation + numbersOf(s.realmId).meditationPerYear * years, line)
  const after = { ...s, cultivation: next }
  return { state: after, gained: next - s.cultivation, phase: realmPhase(after) }
}

/**
 * 外部经验（战斗、奇遇等）：不受临破限制，补满后小境界自动晋升；
 * 最后一个小境界补满即圆满，多出的经验不再累积。
 */
export function gainExperience(
  state: RealmState,
  amount: number,
): { state: RealmState; stagesGained: number; phase: RealmPhase } {
  if (!(amount >= 0)) throw new Error('经验必须是非负数')
  const after = settleStages({ ...state, cultivation: state.cultivation + amount })
  return { state: after, stagesGained: after.stage - state.stage, phase: realmPhase(after) }
}

/** 突破到下一个大境界的成功率：基础成功率 + 丹药加成，不超过 maxRate；已是最高境界返回 null */
export function breakthroughChance(realmId: string, pillBonus = 0): number | null {
  if (!(pillBonus >= 0)) throw new Error('丹药加成必须是非负数')
  const nums = numbersOf(realmId)
  if (nums.breakthroughRate === null || nums.maxRate === null) return null
  const rate = Math.min(nums.breakthroughRate + pillBonus, nums.maxRate)
  return Math.round(rate * 10_000) / 10_000
}

export interface NextPosition {
  realmId: string
  stage: number
  /** 是否跨大境界（跨大境界才需要按成功率判定，踏天境还要渡雷劫） */
  crossRealm: boolean
}

/** 下一个境界位置；已是最高境界时返回 null */
export function nextPosition(state: RealmState): NextPosition | null {
  if (state.stage + 1 < stageCount(state)) {
    return { realmId: state.realmId, stage: state.stage + 1, crossRealm: false }
  }
  const realm = mustGetRealm(state.realmId)
  const next = REALMS.find((r) => r.order === realm.order + 1)
  return next ? { realmId: next.id, stage: 0, crossRealm: true } : null
}

/** 道境身死后回档的位置：神境初期，修为清零 */
export function daoDeathRollback(): RealmState {
  return { realmId: 'shen', stage: 0, cultivation: 0 }
}

export type BreakthroughResult =
  | { outcome: 'success'; state: RealmState }
  /** 失败掉境界：stagesLost 为实际掉的小境界数 */
  | { outcome: 'dropped'; state: RealmState; stagesLost: number }
  /** 道境一步错即死，回档到神境初期 */
  | { outcome: 'daoDeath'; state: RealmState }

/**
 * 尝试突破到下一个大境界。必须处于待突破（最后一个小境界修为已满）。
 * @param roll 0–1 之间的随机数，由调用方用种子随机数给出；roll < 成功率即成功
 * @param pillBonus 丹药加成
 * @param daoSteps 突破进入道境时必须给出：所修之道决定的步数
 */
export function attemptBreakthrough(
  state: RealmState,
  roll: number,
  options: { pillBonus?: number; daoSteps?: number } = {},
): BreakthroughResult {
  if (realmPhase(state) !== 'full') throw new Error(`${formatRealm(state)}尚未圆满，不能突破`)
  const next = nextPosition(state)
  if (!next || !next.crossRealm) throw new Error(`${formatRealm(state)}已是最高境界`)
  const chance = breakthroughChance(state.realmId, options.pillBonus ?? 0) ?? 0
  if (roll < chance) {
    const entering = mustGetRealm(next.realmId)
    if (entering.flags.dynamicSteps && !options.daoSteps) throw new Error(`进入${entering.name}需要先确定步数（daoSteps）`)
    const nextState: RealmState = { realmId: next.realmId, stage: 0, cultivation: 0 }
    if (entering.flags.dynamicSteps) nextState.daoSteps = options.daoSteps
    return { outcome: 'success', state: nextState }
  }
  return failBreakthrough(state)
}

/** 突破失败的结果：道境身死回档，其余境界按 failDrop 掉小境界、修为清零 */
export function failBreakthrough(state: RealmState): BreakthroughResult {
  const realm = mustGetRealm(state.realmId)
  if (realm.flags.failureIsDeath) return { outcome: 'daoDeath', state: daoDeathRollback() }
  const drop = numbersOf(realm.id).failDrop ?? 0
  const stage = Math.max(0, state.stage - drop)
  return { outcome: 'dropped', state: { ...state, stage, cultivation: 0 }, stagesLost: state.stage - stage }
}

/** 道境当前这一步是否超时（每步限时见 stepTimeLimitYears）；超时即一步错，身死回档到神境初期，回档位置用 daoDeathRollback() */
export function isDaoStepTimeUp(yearsInStep: number): boolean {
  const limit = numbersOf('dao').stepTimeLimitYears
  return limit !== undefined && yearsInStep >= limit
}

/** 寿元是否耗尽（耗尽即坐化，游戏结束）；寿命无限的境界永远返回 false */
export function isLifespanExhausted(realmId: string, age: number): boolean {
  const lifespan = numbersOf(realmId).lifespan
  return lifespan !== null && age >= lifespan
}

/** 境界体系的文字说明，供拼进提示词，让 LLM 了解力量体系 */
export function realmSystemText(): string {
  return REALMS.map((r) => {
    // 「星辰境初期」在说明里只写「初期」，避免重复境界名
    const names = r.stages.map((s) => (s.startsWith(r.name) ? s.slice(r.name.length) : s))
    const stages = names.length ? `（${names.join('、')}）` : ''
    return `${r.order}. ${r.name}${stages}${r.description ? `：${r.description}` : ''}`
  }).join('\n')
}

export const realmModule = defineModule<RealmState>({
  id: 'realm',
  name: '境界与属性',
  description: '作者写死的十六大境界，主角当前所处的境界，以及和境界挂钩的人物属性（攻击、防御、身法、神识、运）与战力',
  schema: realmStateSchema,
  async init(_ctx) {
    return { realmId: 'lianti', stage: 0, cultivation: 0 }
  },
})
