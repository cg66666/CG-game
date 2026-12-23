import { describe, expect, it } from 'vitest'
import { newGame, upgradeSavedGame, type GameState, type Item } from '../../game'
import { extractVars, parsePrompt } from '../../prompts'
import { createMapSkeleton, geoMapOf } from '../map'
import { REALMS, getRealm } from '../realm'
import {
  HAGGLE_SCRIPTS,
  MARKET,
  TRADE_BANDS,
  applyMarketText,
  buyGood,
  buyPrice,
  buysFromPlayer,
  canRob,
  checkSell,
  enterMarket,
  haggleNotice,
  hagglePromptVars,
  isMarketHere,
  itemValue,
  marketCellIds,
  marketNeedsText,
  marketPromptVars,
  marketTextSchema,
  marketTextSchemaFor,
  offlineHaggleChoice,
  rememberEncounter,
  saveMarketEncounter,
  sellPrice,
  sig3Big,
  valueFromRoll,
  type TradeEncounter,
} from '.'
import marketMd from './prompts/market.md?raw'

const BAD_TEXT = /[0-9０-９%％{}]/

/** 有地图、钱够用的一局；realmId 默认炼体 */
function start(seed: string, realmId = 'lianti', inventory: Item[] = []): GameState {
  const g = newGame(seed)
  return createMapSkeleton({
    ...g,
    realm: { realmId, stage: 0, cultivation: 0 },
    inventory,
    wallet: [999_999_999, 999_999, 999_999, 999_999, 999_999, 999_999],
  })
}

const moveTo = (game: GameState, cellId: string): GameState => ({ ...game, map: { ...game.map!, locationCellId: cellId } })

/** 把主角挪到第 n 处市集 */
const atMarket = (game: GameState, n = 0): GameState => moveTo(game, [...marketCellIds(game)][n]!)

const notMarket = (game: GameState): GameState => {
  const ids = marketCellIds(game)
  return moveTo(game, geoMapOf(game)!.leaves.find((c) => !ids.has(c.id))!.id)
}

const item = (id: string, grade = 'lianti'): Item => ({
  id,
  name: id,
  kind: '丹药',
  description: '药香浓郁',
  category: 'consumable',
  effect: 'exp',
  grade,
  obtainedYear: 1,
  priceRoll: [0.5, 0.5],
})

describe('市集：位置', () => {
  it('每个最低一级区域 1–2 处，都是地图上的地点，同种子稳定', () => {
    const sizes = new Set<number>()
    for (let i = 0; i < 10; i++) {
      const game = start(`pos-${i}`)
      const geo = geoMapOf(game)!
      const ids = marketCellIds(game)
      for (const region of geo.leafRegions) {
        const n = region.cells.filter((c) => ids.has(c.id)).length
        sizes.add(n)
        expect(n).toBeGreaterThanOrEqual(1)
        expect(n).toBeLessThanOrEqual(2)
      }
      const leaves = new Set(geo.leaves.map((c) => c.id))
      for (const id of ids) expect(leaves.has(id)).toBe(true)
      expect([...marketCellIds(start(`pos-${i}`))]).toEqual([...ids])
    }
    expect([...sizes].sort()).toEqual([1, 2])
  })

  it('没有地图是空集；isMarketHere 按主角所在地点', () => {
    const bare = newGame('x')
    expect(marketCellIds({ seed: bare.seed }).size).toBe(0)
    expect(isMarketHere(bare)).toBe(false)
    const game = start('here')
    expect(isMarketHere(atMarket(game))).toBe(true)
    expect(isMarketHere(notMarket(game))).toBe(false)
  })

  it('不动 game.rng', () => {
    const game = atMarket(start('rng'))
    expect(enterMarket(game).game.rng).toBe(game.rng)
  })
})

