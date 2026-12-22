import { describe, expect, it } from 'vitest'
import { newGame, type GameState, type Item } from '../../game'
import { extractVars, parsePrompt } from '../../prompts'
import { enemyRealmFor } from '../combat'
import { socialPromptFingerprint } from '../social/sync'
import type { Person } from '../social/types'
import {
  ACQUAINTANCE_TRADE,
  STRENGTH_OFFSET,
  applyFriendText,
  buyGood,
  buyPrice,
  buysFromPlayer,
  canRob,
  checkBuy,
  checkSell,
  checkSwap,
  createEncounter,
  createFriendEncounter,
  friendPromptVars,
  friendTextSchema,
  friendTextSchemaFor,
  haggleBlockReason,
  merchantFoe,
  offlineHaggleChoice,
  resolveHaggle,
  sellItem,
  sellPrice,
  swapGood,
  type AcquaintancePayMode,
  type TradeEncounter,
} from '.'
import friendMd from './prompts/friend.md?raw'

const DIGIT = /[0-9０-９%％]/

function person(extra: Partial<Person> = {}, realmId = 'riyue'): Person {
  const realm = { realmId, stage: 0, cultivation: 0 }
  return {
    id: 'p-1',
    name: '周大山',
    title: '趟子手',
    personality: '话不多',
    look: '粗布短打',
    abilities: ['长拳'],
    female: false,
    talent: 1,
    realm,
    bornYear: -30,
    favor: 50,
    metYear: 0,
    updatedYear: 0,
    seen: { year: 0, realm },
    home: { regionIds: [], placeText: '青石镇' },
    deeds: [],
    ...extra,
  }
}

const item = (id: string, grade = 'riyue', roll: [number, number] = [0.5, 0.5], name = id): Item => ({
  id,
  name,
  kind: '丹药',
  description: '药香浓郁',
  category: 'consumable',
  effect: 'exp',
  grade,
  obtainedYear: 1,
  priceRoll: roll,
})

function at(seed: string, p: Person, inventory: Item[] = []): GameState {
  const g = newGame(seed)
  return { ...g, realm: { realmId: 'riyue', stage: 0, cultivation: 0 }, inventory, wallet: [9_999, 9_999, 9_999, 9_999, 0, 0], social: { nextId: 2, people: [p] } }
}

/** 找一个掷出指定结算方式的种子 */
function deal(payMode: AcquaintancePayMode, p = person(), inventory: Item[] = [], haggle: boolean | null = null): { game: GameState; encounter: TradeEncounter } {
  for (let i = 0; i < 500; i++) {
    const r = createFriendEncounter(at(`deal-${i}`, p, inventory), p, { haggle })
    if (r.encounter.friend!.payMode === payMode) return r
  }
  throw new Error('找不到满足条件的种子')
}

/** 把货位的估值随机数固定，好构造成交 / 拒绝 */
function withGood(enc: TradeEncounter, over: Partial<TradeEncounter['goods'][number]['item']>): TradeEncounter {
  return { ...enc, goods: enc.goods.map((g, i) => (i === 0 ? { ...g, item: { ...g.item, ...over } } : g)) }
}

describe('熟人买卖：遭遇', () => {
  it('货 2–3 件、品级取对方当前境界，称呼外貌性别取本人', () => {
    const p = person({ female: true, name: '柳三娘', look: '青衣' }, 'huatian')
    const counts = new Set<number>()
    for (let i = 0; i < 100; i++) {
      const { encounter: enc, game } = createFriendEncounter(at(`e-${i}`, p), p)
      counts.add(enc.goods.length)
      expect(enc.goods.every((g) => g.item.grade === 'huatian')).toBe(true)
      expect(enc.who).toBe('friend')
      expect(enc.realmId).toBe('huatian')
      expect(enc.female).toBe(true)
      expect(enc.text.nick).toBe('柳三娘')
      expect(enc.text.look).toBe('青衣')
      expect(enc.source).toBe('offline')
      expect(enc.friend).toMatchObject({ personId: 'p-1', favor: 50, swapTries: {} })
      expect(enc.text.open).not.toMatch(/[{}]|[0-9]/)
      expect(game.rng).not.toBe(at(`e-${i}`, p).rng)
    }
    expect([...counts].sort()).toEqual([2, 3])
  })

  it('两种结算方式都会出现，钱或物是大头，对方境界越高只能物越多', () => {
    const share = (realmId: string) => {
      const p = person({}, realmId)
      let n = 0
      for (let i = 0; i < 2000; i++) if (createFriendEncounter(at(`d-${i}`, p), p).encounter.friend!.payMode === 'itemOnly') n++
      return n / 2000
    }
    const same = share('riyue')
    const higher = share('cangqiong')
    expect(same).toBeGreaterThan(0.1)
    expect(same).toBeLessThan(0.3)
    expect(higher).toBeGreaterThan(same)
    expect(higher).toBeLessThan(0.5)
  })

  it('能否讨价约三成，可强制；货名不重复', () => {
    const p = person()
    let n = 0
    for (let i = 0; i < 1000; i++) {
      const { encounter } = createFriendEncounter(at(`h-${i}`, p), p)
      if (encounter.haggle) n++
      expect(new Set(encounter.goods.map((g) => g.data.name)).size).toBe(encounter.goods.length)
    }
    expect(n / 1000).toBeGreaterThan(0.26)
    expect(n / 1000).toBeLessThan(0.4)
    expect(createFriendEncounter(at('x', p), p, { haggle: true }).encounter.haggle).toBe(true)
    expect(createFriendEncounter(at('x', p), p, { haggle: false }).encounter.haggle).toBe(false)
  })

  it('不能抢夺', () => {
    expect(canRob(deal('moneyOrItem').encounter)).toBe(false)
    expect(canRob(deal('itemOnly').encounter)).toBe(false)
  })
})

