// 人脉里的人：年龄、惰性推演（修为、突破、寿尽、意外身死）、绑定地域、死讯，以及开发模式用的增改删。
// 推演按段跳着算（一段 = 到下一个小境界 / 突破 / 寿尽 / 今年为止），不逐年循环：高境界一次游历就是几十万年。
import type { ActionResult, GameEvent, GameState } from '../../game'
import { nextRandom } from '../../random'
import { geoMapOf, locationChain, locationLabel } from '../map'
import { mapTierOf } from '../map/tree'
import {
  REALM_NUMBERS,
  attemptBreakthrough,
  getRealm,
  realmPhase,
  realmTotalCultivation,
  requiredCultivation,
  settleStages,
  type RealmState,
} from '../realm'
import { companionsOf } from './companions'
import { SOCIAL } from './data'
import type { FoeSeed, Person, Talent } from './types'

/** 某一年时这个人的年龄 */
export const personAge = (p: Person, year: number): number => Math.max(0, year - p.bornYear)

/** 按境界取寿元；寿元不限的境界返回 SOCIAL.endlessLifespanAs 的寿元（算年龄、速度、意外用） */
export function referenceLifespan(realmId: string): number {
  return REALM_NUMBERS[realmId]?.lifespan ?? REALM_NUMBERS[SOCIAL.endlessLifespanAs]!.lifespan!
}

/** 每年意外身死的概率（按寿元折算） */
export function accidentChance(realmId: string): number {
  return (SOCIAL.accidentPerYear * REALM_NUMBERS['lianti']!.lifespan!) / referenceLifespan(realmId)
}

/** 几何分布：第几年出事（≥ 1）；u ∈ [0, 1) */
function yearsUntil(p: number, u: number): number {
  if (p <= 0) return Infinity
  if (p >= 1) return 1
  return Math.max(1, Math.ceil(Math.log1p(-u) / Math.log1p(-p)))
}

/** 这个位置还推演修为吗：道境及以上不推演；神境修满后不突破，也就停了 */
function stillCultivates(realm: RealmState): boolean {
  const order = getRealm(realm.realmId)!.order
  if (order >= getRealm('dao')!.order) return false
  return !(realm.realmId === 'shen' && realmPhase(realm) === 'full')
}

const OLD_AGE = '寿元耗尽，坐化'
const ACCIDENT = '在外遭了不测'

/**
 * 把一个人从 updatedYear 推演到 year：修为增长、小境界晋升、大境界按成功率突破（失败掉境界）、寿尽、意外身死。
 * 只改 realm / updatedYear / death，不改 seen。已死或时间没走返回原对象，不消耗随机数。返回 [人, 新随机数状态]。
 */
export function catchUpPerson(p: Person, year: number, rng: number): [Person, number] {
  if (p.death || year <= p.updatedYear) return [p, rng]
  const factor = SOCIAL.talents[p.talent]!.factor
  let realm = settleStages(p.realm)
  let now = p.updatedYear
  let r = rng
  const dead = (at: number, reason: string): [Person, number] => [{ ...p, realm, updatedYear: at, death: { year: at, reason } }, r]

  for (let segment = 0; segment < SOCIAL.maxSegments && now < year; segment++) {
    const lifespan = REALM_NUMBERS[realm.realmId]!.lifespan
    const oldAgeYear = lifespan === null ? Infinity : p.bornYear + lifespan
    if (oldAgeYear <= now) return dead(now, OLD_AGE)

    const growing = stillCultivates(realm)
    let speed = 0
    let need = Infinity // 到当前小境界圆满还要几年
    if (growing) {
      const total = realmTotalCultivation(realm.realmId, realm.daoSteps)
      speed = (total / (referenceLifespan(realm.realmId) * SOCIAL.cultivationLifeShare)) * factor
      need = Math.max(0, Math.ceil((requiredCultivation(realm) - realm.cultivation) / speed))
    }
    const end = Math.min(year, now + need, oldAgeYear)
    const years = end - now
    if (years > 0) {
      const [u, next] = nextRandom(r)
      r = next
      const k = yearsUntil(accidentChance(realm.realmId), u)
      if (k <= years) return dead(now + k, ACCIDENT)
    }
    now = end
    if (end >= oldAgeYear) return dead(end, OLD_AGE)

    if (growing) {
      let cultivation = realm.cultivation + speed * years
      // 走满了所需年数就按圆满算，免得浮点误差差一点点
      if (years >= need) cultivation = Math.max(cultivation, requiredCultivation(realm))
      realm = settleStages({ ...realm, cultivation })
      if (realmPhase(realm) === 'full' && getRealm(realm.realmId)!.order < getRealm('shen')!.order) {
        const [roll, next] = nextRandom(r)
        r = next
        realm = attemptBreakthrough(realm, roll).state
      }
    }
  }
  return [{ ...p, realm, updatedYear: year }, r]
}

