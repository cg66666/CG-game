import { describe, expect, it, vi } from 'vitest'
import { newGame, type GameState, type Item } from '../../game'
import { extractVars, parsePrompt } from '../../prompts'
import { REALMS } from '../realm'
import { AUCTION_HINTS, AUCTION_WORDS } from './auction-words'
import {
  AUCTION,
  STRENGTH_OFFSET,
  TRADE_BANDS,
  applyAuctionText,
  auctionPromptVars,
  auctionTextSchema,
  auctionTextSchemaFor,
  averageWealthLiang,
  bidLot,
  checkBid,
  checkConsign,
  createAuction,
  createEncounter,
  currentLot,
  fleeWaylay,
  itemValue,
  nextLot,
  passLot,
  rememberAuction,
  rollWaylay,
  settleWaylayLoss,
  sig3Big,
  startLot,
  valueFromRoll,
  walletTotal,
  waylayChance,
  waylayOpponent,
  type Auction,
  type AuctionLot,
  type AuctionTextOutput,
  type BidKind,
  type LotBidder,
} from '.'
import auctionMd from './prompts/auction.md?raw'

const DIGIT = /[0-9０-９%％]/
const RICH = [0, 0, 0, 0, 0, 1_000_000]

const at = (realmId = 'riyue', seed = 's', wallet: number[] = RICH): GameState => ({
  ...newGame(seed),
  realm: { realmId, stage: 0, cultivation: 0 },
  wallet,
})

const item = (over: Partial<Item> = {}): Item => ({
  id: 'item-1',
  name: '沉星剑',
  kind: '兵刃',
  description: '剑身沉如星陨',
  obtainedYear: 1,
  grade: 'riyue',
  category: 'artifact',
  effect: 'combatWin',
  stage: 0,
  priceRoll: [0.5, 0.5],
  ...over,
})

const orderOf = (id: string) => REALMS.findIndex((r) => r.id === id)

/** 把当前这件换成指定的起拍价和上限（来客按座次取），用来摆出确定的局面 */
function rig(auction: Auction, caps: bigint[], start = 1_000_000n): Auction {
  const bidders: LotBidder[] = caps.map((cap, guest) => ({ guest, cap, out: false, hint: '' }))
  return {
    ...auction,
    lots: auction.lots.map((l, i) => (i === auction.index ? { ...l, start, bidders } : l)),
  }
}

/** 开一场并摆好第一件，开拍 */
function open(caps: bigint[], seed = 's', realmId = 'riyue') {
  const created = createAuction(at(realmId, seed), null)
  return startLot(created.game, rig(created.auction, caps))
}

/** 随便打完一场：按给定的出价方式一直出，出不了就放弃 */
function playAll(game: GameState, auction: Auction, kind: BidKind) {
  let step = startLot(game, auction)
  let steps = 0
  while (step.auction.phase !== 'done') {
    if (++steps > 500) throw new Error('打不完')
    const lot = currentLot(step.auction)!
    if (lot.state === 'ended') {
      step = nextLot(step.game, step.auction)
      continue
    }
    const k: BidKind = lot.price === 0n ? 'open' : kind
    step = checkBid(step.game, step.auction, k).ok ? bidLot(step.game, step.auction, k) : passLot(step.game, step.auction)
    const after = currentLot(step.auction)!
    if (typeof after.leader === 'number' && after.state === 'bidding') {
      expect(after.price <= after.bidders.find((b) => b.guest === after.leader)!.cap).toBe(true)
    }
  }
  return step
}

/** 把几件拍品记成主角拍得，并把东西放进行囊 */
function won(game: GameState, auction: Auction, prices: bigint[]): { game: GameState; auction: Auction } {
  const items = prices.map((_, i) => item({ id: `won-${i}`, name: auction.lots[i]!.data.name }))
  return {
    game: { ...game, inventory: [...game.inventory, ...items] },
    auction: {
      ...auction,
      phase: 'done',
      lots: auction.lots.map((l, i): AuctionLot => (i < prices.length ? { ...l, state: 'ended', leader: 'player', price: prices[i]!, sold: { to: 'player', price: prices[i]!, itemId: `won-${i}` } } : l)),
    },
  }
}