describe('熟人买卖：两种结算方式', () => {
  it('钱或物：能买、能卖', () => {
    const { game, encounter } = deal('moneyOrItem', person(), [item('a')])
    const good = encounter.goods[0]!
    expect(buysFromPlayer(encounter)).toBe(true)
    expect(checkBuy(game, encounter, good.id)).toMatchObject({ ok: true })
    expect(checkSell(game, encounter, 'a')).toMatchObject({ ok: true })
    expect(buyGood(game, encounter, good.id).game.inventory).toHaveLength(2)
    expect(sellItem(game, encounter, 'a').game.inventory).toHaveLength(0)
  })

  it('只能物：不能付钱买，也不收东西，可以置换', () => {
    const { game, encounter } = deal('itemOnly', person(), [item('a')], true)
    const good = encounter.goods[0]!
    expect(buysFromPlayer(encounter)).toBe(false)
    expect(checkBuy(game, encounter, good.id)).toEqual({ ok: false, reason: '对方只愿以物换物' })
    expect(checkSell(game, encounter, 'a')).toEqual({ ok: false, reason: '对方只愿以物换物' })
    expect(() => buyGood(game, encounter, good.id)).toThrow()
    expect(haggleBlockReason(encounter, 'sell', 'a')).toBe('对方只愿以物换物')
    expect(haggleBlockReason(encounter, 'buy', good.id)).toBeNull()
    expect(checkSwap(game, encounter, good.id, ['a'])).toEqual({ ok: true })
  })

  it('好感越高买得越便宜、卖得越贵', () => {
    const { encounter } = deal('moneyOrItem', person({ favor: 20 }))
    const warm: TradeEncounter = { ...encounter, friend: { ...encounter.friend!, favor: 100 } }
    const good = encounter.goods[0]!
    const a = item('a')
    expect(buyPrice(warm, good)).toBeLessThan(buyPrice(encounter, good))
    expect(sellPrice(warm, a)).toBeGreaterThan(sellPrice(encounter, a))
    expect(buyPrice({ ...encounter, buyMods: { [good.id]: 0.8 } }, good)).toBeLessThan(buyPrice(encounter, good))
  })
})