/** 把符合条件的活人推演到今年；没有这样的人或时间没走时原样返回（不消耗随机数） */
function catchUpWhere(game: GameState, pick: (p: Person) => boolean): GameState {
  let rng = game.rng
  let changed = false
  const next = game.social.people.map((p) => {
    if (!pick(p)) return p
    const [q, r] = catchUpPerson(p, game.time.year, rng)
    rng = r
    if (q !== p) changed = true
    return q
  })
  return changed ? { ...game, rng, social: { ...game.social, people: next } } : game
}

/** 把人脉里所有活人推演到今年 */
export const catchUpAll = (game: GameState): GameState => catchUpWhere(game, () => true)

/** 只推演同行者（事件开头用，免得寿尽的人还在帮忙打架）；身故的仍带着 companionSince，由 finishJourney 告知 */
export const catchUpCompanions = (game: GameState): GameState => catchUpWhere(game, (p) => p.companionSince !== undefined)

/**
 * 绑定地域是否包含主角当前地点：从相遇地的各级区域里找一个地图上还在的，往上走到
 * mapTierOf(此人大境界序号) + 2 级（超出树顶取树顶），主角当前地点在这个区域里就算。没有地图或一个都找不到按不包含。
 */
export function personInReach(game: GameState, p: Person): boolean {
  const geo = geoMapOf(game)
  if (!geo) return false
  let region = p.home.regionIds.map((id) => geo.regionById.get(id)).find((x) => x !== undefined)
  if (!region) return false
  const level = mapTierOf(getRealm(p.realm.realmId)!.order) + SOCIAL.homeLevelAboveTier
  while (region.level < level && region.parentCell) region = region.parentCell.region
  const id = region.id
  return locationChain(game).some((c) => c.region.id === id)
}

/** 游历 / 赶路结束后调用：推演所有人，对已死未知、绑定地域包含当前地点的人掷死讯 */
export function hearDeaths(game: GameState): ActionResult {
  if (game.status === 'dead' || game.social.people.length === 0) return { game, events: [] }
  const g = catchUpAll(game)
  const events: GameEvent[] = []
  let rng = g.rng
  const people = g.social.people.map((p) => {
    if (!p.death || p.deathKnown || !personInReach(g, p)) return p
    const [v, next] = nextRandom(rng)
    rng = next
    if (v >= SOCIAL.hearDeathChance) return p
    events.push({ kind: 'system', text: `听闻噩耗：${p.title ? `${p.title}` : ''}${p.name}已经不在人世` })
    return { ...p, deathKnown: true }
  })
  return { game: rng === g.rng ? g : { ...g, rng, social: { ...g.social, people } }, events }
}

export function removePerson(game: GameState, id: string): GameState {
  return { ...game, social: { ...game.social, people: game.social.people.filter((p) => p.id !== id) } }
}

/** 开发模式用：改一个人物的字段（id 不能改）；改成已故时一并结束同行 */
export function patchPerson(game: GameState, id: string, patch: Partial<Person>): GameState {
  const people = game.social.people.map((p) => {
    if (p.id !== id) return p
    const next: Person = { ...p, ...patch, id: p.id }
    return patch.death ? leaveParty(next) : next
  })
  return { ...game, social: { ...game.social, people } }
}

/** 去掉同行标记 */
export function leaveParty(p: Person): Person {
  if (p.companionSince === undefined) return p
  const next = { ...p }
  delete next.companionSince
  return next
}

/** 按 SOCIAL.talents 的权重抽隐藏天资 */
export function rollTalent(rng: number): [Talent, number] {
  const [t, next] = nextRandom(rng)
  let talent = 0
  for (let acc = 0; talent < SOCIAL.talents.length - 1; talent++) {
    acc += SOCIAL.talents[talent]!.weight
    if (t < acc) break
  }
  return [talent as Talent, next]
}

/** 按境界掷年龄（本境界寿元 × SOCIAL.ageRatio 里的随机数），返回出生年 */
export function rollBornYear(rng: number, realmId: string, year: number): [number, number] {
  const [a, next] = nextRandom(rng)
  const [lo, hi] = SOCIAL.ageRatio
  const age = Math.max(SOCIAL.minAge, Math.round(referenceLifespan(realmId) * (lo + (hi - lo) * a)))
  return [year - age, next]
}

/** 主角当前所在的各级区域和地名，记作相遇地 */
export function currentHome(game: GameState): Person['home'] {
  return { regionIds: locationChain(game).map((x) => x.region.id), placeText: locationLabel(game) ?? '不知何处' }
}