describe('市集：进场', () => {
  it('不在市集抛错，开发模式可就地开', () => {
    const game = notMarket(start('no'))
    expect(() => enterMarket(game)).toThrow()
    expect(enterMarket(game, { anywhere: true }).visit.cellId).toBe(game.map!.locationCellId)
    expect(() => enterMarket(newGame('x'), { anywhere: true })).toThrow()
  })

  it('同年反复进是同一场；过一年或换境界换新的', () => {
    const first = enterMarket(atMarket(start('same', 'riyue')))
    const again = enterMarket(first.game)
    expect(again.visit).toBe(first.visit)
    expect(again.game).toBe(first.game)
    // 丢掉存下的这场，按种子重新生成也一样
    const { market: _, ...without } = first.game
    expect(enterMarket(without as GameState).visit).toEqual(first.visit)

    const next = enterMarket({ ...first.game, time: { ...first.game.time, year: first.game.time.year + 1 } })
    expect(next.visit.year).toBe(first.visit.year + 1)
    expect(next.visit.encounter.goods.map((g) => g.item)).not.toEqual(first.visit.encounter.goods.map((g) => g.item))

    const broke = enterMarket({ ...first.game, realm: { realmId: 'huatian', stage: 0, cultivation: 0 } })
    expect(broke.visit.realmId).toBe('huatian')
    expect(broke.visit).not.toBe(first.visit)
  })

  it('件数 3–6、品级同境界为主、离线文字完整无占位符', () => {
    const counts = new Set<number>()
    let higher = 0
    let total = 0
    let haggle = 0
    let auction = 0
    const base = atMarket(start('many', 'riyue'))
    const next = getRealm('riyue')!.order
    const N = 1500
    for (let year = 1; year <= N; year++) {
      const { visit } = enterMarket({ ...base, time: { ...base.time, year } })
      const enc = visit.encounter
      counts.add(enc.goods.length)
      expect(visit.stock).toBe(enc.goods.length)
      for (const g of enc.goods) {
        total++
        if (getRealm(g.item.grade)!.order === next + 1) higher++
        else expect(g.item.grade).toBe('riyue')
      }
      expect(new Set(enc.goods.map((g) => g.data.name)).size).toBe(enc.goods.length)
      if (enc.haggle) haggle++
      if (visit.auction === 'open') auction++
      expect(enc).toMatchObject({ who: 'market', wealthTier: 'common', strength: 'even', guess: 'even', priceFactor: 1, source: 'offline' })
      expect(HAGGLE_SCRIPTS[enc.personality]).toBeDefined()
      expect(HAGGLE_SCRIPTS[enc.personality]!.name).not.toBe('急着赶路')
      const s = enc.shop!
      expect(s.place.length).toBeLessThanOrEqual(MARKET.placeMaxLength)
      for (const t of [s.place, s.name, s.kind, s.desc, enc.text.nick, enc.text.open]) {
        expect(t).toBeTruthy()
        expect(t).not.toMatch(BAD_TEXT)
      }
    }
    expect([...counts].sort()).toEqual([3, 4, 5, 6])
    expect(higher / total).toBeGreaterThan(0.17)
    expect(higher / total).toBeLessThan(0.23)
    expect(haggle / N).toBeGreaterThan(0.29)
    expect(haggle / N).toBeLessThan(0.37)
    expect(auction / N).toBeGreaterThan(0.07)
    expect(auction / N).toBeLessThan(0.13)
  })

  it('auction / haggle 开关对新场和已有的场都生效', () => {
    const game = atMarket(start('switch'))
    const first = enterMarket(game, { haggle: false })
    expect(first.visit.encounter.haggle).toBe(false)
    const forced = enterMarket(first.game, { haggle: true, auction: true })
    expect(forced.visit.encounter.haggle).toBe(true)
    expect(forced.visit.auction).toBe('open')
    expect(forced.game.market).toBe(forced.visit)
    const done: GameState = { ...forced.game, market: { ...forced.visit, auction: 'done' } }
    expect(enterMarket(done).visit.auction).toBe('done')
    expect(enterMarket(done, { auction: true }).visit.auction).toBe('open')
    expect(enterMarket(done, { haggle: null }).visit.encounter.haggle).toBe(true)
  })

  it('今年在这里拍过了，突破大境界换了一场新货也不再开拍；过一年重新掷', () => {
    let reopened = 0
    for (let i = 0; i < 60; i++) {
      const a = enterMarket(atMarket(start(`held-${i}`)), { auction: true })
      const done: GameState = { ...a.game, market: { ...a.visit, auction: 'done' } }
      const up = enterMarket({ ...done, realm: { ...done.realm, realmId: getRealm('riyue')!.id } })
      expect(up.visit.realmId).toBe('riyue')
      expect(up.visit.auction).toBe('done')
      if (enterMarket({ ...done, time: { ...done.time, year: done.time.year + 1 } }).visit.auction === 'open') reopened++
    }
    expect(reopened).toBeGreaterThan(0)
  })
})