describe('熟人买卖：置换', () => {
  const rich = [...'甲乙丙丁'].map((n, i) => item(`r${i + 1}`, 'daozhu', [0.9, 0.9], `${n}丹`))
  const poor = [item('p1', 'lianti', [0, 0])]

  it('成交：拿出的东西移走、货进行囊、货单少一件，文字不含数字', () => {
    const { game, encounter } = deal('itemOnly', person(), [...rich, item('keep')])
    const good = encounter.goods[0]!
    const r = swapGood(game, encounter, good.id, ['r1', 'r2'])
    expect(r.verdict).toMatchObject({ accepted: true, mood: 'eager' })
    expect(r.game.inventory.map((i) => i.id).slice(0, 3)).toEqual(['r3', 'r4', 'keep'])
    expect(r.game.inventory).toHaveLength(4)
    expect(r.game.inventory[3]!.name).toBe(good.data.name)
    expect(r.encounter.goods.map((g) => g.id)).not.toContain(good.id)
    expect(r.encounter.friend!.swapTries[good.id]).toBe(1)
    expect(r.game.wallet).toEqual(game.wallet)
    for (const e of r.events) expect(e.text).not.toMatch(DIGIT)
  })

  it('拒绝：物品不动，最多提议三次', () => {
    let { game, encounter } = deal('moneyOrItem', person(), poor)
    encounter = withGood(encounter, { grade: 'daozhu' })
    const id = encounter.goods[0]!.id
    const max = ACQUAINTANCE_TRADE.swap.maxTries
    for (let i = 1; i <= max; i++) {
      const r = swapGood(game, encounter, id, ['p1'])
      expect(r.verdict).toMatchObject({ accepted: false, mood: 'refuse' })
      expect(r.game.inventory).toEqual(game.inventory)
      expect(r.encounter.goods).toHaveLength(encounter.goods.length)
      expect(r.encounter.friend!.swapTries[id]).toBe(i)
      for (const e of r.events) expect(e.text).not.toMatch(DIGIT)
      expect(r.events[0]!.text.includes('不愿再谈')).toBe(i === max)
      ;({ game, encounter } = r)
    }
    expect(checkSwap(game, encounter, id, ['p1'])).toEqual({ ok: false, reason: '这件对方不愿再谈了' })
    expect(() => swapGood(game, encounter, id, ['p1'])).toThrow()
  })

  it('犹豫：模糊区里会出现「犹豫」的神态，成与不成都有', () => {
    const offered = item('a')
    const base = deal('moneyOrItem', person({ favor: 20 }), [offered])
    const same = withGood(base.encounter, { grade: offered.grade, category: 'consumable', effect: 'exp', priceRoll: offered.priceRoll! })
    const seen = new Set<boolean>()
    for (let rng = 1; rng < 20_000 && seen.size < 2; rng++) {
      const r = swapGood({ ...base.game, rng }, same, same.goods[0]!.id, ['a'])
      if (r.verdict.mood !== 'hesitant') continue
      seen.add(r.verdict.accepted)
      expect(r.game.inventory.some((i) => i.id === 'a')).toBe(!r.verdict.accepted)
      expect(r.events[0]!.text).not.toMatch(DIGIT)
    }
    expect(seen.size).toBe(2)
  })

  it('件数、重复、不在行囊、对方不收、货不在：都不能提议', () => {
    const { game, encounter } = deal('moneyOrItem', person(), rich)
    const id = encounter.goods[0]!.id
    expect(checkSwap(game, encounter, id, [])).toMatchObject({ ok: false })
    expect(checkSwap(game, encounter, id, ['r1', 'r2', 'r3', 'r4'])).toMatchObject({ ok: false })
    expect(checkSwap(game, encounter, id, ['r1', 'r2', 'r3'])).toEqual({ ok: true })
    expect(checkSwap(game, encounter, id, ['r1', 'r1'])).toMatchObject({ ok: false })
    expect(checkSwap(game, encounter, id, ['nope'])).toMatchObject({ ok: false })
    expect(checkSwap(game, { ...encounter, refusedSell: ['r1'] }, id, ['r1'])).toMatchObject({ ok: false })
    expect(checkSwap(game, { ...encounter, refusedBuy: [id] }, id, ['r1'])).toMatchObject({ ok: false })
    expect(checkSwap(game, createEncounter(game).encounter, 'good-1', ['r1'])).toMatchObject({ ok: false })
  })

  it('讨价修正对置换要价生效', () => {
    const { game, encounter } = deal('itemOnly', person(), rich)
    const id = encounter.goods[0]!.id
    const plain = swapGood(game, encounter, id, ['r1']).verdict
    const cheaper = swapGood(game, { ...encounter, buyMods: { [id]: 0.8 } }, id, ['r1']).verdict
    expect(cheaper.offer).toBe(plain.offer)
    expect(Number(cheaper.ask) / Number(plain.ask)).toBeCloseTo(0.8, 2)
  })
})

describe('熟人买卖：讨价', () => {
  it('败招扣好感（人脉和这场一起扣），好招不扣', () => {
    for (let i = 0; i < 20; i++) {
      const { game, encounter } = deal('moneyOrItem', person(), [], true)
      const id = encounter.goods[0]!.id
      const bad = resolveHaggle({ ...game, rng: i + 1 }, encounter, 'buy', id, 1)
      expect(bad.encounter.friend!.favor).toBe(47)
      expect(bad.game.social.people[0]!.favor).toBe(47)
      expect(bad.summary).not.toContain('好感')
      expect(['worse', 'refused']).toContain(bad.effect)
      const good = resolveHaggle(game, encounter, 'buy', id, 4)
      expect(good.encounter.friend!.favor).toBe(50)
      expect(good.game.social).toBe(game.social)
    }
  })

  it('只能物时说「要价」', () => {
    const { game, encounter } = deal('itemOnly', person(), [], true)
    expect(resolveHaggle(game, encounter, 'buy', encounter.goods[0]!.id, 4).summary).toBe('要价−20%')
  })

  it('离线讨价脚本：有好有坏，不含数字和占位符', () => {
    const { encounter } = deal('itemOnly')
    for (const side of ['buy', 'sell'] as const) {
      const c = offlineHaggleChoice(encounter, side, '回气丹')
      expect(c.options.some((o) => o.rating >= 3)).toBe(true)
      expect(c.options.some((o) => o.rating <= 2)).toBe(true)
      for (const t of [c.prompt, c.clue, ...c.options.map((o) => o.text), ...Object.values(c.reactions)]) expect(t).not.toMatch(/[{}0-9]/)
    }
  })
})