/** 由别的模块结下的仇人（如被抢后放走的行商）记入人脉；天资和年龄由代码掷 */
export function addFoe(game: GameState, seed: FoeSeed, deed: string): ActionResult {
  const year = game.time.year
  const [talent, r1] = rollTalent(game.rng)
  const [bornYear, rng] = rollBornYear(r1, seed.realm.realmId, year)
  const person: Person = {
    ...seed,
    id: `p-${game.social.nextId}`,
    talent,
    bornYear,
    favor: SOCIAL.favorMerchantFoe,
    metYear: year,
    updatedYear: year,
    seen: { year, realm: seed.realm },
    home: currentHome(game),
    deeds: [{ year, text: deed }],
  }
  return {
    game: { ...game, rng, social: { nextId: game.social.nextId + 1, people: [...game.social.people, person] } },
    events: [{ kind: 'system', text: `你与${person.name}结下了梁子` }],
  }
}

// ---- 同行 ----

/** 改一个人物并记一条往来；顺便把最后一次见到的样子更新到现在 */
export function meetAgain(game: GameState, id: string, change: { favor?: number; deed: string }): GameState {
  const year = game.time.year
  const people = game.social.people.map((p) =>
    p.id === id
      ? {
          ...p,
          favor: p.favor + (change.favor ?? 0),
          updatedYear: Math.max(p.updatedYear, year),
          seen: { year, realm: p.realm },
          deeds: [...p.deeds, { year, text: change.deed }].slice(-SOCIAL.deedLimit),
        }
      : p,
  )
  return { ...game, social: { ...game.social, people } }
}

const update = (game: GameState, id: string, fn: (p: Person) => Person): GameState => ({
  ...game,
  social: { ...game.social, people: game.social.people.map((p) => (p.id === id ? fn(p) : p)) },
})

/** 能不能邀他同行：好感够、名额未满、在世、还没同行 */
export function canInvite(game: GameState, id: string): boolean {
  const p = game.social.people.find((x) => x.id === id)
  if (!p || game.status === 'dead' || p.death || p.companionSince !== undefined) return false
  return p.favor >= SOCIAL.companionFavor && companionsOf(game).length < SOCIAL.companionMax
}

/** 邀其同行（对方必定答应）；不满足条件时什么也不发生 */
export function inviteCompanion(game: GameState, id: string): ActionResult {
  if (!canInvite(game, id)) return { game, events: [] }
  const g = update(meetAgain(game, id, { deed: '与你结伴同行' }), id, (p) => ({ ...p, companionSince: game.time.year }))
  const name = g.social.people.find((p) => p.id === id)!.name
  return { game: g, events: [{ kind: 'system', text: `${name}与你结伴同行` }] }
}

/** 道别；没在同行时什么也不发生 */
export function dismissCompanion(game: GameState, id: string): ActionResult {
  const found = game.social.people.find((p) => p.id === id)
  if (!found || found.companionSince === undefined) return { game, events: [] }
  if (found.death) return { game: update(game, id, leaveParty), events: [] }
  const g = update(meetAgain(game, id, { deed: '与你道别，各走各路' }), id, leaveParty)
  return { game: g, events: [{ kind: 'system', text: `你与${found.name}就此别过` }] }
}

/** 一次游历 / 赶路结束时，好感为 favor 的同行者自行离开的概率 */
export function leaveChance(favor: number): number {
  return Math.max(SOCIAL.companionLeaveMin, SOCIAL.companionLeaveBase * (1 - favor / 100))
}

/**
 * 游历 / 赶路收尾：推演所有人 → 同行者身故的告知并标已知 → 活着的更新最后一次见到的样子、掷是否离开 → 掷死讯。
 */
export function finishJourney(game: GameState): ActionResult {
  if (game.status === 'dead' || game.social.people.length === 0) return { game, events: [] }
  const g = catchUpAll(game)
  const year = g.time.year
  const events: GameEvent[] = []
  let rng = g.rng
  let changed = false
  const people = g.social.people.map((p) => {
    if (p.companionSince === undefined) return p
    changed = true
    if (p.death) {
      if (!p.deathKnown) events.push({ kind: 'system', text: `同行的${p.name}在途中身故` })
      return { ...leaveParty(p), deathKnown: true }
    }
    const [v, next] = nextRandom(rng)
    rng = next
    const here: Person = { ...p, seen: { year, realm: p.realm } }
    if (v >= leaveChance(p.favor)) return here
    events.push({ kind: 'system', text: `${p.name}向你辞行，独自去了` })
    return { ...leaveParty(here), deeds: [...p.deeds, { year, text: '同行一程后向你辞行' }].slice(-SOCIAL.deedLimit) }
  })
  const heard = hearDeaths(changed ? { ...g, rng, social: { ...g.social, people } } : g)
  return { game: heard.game, events: [...events, ...heard.events] }
}