describe('市集：买卖', () => {
  it('买走一件写回后再进，货单少一件，不再要 AI 文字', () => {
    const { game, visit } = enterMarket(atMarket(start('buy')))
    expect(marketNeedsText(visit)).toBe(true)
    const good = visit.encounter.goods[0]!
    const r = buyGood(game, visit.encounter, good.id)
    const saved = saveMarketEncounter(r.game, r.encounter)
    const again = enterMarket(saved)
    expect(again.visit.encounter.goods).toHaveLength(visit.encounter.goods.length - 1)
    expect(again.visit.encounter.goods.map((g) => g.id)).not.toContain(good.id)
    expect(marketNeedsText(again.visit)).toBe(false)
  })

  it('买的是最后一件也算买过；讨过价、AI 写过也不再要', () => {
    const { game, visit } = enterMarket(atMarket(start('buy-last')))
    const enc = visit.encounter
    const r = buyGood(game, enc, enc.goods.at(-1)!.id)
    expect(marketNeedsText(saveMarketEncounter(r.game, r.encounter).market!)).toBe(false)
    expect(marketNeedsText({ ...visit, encounter: { ...enc, buyTried: ['good-1'] } })).toBe(false)
    expect(marketNeedsText({ ...visit, encounter: { ...enc, sellTried: ['a'] } })).toBe(false)
    expect(marketNeedsText({ ...visit, encounter: { ...enc, source: 'ai' } })).toBe(false)
  })

  it('没有 market 时写回原样返回', () => {
    const { visit } = enterMarket(atMarket(start('nothing')))
    const game = newGame('nothing')
    expect(saveMarketEncounter(game, visit.encounter)).toBe(game)
  })

  it('能买能卖不能抢，买价为估值、卖价五成', () => {
    const { game, visit } = enterMarket(atMarket(start('price', 'lianti', [item('a')])))
    const enc = visit.encounter
    expect(canRob(enc)).toBe(false)
    expect(buysFromPlayer(enc)).toBe(true)
    expect(checkSell(game, enc, 'a')).toMatchObject({ ok: true })
    for (const g of enc.goods) expect(buyPrice(enc, g)).toBe(sig3Big(valueFromRoll(g.item, g.item.priceRoll)))
    const it0 = game.inventory[0]!
    expect(sellPrice(enc, it0)).toBe(sig3Big((itemValue(it0) * 50n) / 100n))
  })

  it('记进去重缓存：掌柜称呼和货名', () => {
    const { game, visit } = enterMarket(atMarket(start('recent')))
    const after = rememberEncounter(game, visit.encounter)
    expect(after.recent.characters).toContain(visit.encounter.text.nick)
    expect(after.recent.items.length).toBeGreaterThan(0)
  })
})

describe('市集：读档', () => {
  const load = (game: GameState, market: unknown) =>
    upgradeSavedGame(JSON.parse(JSON.stringify({ ...game, market })) as Parameters<typeof upgradeSavedGame>[0])

  it('好的留下（JSON 往返后仍有效、再进还是这场），坏的丢掉', () => {
    const { game, visit } = enterMarket(atMarket(start('save')), { haggle: true })
    const back = load(game, visit)
    expect(back.market).toEqual(visit)
    expect(enterMarket(back).visit).toEqual(visit)
    const bad: unknown[] = [
      null,
      [],
      { ...visit, cellId: 1 },
      { ...visit, year: '1' },
      { ...visit, auction: 'maybe' },
      { ...visit, stock: 'x' },
      { ...visit, encounter: { ...visit.encounter, who: 'normal' } },
      { ...visit, encounter: { ...visit.encounter, goods: null } },
      { ...visit, encounter: { ...visit.encounter, shop: undefined } },
      { ...visit, encounter: { ...visit.encounter, buyTried: undefined } },
    ]
    for (const v of bad) expect('market' in load(game, v), JSON.stringify(v)?.slice(0, 60)).toBe(false)
  })
})

const output = (enc: TradeEncounter) => ({
  scene: '桥头第三间',
  mood: '灯影',
  place: '柳湾集市',
  shop: { name: '济世堂', kind: '药铺', desc: '门口晒着成排的药草。' },
  nick: '拨算盘的掌柜',
  look: '袖口沾着药末',
  open: '「里面请，随便看。」',
  goods: enc.goods.map((_, i) => ({ name: `新货${'甲乙丙丁戊己'[i]}`, kind: '丹药', description: '药香扑鼻' })),
})