describe('拍卖会：开场', () => {
  it('每场三件，寄拍占一件且位置随机，寄拍物品还在行囊里', () => {
    const positions = new Set<number>()
    for (let s = 0; s < 80; s++) {
      const game = { ...at('riyue', `c${s}`), inventory: [item()] }
      const plain = createAuction(game, null).auction
      expect(plain.lots).toHaveLength(AUCTION.lots)
      expect(plain.lots.some((l) => l.consignedItemId !== undefined)).toBe(false)

      const r = createAuction(game, 'item-1')
      expect(r.auction.lots).toHaveLength(3)
      const i = r.auction.lots.findIndex((l) => l.consignedItemId === 'item-1')
      positions.add(i)
      expect(r.auction.lots.filter((l) => l.consignedItemId === undefined)).toHaveLength(2)
      expect(r.auction.lots[i]!.data.name).toBe('沉星剑')
      expect(valueFromRoll(r.auction.lots[i]!.item, r.auction.lots[i]!.item.priceRoll)).toBe(itemValue(item()))
      expect(r.game.inventory).toHaveLength(1)
      expect(r.auction.lots.map((l) => l.id)).toEqual(['lot-1', 'lot-2', 'lot-3'])
    }
    expect([...positions].sort()).toEqual([0, 1, 2])
  })

  it('寄拍门槛：品级不低于当前大境界，行囊里要有', () => {
    const game = { ...at('riyue'), inventory: [item({ id: 'low', grade: 'xingchen' }), item({ id: 'same' }), item({ id: 'high', grade: 'tianren' })] }
    expect(checkConsign(game, 'low').ok).toBe(false)
    expect(checkConsign(game, 'same').ok).toBe(true)
    expect(checkConsign(game, 'high').ok).toBe(true)
    expect(checkConsign(game, 'none').ok).toBe(false)
    expect(() => createAuction(game, 'low')).toThrow()
    expect(() => createAuction(game, 'none')).toThrow()
  })

  it('来客固定一批，每件 2–4 人，上限在估值的 0.7–1.5 倍，起拍价是估值八成', () => {
    const grades = new Set<number>()
    const counts = new Set<number>()
    for (let s = 0; s < 150; s++) {
      const { auction } = createAuction(at('riyue', `b${s}`), null)
      expect(auction.guests).toHaveLength(AUCTION.guests)
      expect(new Set(auction.guests.map((g) => g.name)).size).toBe(AUCTION.guests)
      expect(auction).toMatchObject({ index: 0, phase: 'running', source: 'offline', realmId: 'riyue' })
      for (const lot of auction.lots) {
        const value = valueFromRoll(lot.item, lot.item.priceRoll)
        grades.add(orderOf(lot.item.grade) - orderOf('riyue'))
        counts.add(lot.bidders.length)
        expect(new Set(lot.bidders.map((b) => b.guest)).size).toBe(lot.bidders.length)
        for (const b of lot.bidders) {
          expect(b.guest).toBeLessThan(AUCTION.guests)
          expect(b.cap >= (value * 700n) / 1000n && b.cap <= (value * 1500n) / 1000n).toBe(true)
        }
        expect(lot.start).toBe(sig3Big((value * 80n) / 100n))
        expect(lot).toMatchObject({ state: 'waiting', price: 0n, leader: null, log: [] })
        expect(lot.data.name).toBeTruthy()
      }
    }
    expect([...grades].sort()).toEqual([0, 1, 2])
    expect([...counts].sort()).toEqual([2, 3, 4])
  })

  it('各境界都开得起来；最高境界的拍品不会超过最高境界', () => {
    for (const realm of REALMS) {
      for (let s = 0; s < 8; s++) {
        const { auction } = createAuction(at(realm.id, `r${s}`), null)
        for (const lot of auction.lots) expect(orderOf(lot.item.grade)).toBeGreaterThanOrEqual(orderOf(realm.id))
      }
    }
    const top = REALMS[REALMS.length - 1]!.id
    for (let s = 0; s < 20; s++) {
      for (const lot of createAuction(at(top, `t${s}`), null).auction.lots) expect(lot.item.grade).toBe(top)
    }
  })

  it('市集记成拍过了；没有市集不报错', () => {
    const base = at()
    const encounter = createEncounter(base).encounter
    const game: GameState = { ...base, market: { cellId: 'x', year: base.time.year, realmId: 'riyue', encounter, auction: 'open' } }
    expect(createAuction(game, null).game.market?.auction).toBe('done')
    expect(createAuction(base, null).game.market).toBeUndefined()
  })
})

