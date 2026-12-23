// 一次相遇：生成生人骨架（或取出熟人）、结算各档结果、相助与落井下石的战斗安排。
// 数值全在这里和 data.ts 定；文字由 texts.ts 先填离线文案，AI 写成后替换。给玩家看的文字里不出现好感数字。
import {
  DEFAULT_DAO_STEPS,
  artifactEvent,
  gainExternalExperience,
  rememberRecent,
  rollPassives,
  sceneEntry,
  type ActionResult,
  type GameEvent,
  type GameState,
} from '../../game'
import { describePendingItem, fallbackItemData, grantItem, rollLootTraits } from '../../game/loot'
import { nextRandom } from '../../random'
import { COMBAT, enemyRealmFor, planBattle, type BattleOutcome, type BattlePlan } from '../combat'
import type { SocialEvent } from '../events'
import { locationTerrainText } from '../map'
import {
  REALMS,
  basePower,
  getRealm,
  playerPower,
  powerComparisonText,
  realmGap,
  requiredCultivation,
  stageCount,
  winChanceByPower,
  type RealmState,
} from '../realm'
import { companionAllies } from './companions'
import { SOCIAL } from './data'
import { effectiveFavor } from './favor'
import { catchUpPerson, currentHome, leaveParty, meetAgain, rollBornYear, rollTalent } from './people'
import { offlineMeetingText } from './texts'
import type { AcquaintanceKind, MeetRating, Meeting, Person, StrangerKind } from './types'

/** [lo, hi] 的整数（含两端） */
function rollInt(rng: number, [lo, hi]: readonly [number, number]): [number, number] {
  const [v, next] = nextRandom(rng)
  return [lo + Math.min(hi - lo, Math.floor(v * (hi - lo + 1))), next]
}

/** 往上（+1）或往下（−1）的下一个非过渡大境界；没有返回 undefined */
function majorNeighbor(realmId: string, dir: 1 | -1) {
  const here = getRealm(realmId)!
  const list = dir > 0 ? REALMS : [...REALMS].reverse()
  return list.find((r) => (r.order - here.order) * dir > 0 && !r.flags.transitional)
}

/** 在某个大境界里随机一个小境界位置（修为 0） */
function rollStage(rng: number, realmId: string, daoSteps: number): [RealmState, number] {
  const state: RealmState = { realmId, stage: 0, cultivation: 0 }
  if (getRealm(realmId)!.flags.dynamicSteps) state.daoSteps = daoSteps
  const [stage, next] = rollInt(rng, [0, stageCount(state) - 1])
  return [{ ...state, stage }, next]
}

/** 生人骨架：境界、性别、天资、年龄、相遇地；姓名等文字留空给 texts.ts 填 */
function rollStranger(game: GameState): [Person, number] {
  let r = game.rng
  const year = game.time.year

  const [diff, r1] = nextRandom(r)
  r = r1
  const { same, lower } = SOCIAL.realmDiff
  const dir = diff < same ? 0 : diff < same + lower ? -1 : 1
  const realmId = (dir === 0 ? undefined : majorNeighbor(game.realm.realmId, dir)?.id) ?? game.realm.realmId
  let realm: RealmState
  ;[realm, r] = rollStage(r, realmId, game.realm.daoSteps ?? DEFAULT_DAO_STEPS)
  const [c, r2] = nextRandom(r)
  realm.cultivation = Math.floor(requiredCultivation(realm) * c * SOCIAL.cultivationMaxRatio)

  const [f, r3] = nextRandom(r2)
  const [talent, r4] = rollTalent(r3)
  const [bornYear, r5] = rollBornYear(r4, realmId, year)

  const person: Person = {
    id: '',
    name: '',
    title: '',
    personality: '',
    look: '',
    abilities: [],
    female: f < SOCIAL.femaleChance,
    talent,
    realm,
    bornYear,
    favor: 0,
    metYear: year,
    updatedYear: year,
    seen: { year, realm },
    home: currentHome(game),
    deeds: [],
  }
  return [person, r5]
}