describe('市集：AI 文字', () => {
  const sample = () => enterMarket(atMarket(start('ai'))).visit.encounter

  it('好样例过校验，坏样例不过', () => {
    const enc = sample()
    const schema = marketTextSchemaFor(enc)
    const ok = output(enc)
    expect(marketTextSchema.safeParse(ok).success).toBe(true)
    expect(schema.safeParse(ok).success).toBe(true)
    const wrong = enc.female ? '他笑着招手' : '她笑着招手'
    const bad = [
      { ...ok, open: '只要300两' },
      { ...ok, open: '快看{box}里的货' },
      { ...ok, place: '一个名字长得过分的大集市' },
      { ...ok, shop: { ...ok.shop, name: '' } },
      { ...ok, goods: ok.goods.slice(1) },
      { ...ok, goods: ok.goods.map((g) => ({ ...g, name: '同名' })) },
      { ...ok, open: wrong },
      { ...ok, look: wrong },
      { ...ok, shop: { ...ok.shop, desc: wrong } },
    ]
    for (const v of bad) expect(schema.safeParse(v).success, JSON.stringify(v).slice(0, 80)).toBe(false)
    expect(marketTextSchemaFor(enc, { characters: [ok.nick] }).safeParse(ok).success).toBe(false)
    expect(marketTextSchemaFor(enc, { items: [ok.goods[0]!.name] }).safeParse(ok).success).toBe(false)
  })

  it('applyMarketText 只换文字不改数值', () => {
    const enc = sample()
    const after = applyMarketText(enc, output(enc))
    expect(after.source).toBe('ai')
    expect(after.shop).toMatchObject({ place: '柳湾集市', name: '济世堂', need: enc.shop!.need })
    expect(after.text).toMatchObject({ nick: '拨算盘的掌柜', look: '袖口沾着药末', scene: '桥头第三间', mood: '灯影' })
    expect(after.goods[0]!.data.name).toBe('新货甲')
    expect(after.goods.map((g) => [g.id, g.item])).toEqual(enc.goods.map((g) => [g.id, g.item]))
    expect([after.haggle, after.female, after.personality, after.realmId]).toEqual([enc.haggle, enc.female, enc.personality, enc.realmId])
  })

  it('提示词变量与 market.md 一一对应且都有值', () => {
    const { game, visit } = enterMarket(atMarket(start('vars', 'riyue')))
    const vars = marketPromptVars(game, visit.encounter)
    const { meta, body } = parsePrompt(marketMd)
    expect(Object.keys(vars).sort()).toEqual(extractVars(body).sort())
    for (const [k, v] of Object.entries(vars)) expect(v, k).toBeTruthy()
    expect(meta).toMatchObject({ output: 'marketTextSchema', model: 'fast' })
    expect(meta.description).toContain('Claude 起草，待作者修改')
  })
})

describe('市集：离线讨价', () => {
  it('每一档、每种性格、男女掌柜都没有残留占位符，卖家用掌柜叫法和柜台', () => {
    for (const band of TRADE_BANDS) {
      const base = enterMarket(atMarket(start('offline'))).visit.encounter
      const enc0: TradeEncounter = { ...base, realmId: REALMS[band.lo]!.id }
      for (let p = 0; p < HAGGLE_SCRIPTS.length; p++) {
        for (const female of [false, true]) {
          const enc: TradeEncounter = { ...enc0, personality: p, female }
          for (const side of ['buy', 'sell'] as const) {
            const c = offlineHaggleChoice(enc, side, '回气丹')
            for (const t of [c.prompt, c.clue, ...c.options.map((o) => o.text), ...Object.values(c.reactions)]) {
              expect(t).not.toMatch(BAD_TEXT)
              expect(t).not.toContain('合上柜台')
              expect(t).not.toContain('货箱')
            }
          }
          expect(haggleNotice(enc)).not.toMatch(BAD_TEXT)
          expect(haggleNotice({ ...enc, haggle: true })).not.toMatch(BAD_TEXT)
        }
      }
    }
  })

  it('讨价提示词把场景说成铺子里，可以叫掌柜', () => {
    const { game, visit } = enterMarket(atMarket(start('haggle')))
    const enc = visit.encounter
    const g = enc.goods[0]!
    const vars = hagglePromptVars(game, enc, 'buy', { name: g.data.name, pending: g.item })
    expect(vars.side).toContain('铺子')
    expect(vars.addressRule).toContain('掌柜')
    expect(vars.merchant).toContain(enc.shop!.name)
  })
})