describe('被抢的行商', () => {
  it('记下称呼、身份、性别和按战斗偏移算的境界', () => {
    const game = at('foe', person())
    for (let i = 0; i < 40; i++) {
      const { encounter } = createEncounter({ ...game, rng: i + 1 })
      const foe = merchantFoe(game, encounter)
      expect(foe.name).toBe(encounter.text.nick)
      expect(foe.title).toBe('行商')
      expect(foe.personality).toBeTruthy()
      expect(foe.look).toBeTruthy()
      expect(foe.abilities.length).toBeGreaterThanOrEqual(1)
      expect(foe.abilities.length).toBeLessThanOrEqual(3)
      expect(foe.female).toBe(encounter.female)
      expect(foe.realm).toEqual(enemyRealmFor(game.realm, STRENGTH_OFFSET[encounter.strength]))
      expect(JSON.stringify([foe.name, foe.personality, foe.look, foe.abilities])).not.toMatch(DIGIT)
    }
  })
})

describe('熟人买卖：AI 文字与提示词', () => {
  const output = (enc: TradeEncounter) => ({
    scene: '渡口栈桥下',
    mood: '夕照',
    open: '「难得碰上，看看吧。」',
    goods: enc.goods.map((g) => ({ name: g.data.name, kind: g.data.kind, description: g.data.description })),
  })

  it('离线文字能过校验，AI 文字只换场景、开场白和货物，姓名外貌和数值不变', () => {
    const { encounter } = deal('moneyOrItem')
    expect(friendTextSchema.safeParse({ ...output(encounter), open: encounter.text.open }).success).toBe(true)
    const after = applyFriendText(encounter, { ...output(encounter), goods: encounter.goods.map((_, i) => ({ name: `新货${'甲乙丙'[i]}`, kind: '玉佩', description: '温润' })) })
    expect(after.source).toBe('ai')
    expect(after.text.nick).toBe('周大山')
    expect(after.text.look).toBe('粗布短打')
    expect(after.text.scene).toBe('渡口栈桥下')
    expect(after.goods[0]!.data.name).toBe('新货甲')
    expect(after.goods.map((g) => g.item)).toEqual(encounter.goods.map((g) => g.item))
  })

  it('数字、件数不对、重名、代词不符都不过', () => {
    const { encounter } = deal('moneyOrItem')
    const schema = friendTextSchemaFor(encounter)
    const ok = output(encounter)
    expect(schema.safeParse(ok).success).toBe(true)
    expect(schema.safeParse({ ...ok, open: '只要三百两' }).success).toBe(true)
    expect(schema.safeParse({ ...ok, open: '只要300两' }).success).toBe(false)
    expect(schema.safeParse({ ...ok, goods: ok.goods.slice(1) }).success).toBe(false)
    expect(schema.safeParse({ ...ok, goods: ok.goods.map((g) => ({ ...g, name: '同名' })) }).success).toBe(false)
    expect(schema.safeParse({ ...ok, open: '她笑了笑' }).success).toBe(false)
    expect(friendTextSchemaFor(encounter, { items: [ok.goods[0]!.name] }).safeParse(ok).success).toBe(false)
  })

  it('变量与占位符一一对应且都有值，写明结算方式', () => {
    for (const mode of ['moneyOrItem', 'itemOnly'] as const) {
      const { game, encounter } = deal(mode)
      const vars = friendPromptVars(game, encounter, '对你颇有好感，言语热络')
      expect(Object.keys(vars).sort()).toEqual(extractVars(parsePrompt(friendMd).body).sort())
      for (const [k, v] of Object.entries(vars)) expect(v, k).toBeTruthy()
      expect(vars.payMode).toContain(mode === 'itemOnly' ? '只能以物换物' : '钱或物皆可')
      expect(vars.name).toBe('周大山')
    }
  })

  it('frontmatter 标明起草来源，境界、地图数据和提示词保持同步', () => {
    const { meta } = parsePrompt(friendMd)
    expect(meta).toMatchObject({ output: 'friendTextSchema', model: 'fast' })
    expect(meta.description).toContain('Claude 起草，待作者修改')
    const now = socialPromptFingerprint()
    expect(meta.synced, `境界或地图层级数据改过了：请重读并按需改写 modules/trade/prompts/friend.md，再把 synced 改成 "${now}"`).toBe(now)
  })
})