/** 与他交手的人的境界位置，以及旁观到最后他赢没赢 */
function rollFight(rng: number, person: Person): [NonNullable<Meeting['fight']>, number] {
  const [v, r1] = nextRandom(rng)
  let r = r1
  const higher = v < SOCIAL.foeSameChance ? undefined : majorNeighbor(person.realm.realmId, 1)
  let foeRealm: RealmState
  if (higher) {
    ;[foeRealm, r] = rollStage(r, higher.id, DEFAULT_DAO_STEPS)
  } else {
    const [offset, r2] = rollInt(r, [-SOCIAL.foeStageSpread, SOCIAL.foeStageSpread])
    foeRealm = enemyRealmFor(person.realm, offset)
    r = r2
  }
  const chance = winChanceByPower(basePower(person.realm) / basePower(foeRealm), realmGap(person.realm, foeRealm))
  const [w, r3] = nextRandom(r)
  const watchWin = w < Math.min(COMBAT.maxWinChance, Math.max(COMBAT.minWinChance, chance))
  return [{ foeRealm, watchWin }, r3]
}

/** 开始一次相遇（事件卡上选了「前去一探」，偷袭直接开始）；文字先用离线文案 */
export function createMeeting(game: GameState, event: SocialEvent): { game: GameState; meeting: Meeting } {
  const playerRealmId = game.realm.realmId
  if (event.path[0] === 'acquaintance') {
    const found = game.social.people.find((p) => p.id === event.personId)
    if (!found) throw new Error('人脉里没有这个人')
    const [person, r1] = catchUpPerson(found, game.time.year, game.rng)
    const kind = (event.path[1] ?? 'reunion') as AcquaintanceKind
    const base: Omit<Meeting, 'text' | 'source'> = {
      kind,
      person,
      playerRealmId,
      favor: effectiveFavor(game, person),
      ...(event.sought ? { sought: true as const } : {}),
      reunion: { years: game.time.year - person.seen.year, realmBefore: person.seen.realm, realmNow: person.realm },
    }
    let r = r1
    if (kind === 'clash') {
      const [fight, r2] = rollFight(r, person)
      r = r2
      // 旁观且他输了时会不会当场身亡，开打前就定好
      let watchDeath = false
      if (!fight.watchWin) {
        const [v, r3] = nextRandom(r)
        r = r3
        watchDeath = v < SOCIAL.clashDeathChance
      }
      base.fight = { ...fight, watchDeath }
    }
    if (kind === 'gift') {
      // 品级是对方当前大境界，小境界参照对方
      const [traits, r2] = rollLootTraits(r, person.realm.realmId, person.realm)
      r = r2
      base.gift = { grade: person.realm.realmId, ...traits }
    }
    const { text, rng } = offlineMeetingText(base, r)
    const people = game.social.people.map((p) => (p.id === person.id ? person : p))
    return { game: { ...game, rng, social: { ...game.social, people } }, meeting: { ...base, text, source: 'offline' } }
  }

  const kind = (event.path[1] ?? 'pass') as StrangerKind
  let [person, r] = rollStranger(game)
  const base: Omit<Meeting, 'text' | 'source'> = { kind, person, playerRealmId, favor: 0 }
  if (kind === 'fight') [base.fight, r] = rollFight(r, person)
  const filled = offlineMeetingText(base, r)
  return { game: { ...game, rng: filled.rng }, meeting: { ...base, person: filled.person, text: filled.text, source: 'offline' } }
}

/** 这次相遇的场景、人名（和赠与的物品名）写进去重缓存 */
export function rememberMeeting(game: GameState, m: Meeting): GameState {
  return rememberRecent(game, {
    scenes: m.text.scene ? [sceneEntry(m.text.scene, m.text.mood)] : [],
    characters: [m.person.name],
    items: [m.text.gift?.name],
  })
}