describe('拍卖会：竞价', () => {
  it('上限够得着起拍价的人里有一个开叫；都够不着就等主角开口', () => {
    for (let s = 0; s < 40; s++) {
      const step = open([900_000n, 2_000_000n, 3_000_000n], `o${s}`)
      const lot = currentLot(step.auction)!
      expect(lot.state).toBe('bidding')
      expect(lot.price).toBe(1_000_000n)
      expect([1, 2]).toContain(lot.leader)
      expect(lot.log[0]).toContain('开叫')
      expect(step.events).toEqual([])
    }
    const quiet = currentLot(open([900_000n, 800_000n]).auction)!
    expect(quiet).toMatchObject({ state: 'bidding', price: 0n, leader: null })
  })

  it('开拍只走一次；还没拍完不能跳到下一件', () => {
    const step = open([3_000_000n, 2_000_000n])
    expect(startLot(step.game, step.auction).auction).toBe(step.auction)
    expect(nextLot(step.game, step.auction).auction).toBe(step.auction)
  })

  it('open 只在没人开叫时用，small / big 只在有价时用', () => {
    const live = open([3_000_000n, 2_000_000n])
    expect(checkBid(live.game, live.auction, 'open').ok).toBe(false)
    expect(checkBid(live.game, live.auction, 'small')).toEqual({ ok: true, price: 1_100_000n, currency: 1 })
    expect(checkBid(live.game, live.auction, 'big')).toEqual({ ok: true, price: 1_300_000n, currency: 1 })
    const quiet = open([900_000n, 800_000n])
    expect(checkBid(quiet.game, quiet.auction, 'open')).toEqual({ ok: true, price: 1_000_000n, currency: 1 })
    expect(checkBid(quiet.game, quiet.auction, 'small').ok).toBe(false)
    expect(checkBid(quiet.game, quiet.auction, 'big').ok).toBe(false)
  })

  it('小加：上限不到新价一成加价的人退出，剩下的人加价一成', () => {
    for (let s = 0; s < 20; s++) {
      const step = open([2_000_000n, 1_100_000n], `p${s}`)
      const next = bidLot(step.game, step.auction, 'small')
      const lot = currentLot(next.auction)!
      expect(lot.bidders.map((b) => b.out)).toEqual([false, true])
      expect(lot).toMatchObject({ state: 'bidding', leader: 0, price: 1_210_000n })
      expect(lot.log.join('')).toContain('不再跟价')
      expect(next.game.inventory).toHaveLength(0)
    }
  })

  it('大加：够不上的退出，不到三成加价的各有一半被吓退，够得着的稳住', () => {
    const outcomes = new Set<boolean>()
    for (let s = 0; s < 60; s++) {
      const step = open([1_400_000n, 1_500_000n, 1_700_000n], `g${s}`)
      const next = bidLot(step.game, step.auction, 'big')
      const [low, mid, high] = currentLot(next.auction)!.bidders
      expect(low!.out).toBe(true)
      expect(high!.out).toBe(false)
      outcomes.add(mid!.out)
      expect(currentLot(next.auction)!.log.join('').includes('吓退')).toBe(mid!.out)
    }
    expect([...outcomes].sort()).toEqual([false, true])
  })

  it('跟价不超过跟价者的上限', () => {
    for (let s = 0; s < 40; s++) {
      for (const kind of ['small', 'big'] as const) {
        const created = createAuction(at('riyue', `f${s}`), null)
        playAll(created.game, created.auction, kind)
      }
    }
  })

  it('钱不够不能出价，低级货币不能向上兑换', () => {
    const step = open([3_000_000n, 2_000_000n])
    const broke = { ...step.game, wallet: [0, 0, 0, 0, 0, 0] }
    expect(checkBid(broke, step.auction, 'small').ok).toBe(false)
    expect(() => bidLot(broke, step.auction, 'small')).toThrow()
    const silver = { ...step.game, wallet: [1_000_000_000, 0, 0, 0, 0, 0] }
    const check = checkBid(silver, step.auction, 'small')
    expect(check).toMatchObject({ ok: false })
    expect(check.ok ? '' : check.reason).toContain('不能向上兑换')
  })

  it('没人跟就得标：扣钱、入行囊、sold.itemId 对得上、写一条结算', () => {
    for (const quiet of [false, true]) {
      const step = open(quiet ? [900_000n, 800_000n] : [1_150_000n, 1_000_000n])
      const before = walletTotal(step.game.wallet)
      const next = bidLot(step.game, step.auction, quiet ? 'open' : 'small')
      const price = quiet ? 1_000_000n : 1_100_000n
      const lot = currentLot(next.auction)!
      expect(lot).toMatchObject({ state: 'ended', leader: 'player', price })
      expect(lot.sold).toMatchObject({ to: 'player', price })
      expect(walletTotal(next.game.wallet)).toBe(before - price)
      expect(next.game.inventory).toHaveLength(1)
      expect(next.game.inventory[0]!.id).toBe(lot.sold!.itemId)
      expect(next.game.inventory[0]!.name).toBe(lot.data.name)
      expect(next.events).toHaveLength(1)
      expect(next.events[0]!.text).toContain(`拍得「${lot.data.name}」`)
      expect(checkBid(next.game, next.auction, 'small').ok).toBe(false)
      expect(() => passLot(next.game, next.auction)).toThrow()
    }
  })

  it('放弃：最高上限者得标，价是 min(最高上限, max(当前价, 次高上限))；没人够得着就流拍', () => {
    const pass = (caps: bigint[]) => {
      const step = open(caps)
      const next = passLot(step.game, step.auction)
      expect(next.events).toEqual([])
      expect(next.game.wallet).toEqual(step.game.wallet)
      expect(next.game.inventory).toHaveLength(0)
      return currentLot(next.auction)!
    }
    expect(pass([2_000_000n, 3_000_000n]).sold).toEqual({ to: 1, price: 2_000_000n })
    expect(pass([3_000_000n, 500_000n]).sold).toEqual({ to: 0, price: 1_000_000n })
    expect(pass([2_345_678n, 3_000_000n]).sold).toEqual({ to: 1, price: 2_350_000n })
    // 三位有效数字进位后不超过得标者的上限
    expect(pass([2_345_678n, 2_345_679n]).sold!.price <= 2_345_679n).toBe(true)
    // 舍去零头后不低于已经叫到的价：小加到 1,100,000，别人跟到 1,210,000，再小加到 1,331,000，跟到上限 1,464,999
    let going = open([1_464_999n, 500_000n])
    going = bidLot(going.game, going.auction, 'small')
    going = bidLot(going.game, going.auction, 'small')
    const called = currentLot(going.auction)!.price
    expect(called > 1_460_000n).toBe(true)
    expect(currentLot(passLot(going.game, going.auction).auction)!.sold!.price).toBe(called)
    const none = pass([900_000n, 800_000n])
    expect(none.sold).toEqual({ to: null, price: 0n })
    expect(none.log.at(-1)).toContain('流拍')
  })

  it('神态提示：当前价到了上限的 85% 给一次，写进 hint 和 log，每人每件最多一次', () => {
    let step = open([1_150_000n, 100_000_000n])
    let lot = currentLot(step.auction)!
    expect(lot.bidders[1]!.hint).toBe('')
    // 起拍价 1,000,000 已过 1,150,000 的 85%
    expect(lot.bidders[0]!.hint).toContain(step.auction.guests[0]!.name)
    expect(lot.log.filter((l) => l.startsWith(lot.bidders[0]!.hint))).toHaveLength(1)
    const hint = lot.bidders[0]!.hint
    step = bidLot(step.game, step.auction, 'small')
    step = bidLot(step.game, step.auction, 'small')
    lot = currentLot(step.auction)!
    expect(lot.bidders[0]!.hint).toBe(hint)
    expect(lot.log.filter((l) => l.startsWith(hint))).toHaveLength(1)
  })

  it('寄拍：当场成交，价在估值 0.8–1.6 倍，货款入账、物品离开行囊', () => {
    const value = itemValue(item())
    for (let s = 0; s < 80; s++) {
      const game = { ...at('riyue', `j${s}`), inventory: [item()] }
      const created = createAuction(game, 'item-1')
      const index = created.auction.lots.findIndex((l) => l.consignedItemId !== undefined)
      const step = startLot(created.game, { ...created.auction, index })
      const lot = currentLot(step.auction)!
      const price = lot.sold!.price
      expect(lot.state).toBe('ended')
      expect(typeof lot.sold!.to).toBe('number')
      expect(price >= sig3Big((value * 8n) / 10n) && price <= sig3Big((value * 16n) / 10n)).toBe(true)
      expect(price).toBe(sig3Big(price))
      expect(lot.bidders.find((b) => b.guest === lot.sold!.to)!.cap >= price).toBe(true)
      expect(walletTotal(step.game.wallet)).toBe(walletTotal(game.wallet) + price)
      expect(step.game.inventory).toHaveLength(0)
      expect(step.events).toHaveLength(1)
      expect(step.events[0]!.text).toContain('寄拍的「沉星剑」')
    }
  })

  it('拍完三件 phase = done', () => {
    for (let s = 0; s < 30; s++) {
      const game = { ...at('riyue', `d${s}`), inventory: [item()] }
      const created = createAuction(game, s % 2 ? 'item-1' : null)
      const end = playAll(created.game, created.auction, 'small')
      expect(end.auction.phase).toBe('done')
      expect(currentLot(end.auction)).toBeNull()
      expect(end.auction.lots.every((l) => l.state === 'ended' && l.sold)).toBe(true)
      for (const lot of end.auction.lots) {
        if (lot.sold!.to === 'player') expect(end.game.inventory.some((i) => i.id === lot.sold!.itemId)).toBe(true)
        for (const line of lot.log) expect(line).not.toMatch(/上限|概率|[{}]/)
      }
      expect(startLot(end.game, end.auction).auction).toBe(end.auction)
      expect(nextLot(end.game, end.auction).auction).toBe(end.auction)
    }
  })

  it('随机数只走 game.rng，同状态同结果', () => {
    const spy = vi.spyOn(Math, 'random')
    const run = () => {
      const created = createAuction({ ...at('riyue', 'same'), inventory: [item()] }, 'item-1')
      const end = playAll(created.game, created.auction, 'big')
      return { end, waylay: rollWaylay(end.game, end.auction, true) }
    }
    expect(run()).toEqual(run())
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
    const game = at()
    expect(createAuction(game, null).game.rng).not.toBe(game.rng)
  })
})

