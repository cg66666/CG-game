// 人脉里的人：年龄、惰性推演（修为、突破、寿尽、意外身死）、绑定地域、死讯，以及开发模式用的增改删。
// 推演按段跳着算（一段 = 到下一个小境界 / 突破 / 寿尽 / 今年为止），不逐年循环：高境界一次游历就是几十万年。
import type { ActionResult, GameEvent, GameState } from '../../game'
import { nextRandom } from '../../random'
import { geoMapOf, locationChain } from '../map'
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
import { SOCIAL } from './data'
import type { Person } from './types'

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

/** 把人脉里所有活人推演到今年；没有人或时间没走时原样返回（不消耗随机数） */
export function catchUpAll(game: GameState): GameState {
  const people = game.social.people
  let rng = game.rng
  let changed = false
  const next = people.map((p) => {
    const [q, r] = catchUpPerson(p, game.time.year, rng)
    rng = r
    if (q !== p) changed = true
    return q
  })
  return changed ? { ...game, rng, social: { ...game.social, people: next } } : game
}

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

/** 开发模式用：改一个人物的字段（id 不能改） */
export function patchPerson(game: GameState, id: string, patch: Partial<Person>): GameState {
  const people = game.social.people.map((p) => (p.id === id ? { ...p, ...patch, id: p.id } : p))
  return { ...game, social: { ...game.social, people } }
}