/** 把生人记入人脉：分配 id，写好感、相识年份和第一条往来 */
function addPerson(game: GameState, m: Meeting, favor: number, deed: string): ActionResult {
  const year = game.time.year
  const person: Person = {
    ...m.person,
    id: `p-${game.social.nextId}`,
    favor,
    metYear: year,
    updatedYear: year,
    seen: { year, realm: m.person.realm },
    deeds: [{ year, text: deed }],
  }
  const text = favor < 0 ? `你与${person.name}结下了梁子` : `${person.name}记入人脉`
  return {
    game: { ...game, social: { nextId: game.social.nextId + 1, people: [...game.social.people, person] } },
    events: [{ kind: 'system', text }],
  }
}

/** 点头之交：记入人脉 */
export function settleNod(game: GameState, m: Meeting): ActionResult {
  const [favor, rng] = rollInt(game.rng, SOCIAL.favorNod)
  return addPerson({ ...game, rng }, m, favor, `在${m.person.home.placeText}与你点头相识`)
}

/** 人脉里的这个人（生人或已删掉的返回 undefined） */
const known = (game: GameState, m: Meeting): Person | undefined => game.social.people.find((p) => p.id === m.person.id)

const say = (text: string): GameEvent => ({ kind: 'system', text })

/** 他死在主角面前或手下：写身亡、标已知、结束同行 */
function markDead(game: GameState, id: string, reason: string): GameState {
  const people = game.social.people.map((p) =>
    p.id === id ? { ...leaveParty(p), death: { year: game.time.year, reason }, deathKnown: true } : p,
  )
  return { ...game, social: { ...game.social, people } }
}

/** 叙旧：好感增加，更新最后一次见到的样子，记一条往来 */
export function settleReunion(game: GameState, m: Meeting): ActionResult {
  const found = known(game, m)
  if (!found) return { game, events: [] }
  return {
    game: meetAgain(game, found.id, { favor: SOCIAL.favorReunion, deed: m.text.change || '与你叙了叙旧' }),
    events: [say(m.favor < 0 ? `你与${found.name}又打了个照面` : `你与${found.name}叙了一番旧`)],
  }
}

/** 论道：得当前小境界所需修为的一部分（外部修为），不改好感 */
export function settleDiscuss(game: GameState, m: Meeting): ActionResult {
  const found = known(game, m)
  if (!found) return { game, events: [] }
  const amount = Math.round(requiredCultivation(game.realm) * SOCIAL.discussExpRatio)
  const gained = gainExternalExperience(meetAgain(game, found.id, { deed: '与你坐而论道' }), amount, '论道')
  return { game: gained.game, events: [say(`与${found.name}论道一场，各有所得`), ...gained.events] }
}

/** 赠与：掷好的物品放进行囊（文字没给物品名时用占位名），不改好感 */
export function settleGift(game: GameState, m: Meeting): ActionResult {
  const found = known(game, m)
  if (!found || !m.gift) return { game, events: [] }
  const { game: g, item } = grantItem(game, m.gift, m.text.gift ?? fallbackItemData(m.gift))
  return {
    game: meetAgain(g, found.id, { deed: `赠你一件${item.name}` }),
    events: [say(`${found.name}赠你「${item.name}」（${describePendingItem(m.gift).grade}·${item.kind}）`)],
  }
}

/** 买卖与置换结束后调用：物品和钱已由交易模块结算，这里只更新见面记录和往来 */
export function settleTrade(game: GameState, m: Meeting, traded: boolean): ActionResult {
  const found = known(game, m)
  if (!found) return { game, events: [] }
  return { game: meetAgain(game, found.id, { deed: traded ? '与你做了一笔买卖' : '拿出货物与你看了看' }), events: [] }
}

/** 正与人交战时按好感分档：好友 / 一般 / 仇人 */
function clashTier(favor: number): 'friend' | 'normal' | 'foe' {
  if (favor >= SOCIAL.friendFavor) return 'friend'
  return favor <= SOCIAL.foeFavor ? 'foe' : 'normal'
}