describe('截杀', () => {
  const average = averageWealthLiang('riyue')
  const fresh = (seed = 's') => createAuction(at('riyue', seed), null)

  it('概率：没拍得为 0，下限 5%，上限 15%', () => {
    const { game, auction } = fresh()
    expect(waylayChance(game, auction)).toBe(0)
    const chance = (...prices: bigint[]) => waylayChance(game, won(game, auction, prices).auction)
    expect(chance(1n)).toBeCloseTo(0.05, 5)
    expect(chance(average / 2n)).toBeCloseTo(0.1, 5)
    expect(chance(average / 4n, average / 4n)).toBeCloseTo(0.1, 5)
    expect(chance(average)).toBeCloseTo(0.15, 5)
    expect(chance(average * 1000n)).toBe(0.15)
  })

  it('没拍得东西不掷；按概率掷；force 必中', () => {
    const { game, auction } = fresh()
    const none = rollWaylay(game, auction, true)
    expect(none).toEqual({ game, waylay: null })
    const w = won(game, auction, [average / 2n])
    let hits = 0
    const n = 4000
    for (let s = 0; s < n; s++) {
      const r = rollWaylay({ ...w.game, rng: s * 7919 + 1 }, w.auction)
      if (r.waylay) hits++
      expect(r.game.rng).not.toBe(s * 7919 + 1)
    }
    expect(hits / n).toBeGreaterThan(0.075)
    expect(hits / n).toBeLessThan(0.125)
    for (let s = 0; s < 50; s++) expect(rollWaylay({ ...w.game, rng: s + 1 }, w.auction, true).waylay).not.toBeNull()
  })

  it('抢的是最贵那件，截杀者是它的竞拍者之一，台词填好', () => {
    const strengths = new Set<string>()
    for (let s = 0; s < 100; s++) {
      const base = fresh(`w${s}`)
      const w = won(base.game, base.auction, [100n, 900n, 500n])
      const waylay = rollWaylay(w.game, w.auction, true).waylay!
      expect(waylay.itemId).toBe('won-1')
      expect(waylay.itemName).toBe(w.auction.lots[1]!.data.name)
      expect(w.auction.lots[1]!.bidders.map((b) => b.guest)).toContain(waylay.foe)
      strengths.add(waylay.strength)
      const name = w.auction.guests[waylay.foe]!.name
      expect(waylay.lines.before).toContain(name)
      expect(waylay.lines.before).toContain(waylay.itemName)
      for (const line of Object.values(waylay.lines)) expect(line).not.toMatch(/[{}]/)
      // AI 在占位符两边留的空格不带进台词
      const spaced: Auction = { ...w.auction, text: { ...w.auction.text, waylay: { ...w.auction.text.waylay, before: '你迎面撞见 {foe} ，对方索要 {item}。' } } }
      expect(rollWaylay(w.game, spaced, true).waylay!.lines.before).toBe(`你迎面撞见${name}，对方索要${waylay.itemName}。`)
      const foe = waylayOpponent(w.auction, waylay)
      expect(foe.name).toBe(name)
      expect(foe.offset).toBe(STRENGTH_OFFSET[waylay.strength])
      expect(foe.appearance).toBeTruthy()
      expect(foe.abilities.length).toBeGreaterThan(0)
    }
    expect([...strengths].sort()).toEqual(['even', 'strong', 'weak'])
  })

  it('逃跑：成了扣运，运为 0 时不写扣运；没成不扣', () => {
    const outcomes = new Set<boolean>()
    for (let s = 0; s < 60; s++) {
      const game = { ...at(), rng: s * 104729 + 3, luck: 50 }
      const r = fleeWaylay(game)
      outcomes.add(r.success)
      expect(r.game.rng).not.toBe(game.rng)
      expect(r.game.luck).toBe(r.success ? 45 : 50)
      expect(r.events.map((e) => e.text)).toEqual(r.success ? ['成功脱身，运 −5'] : [])
      const poor = fleeWaylay({ ...game, luck: 0 })
      expect(poor.game.luck).toBe(0)
      expect(poor.events.some((e) => e.text.includes('运'))).toBe(false)
      const low = fleeWaylay({ ...game, luck: 3 })
      if (low.success) expect(low.events[0]!.text).toBe('成功脱身，运 −3')
    }
    expect([...outcomes].sort()).toEqual([false, true])
  })

  it('落败：拍品被夺走；东西已不在时原样返回', () => {
    const base = fresh()
    const w = won(base.game, base.auction, [100n, 900n])
    const waylay = rollWaylay(w.game, w.auction, true).waylay!
    const lost = settleWaylayLoss(w.game, waylay)
    expect(lost.game.inventory.map((i) => i.id)).toEqual(['won-0'])
    expect(lost.events[0]!.text).toContain('被夺走')
    const again = settleWaylayLoss(lost.game, waylay)
    expect(again.game).toBe(lost.game)
    expect(again.events).toEqual([])
  })
})

