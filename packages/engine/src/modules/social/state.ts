// 人脉在存档里的结构（GameState.social）：新游戏给空的，旧存档补齐。
// game/index.ts 引用本文件，所以只依赖类型和境界数据，不依赖 game/ 和其他模块。
import { REALMS } from '../realm/data'
import type { RealmState } from '../realm'
import type { Person, PersonDeed, SocialState, Talent } from './types'

export const emptySocial = (): SocialState => ({ nextId: 1, people: [] })

type Raw = Record<string, unknown>

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isString = (v: unknown): v is string => typeof v === 'string'

function readRealm(v: unknown): RealmState | null {
  if (!isObject(v)) return null
  const def = REALMS.find((r) => r.id === v.realmId)
  const { stage, cultivation, daoSteps } = v
  if (!def || !isNumber(stage) || !Number.isInteger(stage) || stage < 0 || !isNumber(cultivation) || cultivation < 0) return null
  const out: RealmState = { realmId: def.id, stage, cultivation }
  if (def.flags.dynamicSteps) {
    if (!isNumber(daoSteps) || !Number.isInteger(daoSteps) || daoSteps <= 0 || stage >= daoSteps) return null
    out.daoSteps = daoSteps
  } else if (stage >= Math.max(1, def.stages.length)) return null
  return out
}

function readDeeds(v: unknown): PersonDeed[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((d) => (isObject(d) && isNumber(d.year) && isString(d.text) ? [{ year: d.year, text: d.text }] : []))
}

/** 读一个人物；缺关键字段或值不对返回 null（整条丢弃） */
function readPerson(v: unknown): Person | null {
  if (!isObject(v)) return null
  const { id, name, title, personality, look, abilities, female, talent, bornYear, favor, metYear, updatedYear, seen, home, death } = v
  if (!isString(id) || !id || !isString(name) || !name) return null
  if (!isString(title) || !isString(personality) || !isString(look) || !Array.isArray(abilities) || typeof female !== 'boolean') return null
  if (talent !== 0 && talent !== 1 && talent !== 2 && talent !== 3) return null
  if (!isNumber(bornYear) || !isNumber(favor) || !isNumber(metYear) || !isNumber(updatedYear)) return null
  const realm = readRealm(v.realm)
  const seenRealm = isObject(seen) ? readRealm(seen.realm) : null
  if (!realm || !seenRealm || !isObject(seen) || !isNumber(seen.year)) return null
  if (!isObject(home) || !Array.isArray(home.regionIds) || !isString(home.placeText)) return null
  const p: Person = {
    id,
    name,
    title,
    personality,
    look,
    abilities: abilities.filter(isString),
    female,
    talent: talent as Talent,
    realm,
    bornYear,
    favor,
    metYear,
    updatedYear,
    seen: { year: seen.year, realm: seenRealm },
    home: { regionIds: home.regionIds.filter(isString), placeText: home.placeText },
    deeds: readDeeds(v.deeds),
  }
  if (isObject(death) && isNumber(death.year) && isString(death.reason)) p.death = { year: death.year, reason: death.reason }
  if (v.deathKnown === true && p.death) p.deathKnown = true
  // 已故但还没告知的同行者保留标记，下次 finishJourney 告知
  if (isNumber(v.companionSince) && !p.deathKnown) p.companionSince = v.companionSince
  return p
}

/** 旧存档没有人脉或格式不对时补空；坏的单条丢弃（id 重复的只留第一条） */
export function upgradeSocial(raw: unknown): SocialState {
  if (!isObject(raw) || !Array.isArray(raw.people)) return emptySocial()
  const seenIds = new Set<string>()
  const people: Person[] = []
  let maxId = 0
  for (const item of raw.people) {
    const p = readPerson(item)
    if (!p || seenIds.has(p.id)) continue
    seenIds.add(p.id)
    people.push(p)
    const n = Number(/^p-(\d+)$/.exec(p.id)?.[1] ?? 0)
    maxId = Math.max(maxId, n)
  }
  const nextId = isNumber(raw.nextId) && Number.isInteger(raw.nextId) ? raw.nextId : 1
  return { nextId: Math.max(nextId, maxId + 1, 1), people }
}