/** 旁观：生人什么也不发生；熟人按好感分档改好感，他输了时可能当场身亡 */
export function settleWatch(game: GameState, m: Meeting): ActionResult {
  const found = known(game, m)
  if (!found) return { game, events: [] }
  const { watchWin, watchDeath } = fightOf(m)
  const g = meetAgain(game, found.id, { favor: SOCIAL.clashFavor.watch[clashTier(m.favor)], deed: '与人交手，你在一旁没有出手' })
  if (watchWin || !watchDeath) return { game: g, events: [] }
  return { game: markDead(g, found.id, '与人交手时战死'), events: [say(`你亲眼看着${found.name}倒在对手手下`)] }
}

/** 仇人挑衅 / 偷袭：对手就是他，战力不打折，不带战利品 */
export function planFeud(game: GameState, m: Meeting): { game: GameState; plan: BattlePlan } {
  const terrain = locationTerrainText(game)
  return planBattle(game, {
    ...(terrain ? { terrain } : {}),
    enemyRealm: m.person.realm,
    kind: m.person.title || '修士',
    noLoot: true,
  })
}

/** 挑衅 / 偷袭结算：打赢必须给 fate（斩杀直接标已故，放过加好感）；落败、脱身不改好感 */
export function settleFeud(game: GameState, m: Meeting, outcome: BattleOutcome, fate?: 'kill' | 'spare'): ActionResult {
  if (outcome === 'win' && !fate) throw new Error('打赢后要决定斩杀还是放过')
  const found = known(game, m)
  if (!found) return { game, events: [] }
  const way = m.kind === 'ambush' ? '暗中偷袭你' : '拦路向你挑衅'
  if (outcome !== 'win') {
    const deed = outcome === 'defeat' ? `${way}，将你击败` : `${way}，你脱身离去`
    return { game: meetAgain(game, found.id, { deed }), events: [] }
  }
  if (fate === 'kill') {
    const g = meetAgain(game, found.id, { deed: `${way}，被你斩杀` })
    return { game: markDead(g, found.id, '被你斩杀'), events: [say(`${found.name}死在你手下`)] }
  }
  return {
    game: meetAgain(game, found.id, { favor: SOCIAL.favorFeudSpare, deed: `${way}，落败后被你放过` }),
    events: [say(`你放过了${found.name}`)],
  }
}

/**
 * 结算抉择（「拱手别过」不调用本函数）：先掷一次交际类的实物和功法（socialFavor），触发就把评级提高一档（最高 4）。
 * 上策、中策结识；下策结识（对方高至少一个大境界时不结识）；败招不结识。返回的 rating 是提档后的。
 */
export function settleChoice(game: GameState, m: Meeting, rating: MeetRating): ActionResult & { rating: MeetRating; joined: boolean } {
  const rolled = rollPassives(game, 'social')
  const triggered = rolled.triggered.filter((x) => x.effect === 'socialFavor')
  const events: GameEvent[] = triggered.map((x) => ({ kind: 'system', text: artifactEvent(x) }))
  const final = (triggered.length > 0 ? Math.min(4, rating + 1) : rating) as MeetRating
  const outranked = getRealm(m.person.realm.realmId)!.order > getRealm(rolled.game.realm.realmId)!.order
  if (final === 1 || (final === 2 && outranked)) {
    events.push({ kind: 'system', text: `你与${m.person.name}话不投机，未能结识` })
    return { game: rolled.game, events, rating: final, joined: false }
  }
  let favor: number = SOCIAL.favorChoiceTop
  let g = rolled.game
  if (final < 4) {
    const [v, rng] = rollInt(g.rng, final === 3 ? SOCIAL.favorChoiceMid : SOCIAL.favorChoiceLow)
    favor = v
    g = { ...g, rng }
  }
  const added = addPerson(g, m, favor, `在${m.person.home.placeText}与你相识`)
  return { game: added.game, events: [...events, ...added.events], rating: final, joined: true }
}

function fightOf(m: Meeting): NonNullable<Meeting['fight']> {
  if (!m.fight) throw new Error('这次相遇没有交战')
  return m.fight
}

/** 相助时他能出的力 */
const allyPower = (p: Person): number => basePower(p.realm) * SOCIAL.allyPowerRatio