describe('拍卖会：AI 文字与提示词', () => {
  const output = (auction: Auction): AuctionTextOutput => ({
    scene: '后院条凳间',
    mood: '红绸半掩',
    house: '聚宝楼',
    open: '铜磬一响，红绸抬上台来。',
    close: '众人三三两两散去。',
    guests: auction.guests.map((g, i) => ({ name: `来客${'甲乙丙丁戊'[i]}`, look: g.female ? '她一身素衣' : '他一身青衫' })),
    lots: auction.lots.filter((l) => l.consignedItemId === undefined).map((_, i) => ({ name: `新货${'甲乙丙'[i]}`, kind: '玉佩', description: '温润生光' })),
    abilities: ['袖里藏锋'],
    waylay: {
      before: '{foe}拦住去路：「把{item}留下。」',
      blocked: '你被{foe}堵住，只得迎战。',
      youWin: '你击退{foe}，{item}仍在手中。',
      youLose: '你倒在地上，{item}让{foe}夺了去。',
      youEscape: '你甩开了{foe}。',
    },
  })

  const consignGame = () => createAuction({ ...at(), inventory: [item()] }, 'item-1')

  it('好样例通过，离线的截杀台词也能过校验', () => {
    const { auction } = consignGame()
    const ok = output(auction)
    expect(auctionTextSchemaFor(auction).safeParse(ok).success).toBe(true)
    for (const words of AUCTION_WORDS) {
      const { before, blocked, win, lose, escape } = words.waylay
      expect(auctionTextSchema.safeParse({ ...ok, waylay: { before, blocked, youWin: win, youLose: lose, youEscape: escape } }).success).toBe(true)
    }
  })

  it('坏样例不过', () => {
    const { auction } = consignGame()
    const ok = output(auction)
    const schema = auctionTextSchemaFor(auction)
    const bad = (over: Partial<AuctionTextOutput>) => expect(schema.safeParse({ ...ok, ...over }).success).toBe(false)
    const line = (over: Partial<AuctionTextOutput['waylay']>) => bad({ waylay: { ...ok.waylay, ...over } })
    bad({ open: '起拍价300两' })
    line({ youWin: '你击退截杀者，拍品仍在你手里。' })
    bad({ house: '{item}楼' })
    bad({ guests: ok.guests.slice(1) })
    bad({ lots: [...ok.lots, ok.lots[0]!] })
    bad({ lots: ok.lots.slice(1) })
    bad({ guests: ok.guests.map((g) => ({ ...g, name: '同名' })) })
    bad({ lots: ok.lots.map((l) => ({ ...l, name: '同名' })) })
    bad({ lots: [{ ...ok.lots[0]!, name: '沉星剑' }, ok.lots[1]!] })
    bad({ guests: ok.guests.map((g, i) => ({ ...g, look: auction.guests[i]!.female ? '他一身青衫' : '她一身素衣' })) })
    bad({ abilities: [] })
    bad({ abilities: ['一', '二', '三', '四'] })
    line({ before: '有人拦住去路，要你的{item}。' })
    line({ before: '{foe}拦住去路。' })
    line({ blocked: '{nick}堵住了你。' })
    line({ youWin: '你击退了他，{item}仍在手中。' })
    line({ youWin: '你被{foe}击退。' })
    line({ youLose: '{foe}被你打倒。' })
    line({ youEscape: '你甩开了{foe}足足三里。'.replace('三', '3') })
    expect(auctionTextSchemaFor(auction, { characters: [ok.guests[0]!.name] }).safeParse(ok).success).toBe(false)
    expect(auctionTextSchemaFor(auction, { items: [ok.lots[0]!.name] }).safeParse(ok).success).toBe(false)
  })

  it('换上 AI 文字不改数值，寄拍品保留原名；写进去重缓存时不记寄拍品', () => {
    const { game, auction } = consignGame()
    const after = applyAuctionText(auction, output(auction))
    expect(after.source).toBe('ai')
    expect(after.text).toMatchObject({ house: '聚宝楼', scene: '后院条凳间', mood: '红绸半掩', abilities: ['袖里藏锋'] })
    expect(after.text.waylay.win).toBe('你击退{foe}，{item}仍在手中。')
    expect(after.guests.map((g) => g.female)).toEqual(auction.guests.map((g) => g.female))
    expect(after.guests[0]!.name).toBe('来客甲')
    const strip = (l: AuctionLot) => ({ ...l, data: null })
    expect(after.lots.map(strip)).toEqual(auction.lots.map(strip))
    expect(after.lots.filter((l) => l.consignedItemId === undefined).map((l) => l.data.name)).toEqual(['新货甲', '新货乙'])
    expect(after.lots.find((l) => l.consignedItemId !== undefined)!.data.name).toBe('沉星剑')

    const remembered = rememberAuction(game, after).recent
    expect(remembered.scenes[0]).toBe('后院条凳间｜红绸半掩')
    expect(remembered.characters).toEqual(after.guests.map((g) => g.name))
    expect(remembered.items).toEqual(['新货甲', '新货乙'])
  })

  it('变量与 auction.md 一一对应且都有值', () => {
    for (const consign of [null, 'item-1']) {
      const created = createAuction({ ...at(), inventory: [item()] }, consign)
      const vars = auctionPromptVars(created.game, created.auction)
      expect(Object.keys(vars).sort()).toEqual(extractVars(parsePrompt(auctionMd).body).sort())
      for (const [k, v] of Object.entries(vars)) expect(v, k).toBeTruthy()
      expect(vars.lotCount).toBe(consign ? '2' : '3')
      expect(vars.lots!.split('\n')).toHaveLength(consign ? 2 : 3)
      expect(vars.consigned).toContain(consign ? '沉星剑' : '没有')
    }
    const { meta } = parsePrompt(auctionMd)
    expect(meta).toMatchObject({ output: 'auctionTextSchema', model: 'fast' })
    expect(meta.description).toContain('Claude 起草，待作者修改')
  })

  it('离线词池：和格调档一一对应，男女都有，没有数字和残留占位符', () => {
    expect(AUCTION_WORDS).toHaveLength(TRADE_BANDS.length)
    for (const hint of AUCTION_HINTS) expect(hint).toContain('{n}')
    for (const words of AUCTION_WORDS) {
      expect(words.guests.length).toBeGreaterThanOrEqual(6)
      expect(new Set(words.guests.map((g) => g.name)).size).toBe(words.guests.length)
      expect(words.guests.some((g) => g.female)).toBe(true)
      expect(words.guests.some((g) => !g.female)).toBe(true)
      for (const g of words.guests) expect(g.look).not.toMatch(/[他她]/)
      const lines = Object.values(words.waylay).map((s) => s.replace(/\{foe\}/g, '某人').replace(/\{item\}/g, '某物'))
      const hints = [...AUCTION_HINTS, ...words.hints].map((s) => s.replace('{n}', '某人'))
      for (const s of [words.house, ...words.open, ...words.close, ...lines, ...hints, ...words.guests.flatMap((g) => [g.name, g.look])]) {
        expect(s).not.toMatch(DIGIT)
        expect(s).not.toMatch(/[{}]/)
      }
    }
  })
})