/** 两个按钮旁的实力对比，各一句话（同行者的力也算在内） */
export function fightPreview(game: GameState, m: Meeting): { help: string; betray: string } {
  const mine = companionAllies(game).reduce((sum, a) => sum + a.power, playerPower(game))
  const { foeRealm } = fightOf(m)
  return {
    help: `${powerComparisonText((mine + allyPower(m.person)) / basePower(foeRealm), false)}（与${m.person.name}联手）`,
    betray: `${powerComparisonText(mine / (basePower(m.person.realm) * SOCIAL.betrayPowerRatio), false)}（对方久战力疲）`,
  }
}

/** 相助：对手是另一方，他与你并肩（战利品照常） */
export function planHelp(game: GameState, m: Meeting): { game: GameState; plan: BattlePlan } {
  const terrain = locationTerrainText(game)
  return planBattle(game, {
    ...(terrain ? { terrain } : {}),
    enemyRealm: fightOf(m).foeRealm,
    kind: `正与${m.person.name}交手的修士`,
    ally: { name: m.person.name, realm: m.person.realm, power: allyPower(m.person) },
  })
}

/** 落井下石：对手就是他，战力打折，不带战利品 */
export function planBetray(game: GameState, m: Meeting): { game: GameState; plan: BattlePlan } {
  fightOf(m)
  const terrain = locationTerrainText(game)
  return planBattle(game, {
    ...(terrain ? { terrain } : {}),
    enemyRealm: m.person.realm,
    enemyPowerFactor: SOCIAL.betrayPowerRatio,
    kind: m.person.title || '修士',
    noLoot: true,
  })
}

/** 落井下石时作为已知对手传给战斗流程（前端 KnownOpponent 的形状） */
export function betrayOpponent(m: Meeting): { name: string; title: string; appearance: string; abilities: string[]; scene?: string; mood?: string } {
  const { name, title, look, abilities } = m.person
  return { name, title, appearance: look, abilities, scene: m.text.scene, mood: m.text.mood }
}

/** 相助结算：不论胜负，生人记入人脉，熟人按好感分档加好感 */
export function settleHelp(game: GameState, m: Meeting, outcome: BattleOutcome): ActionResult {
  const won = outcome === 'win'
  const deed = won ? '你出手相助，与之并肩退敌' : '你出手相助，两人各自脱身'
  if (!m.person.id) return addPerson(game, m, won ? SOCIAL.favorHelpWin : SOCIAL.favorHelpFail, deed)
  const found = known(game, m)
  if (!found) return { game, events: [] }
  return {
    game: meetAgain(game, found.id, { favor: SOCIAL.clashFavor.help[clashTier(m.favor)], deed }),
    events: [say(won ? `你与${found.name}并肩退敌` : `你与${found.name}各自脱身`)],
  }
}

/** 落井下石结算：打赢必须给 fate（斩杀：生人不记入、熟人标已故；放走记入）；没打赢记入 */
export function settleBetray(game: GameState, m: Meeting, outcome: BattleOutcome, fate?: 'kill' | 'spare'): ActionResult {
  if (outcome === 'win' && !fate) throw new Error('打赢后要决定斩杀还是放走')
  const deed = outcome === 'win' ? '你趁人之危将其击败，又放其离去' : '你趁人之危对其出手，未能得逞'
  const killed = outcome === 'win' && fate === 'kill'
  if (!m.person.id) {
    if (killed) return { game, events: [say(`${m.person.name}死在你手下`)] }
    return addPerson(game, m, outcome === 'win' ? SOCIAL.favorBetraySpare : SOCIAL.favorBetrayFail, deed)
  }
  const found = known(game, m)
  if (!found) return { game, events: [] }
  if (killed) {
    const g = meetAgain(game, found.id, { deed: '你趁人之危，将其斩杀' })
    return { game: markDead(g, found.id, '被你斩杀'), events: [say(`${found.name}死在你手下`)] }
  }
  return {
    game: meetAgain(game, found.id, { favor: SOCIAL.clashFavor.betray[clashTier(m.favor)], deed }),
    events: [say(`${found.name}记下了这笔账`)],
  }
}
