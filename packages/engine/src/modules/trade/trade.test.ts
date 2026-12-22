import { describe, expect, it } from 'vitest'
import { grantItem, newGame, upgradeSavedGame, type GameState, type Item } from '../../game'
import { hashSeed, nextRandom } from '../../random'
import { planBattle } from '../combat'
import { REALMS } from '../realm'
import { ORIGIN_UNKNOWN_TEXT } from '../map'
import {
  TRADE,
  applyEncounterText,
  buyGood,
  buyPrice,
  canPay,
  checkBuy,
  checkSell,
  createEncounter,
  encounterOpponent,
  encounterPromptVars,
  encounterTextSchemaFor,
  merchantRealmOf,
  rememberEncounter,
  formatPrice,
  formatWallet,
  haggleBlockReason,
  initialWallet,
  hashPriceRoll,
  itemValue,
  itemWorth,
  nextMajorRealmId,
  OFFLINE_EFFECT_NAMES,
  goodsNameTier,
  offlineNamePool,
  offlineHaggleChoice,
  pay,
  receive,
  resolveHaggle,
  rollItemValue,
  sellItem,
  sellPrice,
  settleBanditWin,
  settleRobWin,
  settleTradeLoss,
  sig3Big,
  takeShare,
  valueFromRoll,
  visibleGoods,
  walletTotal,
  wealthLiang,
  worthOf,
  type TradeEncounter,
} from '.'

const at = (realmId: string, seed = 's', wallet?: number[]): GameState => ({
  ...newGame(seed),
  realm: { realmId, stage: 0, cultivation: 0 },
  ...(wallet ? { wallet } : {}),
})

const item = (over: Partial<Item> = {}): Item => ({
  id: 'item-1',
  name: '回气丹',
  kind: '丹药',
  description: '药香浓郁',
  category: 'consumable',
  effect: 'exp',
  grade: 'lianti',
  obtainedYear: 1,
  ...over,
})

/** 找一个让 createEncounter 掷出满足条件的种子 */
function findEncounter(realmId: string, pred: (e: TradeEncounter) => boolean, overrides = {}): { game: GameState; encounter: TradeEncounter } {
  for (let i = 0; i < 500; i++) {
    const r = createEncounter(at(realmId, `seed-${i}`), overrides)
    if (pred(r.encounter)) return r
  }
  throw new Error('找不到满足条件的遭遇')
}

describe('货币：付款找零与收款', () => {
  it('同一段货币直接付', () => {
    expect(pay([500, 0, 0, 0, 0, 0], 300n, 0)).toEqual([200, 0, 0, 0, 0, 0])
  })

  it('银两不够时把灵石拆开，找零存进银两', () => {
    expect(pay([0, 1, 0, 0, 0, 0], 2500n, 0)).toEqual([7500, 0, 0, 0, 0, 0])
  })

  it('灵石品级的物品只收灵石及以上：按灵石向上取整付，零头找回银两', () => {
    expect(pay([0, 2, 0, 0, 0, 0], 12_500n, 1)).toEqual([7500, 0, 0, 0, 0, 0])
  })

  it('低级货币不能向上兑换：银两再多也买不了灵石品级的货', () => {
    expect(canPay([99_999, 0, 0, 0, 0, 0], 10_000n, 1)).toBe(false)
    expect(pay([99_999, 0, 0, 0, 0, 0], 10_000n, 1)).toBeNull()
  })

  it('高级货币逐级拆开：拆一个灵晶付三个灵石', () => {
    expect(pay([0, 0, 1, 0, 0, 0], 30_000n, 1)).toEqual([0, 9997, 0, 0, 0, 0])
  })

  it('跨两级拆开：一个星髓付银两，中间各级留 9999', () => {
    expect(pay([0, 0, 0, 1, 0, 0], 1n, 0)).toEqual([9999, 9999, 9999, 0, 0, 0])
  })

  it('付不起返回 null，钱包不变', () => {
    const w = [10, 0, 0, 0, 0, 0]
    expect(pay(w, 11n, 0)).toBeNull()
    expect(w).toEqual([10, 0, 0, 0, 0, 0])
  })

  it('收款按金额所属段存入，余数存进更低级', () => {
    expect(receive([0, 0, 0, 0, 0, 0], 25_000n, 1)).toEqual([5000, 2, 0, 0, 0, 0])
    expect(receive([1, 1, 0, 0, 0, 0], 1_0000_0500n, 2)).toEqual([501, 1, 1, 0, 0, 0])
  })

  it('付款前后总额只差价钱', () => {
    const w = [123, 4, 5, 0, 0, 0]
    const price = 3_4567n
    const after = pay(w, price, 1)!
    expect(walletTotal(w) - walletTotal(after)).toBe(price)
  })

  it('扣三成：每种货币各扣 30%，向下取整', () => {
    expect(takeShare([10, 3, 0, 100, 0, 0], 0.3)).toEqual([7, 3, 0, 70, 0, 0])
  })

  it('价格显示照演示页：主单位不足 100 补低一级零头，大数写成万 / 亿', () => {
    expect(formatPrice(0n, 0)).toBe('0 两')
    expect(formatPrice(300n, 0)).toBe('300 两')
    expect(formatPrice(3_2500n, 1)).toBe('3 灵石 2,500 两')
    expect(formatPrice(5000n, 1)).toBe('5,000 两')
    expect(formatPrice(1_5000n * 1_0000n, 1)).toBe('1.5 万 灵石')
    expect(formatWallet([300, 0, 0, 0, 0, 0])).toBe('银两 300')
    expect(formatWallet([0, 0, 0, 0, 0, 0])).toBe('身无分文')
  })
})

describe('钱包：新游戏与旧存档迁移', () => {
  it('新游戏给炼体境平均身家 × 0.6（500 两 × 0.6 = 300 两）', () => {
    expect(newGame('a').wallet).toEqual([300, 0, 0, 0, 0, 0])
  })

  it('初始钱包放进该境界的通行货币，不足一个放进低一级', () => {
    expect(initialWallet('xingchen', 1)).toEqual([0, 5, 0, 0, 0, 0])
    expect(initialWallet('xingchen', 0.1)).toEqual([5000, 0, 0, 0, 0, 0])
    expect(initialWallet('jiashen', 0.6)).toEqual([0, 0, 0, 0, 0, 3])
  })

  it('旧存档没有钱包：按当前境界平均身家 × 1 补上', () => {
    const old = { ...at('riyue') } as Omit<GameState, 'wallet'> & { wallet?: number[] }
    delete old.wallet
    expect(upgradeSavedGame(old).wallet).toEqual([0, 500, 0, 0, 0, 0])
  })

  it('旧存档钱包格式不对就重建，对的原样保留', () => {
    expect(upgradeSavedGame({ ...at('lianti'), wallet: [1, 2] }).wallet).toEqual([500, 0, 0, 0, 0, 0])
    expect(upgradeSavedGame({ ...at('lianti'), wallet: [-1, 0, 0, 0, 0, 0] }).wallet).toEqual([500, 0, 0, 0, 0, 0])
    expect(upgradeSavedGame({ ...at('lianti'), wallet: [7, 0, 0, 0, 0, 1] }).wallet).toEqual([7, 0, 0, 0, 0, 1])
  })
})

describe('物品估值', () => {
  it('没有 priceRoll 的旧物品按 id 哈希确定性地估值，同一件永远同一个价', () => {
    const a = itemValue(item({ id: 'x-1' }))
    expect(itemValue(item({ id: 'x-1' }))).toBe(a)
    // 炼体消耗品：500 两 × 2%–5% × 0.8–1.2 = 8–30 两
    for (let i = 0; i < 50; i++) {
      const v = itemValue(item({ id: `x-${i}` }))
      expect(v >= 8n && v <= 30n).toBe(true)
    }
  })

  it('有 priceRoll 时用它；没有的按 id 哈希补，二者等价', () => {
    const a = item({ id: 'pr-1' })
    expect(itemValue({ ...a, priceRoll: hashPriceRoll('pr-1') })).toBe(itemValue(a))
    // 评分浮动和价格浮动都取最小 / 最大：炼体消耗品 500 两 × 2%–5% × 0.8–1.2
    expect(itemValue({ ...a, effect: 'exp', priceRoll: [0, 0] }) < itemValue({ ...a, effect: 'exp', priceRoll: [0.999, 0.999] })).toBe(true)
    expect(itemWorth({ ...a, priceRoll: [0.3, 0.7] })).toBe(worthOf(a, [0.3, 0.7]))
  })

  it('价格不存：身家（境界 wealth.average）翻倍，同一件已存在的物品估值约翻倍、身家倍数不变；测完还原', () => {
    const it1 = item({ id: 'link-1', grade: 'xingchen', category: 'artifact', effect: 'combatWin', stage: 2, priceRoll: [0.4, 0.6] })
    const w = REALMS.find((r) => r.id === 'xingchen')!.wealth
    const before = Number(itemValue(it1))
    const worth = itemWorth(it1)
    const orig = w.average
    try {
      w.average = orig * 2
      expect(Number(itemValue(it1)) / before).toBeGreaterThan(1.98)
      expect(Number(itemValue(it1)) / before).toBeLessThan(2.02)
      expect(itemWorth(it1)).toBe(worth)
    } finally {
      w.average = orig
    }
    expect(Number(itemValue(it1))).toBe(before)
  })

  it('价格不存：估值规则（TRADE.valueScores）改了，同一件物品的价格随之变化；测完还原', () => {
    const it1 = item({ id: 'link-2', grade: 'xingchen', category: 'artifact', effect: 'combatWin', stage: 0, priceRoll: [0.5, 0.5] })
    const before = itemValue(it1)
    const scores = TRADE.valueScores.artifact as Record<string, number>
    const orig = scores.combatWin!
    try {
      scores.combatWin = orig * 0.5
      expect(itemValue(it1) < before).toBe(true)
    } finally {
      scores.combatWin = orig
    }
    expect(itemValue(it1)).toBe(before)
  })

  it('类别比例：功法比实物贵、实物比消耗品贵（同品级大致如此）', () => {
    const avg = (over: Partial<Item>) => {
      let t = 0n
      for (let i = 0; i < 40; i++) t += itemValue(item({ id: `v-${i}`, grade: 'xingchen', ...over }))
      return t / 40n
    }
    const c = avg({ category: 'consumable', effect: 'exp' })
    const a = avg({ category: 'artifact', effect: 'combatWin' })
    const t = avg({ category: 'artifact', effect: 'technique', techniqueEffect: 'combatWin' })
    expect(c < a && a < t).toBe(true)
  })

  it('数值评分：同品级同类别下，评分高的效果平均估值更高（combatWin > combatGuard；breakthrough > heal）', () => {
    const avg = (traits: Parameters<typeof rollItemValue>[1]) => {
      let t = 0
      for (let i = 0; i < 200; i++) t += Number(rollItemValue(hashSeed(`score-${i}`), traits)[0])
      return t / 200
    }
    const base = { grade: 'xingchen', category: 'artifact', stage: 0 } as const
    expect(avg({ ...base, effect: 'combatWin' })).toBeGreaterThan(avg({ ...base, effect: 'combatGuard' }))
    const con = { grade: 'xingchen', category: 'consumable' } as const
    expect(avg({ ...con, effect: 'breakthrough' })).toBeGreaterThan(avg({ ...con, effect: 'heal' }))
  })

  it('功法评分掺入适合度：适合度 0.9 的平均估值高于 0.2；估值落在类别比例区间里', () => {
    const tech = { grade: 'xingchen', category: 'artifact', effect: 'technique', techniqueEffect: 'combatWin', stage: 0 } as const
    let hi = 0
    let lo = 0
    for (let i = 0; i < 200; i++) {
      hi += Number(rollItemValue(hashSeed(`compat-${i}`), { ...tech, compatibility: 0.9 })[0])
      lo += Number(rollItemValue(hashSeed(`compat-${i}`), { ...tech, compatibility: 0.2 })[0])
    }
    expect(hi).toBeGreaterThan(lo)
    // 缺适合度按中间值，缺 / 查不到的效果评分取 0.5，不报错
    expect(rollItemValue(hashSeed('x'), { ...tech, compatibility: undefined })[0] > 0n).toBe(true)
    expect(rollItemValue(hashSeed('x'), { ...tech, effect: null })[0] > 0n).toBe(true)
  })

  it('rollItemValue 固定消耗两个随机数', () => {
    const rng = hashSeed('two')
    expect(rollItemValue(rng, { grade: 'lianti', category: 'consumable', effect: 'heal' })[1]).toBe(nextRandom(nextRandom(rng)[1])[1])
  })

  it('各品级各效果的估值：炼体消耗品仍在 8–30 两', () => {
    for (const effect of ['exp', 'breakthrough', 'heal'] as const) {
      for (let i = 0; i < 100; i++) {
        const v = itemValue(item({ id: `c-${effect}-${i}`, effect }))
        expect(v >= 8n && v <= 30n).toBe(true)
      }
    }
  })

  it('grantItem 放进行囊的物品都带价格随机数（没带的按 id 哈希补），不多耗 game.rng', () => {
    const g = newGame('grant')
    const data = { name: '测试', kind: '玉佩', description: '测试' }
    for (const pending of [
      { grade: 'xingchen', category: 'artifact', effect: 'combatWin', stage: 2 },
      { grade: 'lianti', category: 'consumable', effect: 'heal' },
      { grade: 'xingchen', category: 'artifact', effect: 'technique', techniqueEffect: 'combatGuard', compatibility: 0.9, stage: 0 },
    ] as const) {
      const r = grantItem(g, pending, data)
      expect(r.game.rng).toBe(nextRandom(g.rng)[1])
      expect(r.item.priceRoll).toEqual(hashPriceRoll(r.item.id))
      expect(itemValue(r.item)).toBe(rollItemValue(hashSeed(`${r.item.id}|value`), r.item)[0])
      expect(r.game.inventory[0]!.priceRoll).toEqual(r.item.priceRoll)
      expect('value' in r.item).toBe(false)
    }
    // 交易货物自带的价格随机数原样保留
    expect(grantItem(g, { grade: 'lianti', category: 'consumable', effect: 'exp', priceRoll: [0.25, 0.75] }, data).item.priceRoll).toEqual([0.25, 0.75])
  })

  it('旧存档行囊里缺 priceRoll 的物品迁移时补齐，已有的保留，遗留的绝对价格 value 删掉', () => {
    const g = newGame('old-value')
    const bare = { id: 'o1', name: '旧玉佩', kind: '玉佩', description: '旧', obtainedYear: 0, category: 'artifact', effect: 'combatWin', grade: 'xingchen', stage: 1 } as const
    const up = upgradeSavedGame({
      ...g,
      inventory: [
        { ...bare },
        { ...bare, id: 'o2', priceRoll: [0.1, 0.9] },
        { ...bare, id: 'o3', value: '999' } as Item,
        { ...bare, id: 'o4', priceRoll: [2, 0.5] } as unknown as Item,
      ],
    })
    expect(up.inventory[0]!.priceRoll).toEqual(hashPriceRoll('o1'))
    expect(up.inventory[1]!.priceRoll).toEqual([0.1, 0.9])
    expect('value' in up.inventory[2]!).toBe(false)
    expect(up.inventory[2]!.priceRoll).toEqual(hashPriceRoll('o3'))
    expect(up.inventory[3]!.priceRoll).toEqual(hashPriceRoll('o4'))
  })

  it('卖给商人得估值的 50%', () => {
    const { encounter } = findEncounter('lianti', (e) => e.who === 'normal')
    const it1 = item({ priceRoll: [0.5, 0.5] })
    expect(sellPrice(encounter, it1)).toBe(sig3Big(itemValue(it1) / 2n))
  })
})

describe('来人与强制开关', () => {
  it('来人不在交易里掷（用户 2026-12-08：由事件的交易内容表抽好再传进来，概率见 events 单测）；不传按普通行商', () => {
    for (let i = 0; i < 200; i++) expect(createEncounter(at('riyue', `w-${i}`)).encounter.who).toBe('normal')
    for (const who of ['normal', 'bandit', 'mystic'] as const) expect(createEncounter(at('riyue', 'w'), { who }).encounter.who).toBe(who)
  })

  it('强制来人与强制能否讨价', () => {
    for (const who of ['normal', 'bandit', 'mystic'] as const) {
      expect(createEncounter(at('riyue'), { who }).encounter.who).toBe(who)
    }
    expect(createEncounter(at('riyue'), { who: 'normal', haggle: true }).encounter.haggle).toBe(true)
    expect(createEncounter(at('riyue'), { who: 'normal', haggle: false }).encounter.haggle).toBe(false)
  })

  it('随机数写回 game，同一种子可复现', () => {
    const g = at('riyue')
    const a = createEncounter(g)
    expect(a.game.rng).not.toBe(g.rng)
    expect(createEncounter(g).encounter).toEqual(a.encounter)
  })

  it('普通行商：3–5 件货，同境界或高一个境界；炼体只有消耗品', () => {
    for (let i = 0; i < 100; i++) {
      const { encounter } = createEncounter(at('lianti', `l-${i}`), { who: 'normal' })
      expect(encounter.goods.length).toBeGreaterThanOrEqual(3)
      expect(encounter.goods.length).toBeLessThanOrEqual(5)
      for (const g of encounter.goods) {
        expect(['lianti', 'xingchen']).toContain(g.item.grade)
        if (g.item.grade === 'lianti') expect(g.item.category).toBe('consumable')
        expect(valueFromRoll(g.item, g.item.priceRoll) > 0n).toBe(true)
      }
      expect(encounter.priceFactor).toBe(1)
    }
  })

  it('离线货名按效果取：消耗品的名字和效果对得上', () => {
    for (let i = 0; i < 60; i++) {
      for (const g of createEncounter(at('riyue', `n-${i}`), { who: 'normal' }).encounter.goods) {
        if (g.item.effect === 'technique') continue
        expect(offlineNamePool(g.item)).toContain(g.data.name)
        expect(OFFLINE_EFFECT_NAMES[goodsNameTier(REALMS.findIndex((r) => r.id === g.item.grade))]![g.item.effect]).toContain(g.data.name)
      }
    }
  })

  it('苍穹以上没有功法', () => {
    for (let i = 0; i < 100; i++) {
      for (const g of createEncounter(at('lunhui', `t-${i}`), { who: 'normal' }).encounter.goods) expect(g.item.effect).not.toBe('technique')
    }
  })

  it('神秘商人：3 件高一个大境界（跳过过渡境界）的货，价格 ×1.5，不能讨价、不收货、不能抢', () => {
    const { game, encounter } = createEncounter(at('riyue'), { who: 'mystic', haggle: true })
    expect(nextMajorRealmId('riyue')).toBe('rongtian')
    expect(encounter.goods).toHaveLength(3)
    for (const g of encounter.goods) expect(g.item.grade).toBe('rongtian')
    expect(encounter.haggle).toBe(false)
    const g0 = encounter.goods[0]!
    expect(buyPrice(encounter, g0)).toBe(sig3Big((valueFromRoll(g0.item, g0.item.priceRoll) * 150n) / 100n))
    expect(haggleBlockReason(encounter, 'buy', g0.id)).not.toBeNull()
    expect(checkSell({ ...game, inventory: [item()] }, encounter, 'item-1').ok).toBe(false)
  })

  it('风险推测大多准确', () => {
    let right = 0
    for (let i = 0; i < 500; i++) {
      const e = createEncounter(at('riyue', `g-${i}`), { who: 'normal' }).encounter
      if (e.guess === e.strength) right++
    }
    expect(right / 500).toBeGreaterThan(0.7)
    expect(right / 500).toBeLessThan(0.9)
  })
})

describe('买卖', () => {
  it('买下：付款、物品带着估值进行囊、货从货单移除', () => {
    // 找一场有买得起的货的遭遇
    let found: { game: GameState; encounter: TradeEncounter; good: TradeEncounter['goods'][number] } | null = null
    for (let i = 0; i < 500 && !found; i++) {
      const r = createEncounter(at('lianti', `seed-${i}`), { who: 'normal' })
      const g = r.encounter.goods.find((x) => checkBuy(r.game, r.encounter, x.id).ok)
      if (g) found = { ...r, good: g }
    }
    if (!found) throw new Error('找不到买得起的货')
    const { game, encounter, good } = found
    const price = buyPrice(encounter, good)
    const r = buyGood(game, encounter, good.id)
    expect(walletTotal(game.wallet) - walletTotal(r.game.wallet)).toBe(price)
    expect(r.item.priceRoll).toEqual(good.item.priceRoll)
    expect(itemValue(r.item)).toBe(valueFromRoll(good.item, good.item.priceRoll))
    expect(buyPrice(encounter, good)).toBe(sig3Big((valueFromRoll(good.item, good.item.priceRoll) * 100n) / 100n))
    expect(r.game.inventory.map((i) => i.id)).toContain(r.item.id)
    expect(r.encounter.goods.find((g) => g.id === good.id)).toBeUndefined()
  })

  it('钱不够时不能买，并说明原因', () => {
    const { game, encounter } = findEncounter('lianti', (e) => e.who === 'normal')
    const poor = { ...game, wallet: [0, 0, 0, 0, 0, 0] }
    const c = checkBuy(poor, encounter, encounter.goods[0]!.id)
    expect(c.ok).toBe(false)
    expect(() => buyGood(poor, encounter, encounter.goods[0]!.id)).toThrow()
  })

  it('灵石品级的货：只有银两时说明低级货币不能向上兑换', () => {
    const { game, encounter } = findEncounter('riyue', (e) => e.who === 'normal')
    const c = checkBuy({ ...game, wallet: [9_000_000_000, 0, 0, 0, 0, 0] }, encounter, encounter.goods[0]!.id)
    expect(c.ok).toBe(false)
    if (!c.ok) expect(c.reason).toContain('不能向上兑换')
  })

  it('卖出：按物品品级的通行货币收款，物品离开行囊', () => {
    const { game, encounter } = findEncounter('lianti', (e) => e.who === 'normal')
    const it1 = item({ priceRoll: [0.5, 0.5] })
    const g = { ...game, inventory: [it1] }
    const r = sellItem(g, encounter, 'item-1')
    expect(r.game.inventory).toHaveLength(0)
    expect(walletTotal(r.game.wallet) - walletTotal(g.wallet)).toBe(sig3Big(itemValue(it1) / 2n))
  })
})

describe('讨价还价', () => {
  const base = () => findEncounter('lianti', (e) => e.who === 'normal', { haggle: true })

  it('买入：上策 −20%、中策 −10%、下策不变，每件只能讨一次', () => {
    const { game, encounter } = base()
    const good = encounter.goods[0]!
    const v = valueFromRoll(good.item, good.item.priceRoll)
    const top = resolveHaggle(game, encounter, 'buy', good.id, 4)
    expect(top.encounter.buyMods[good.id]).toBe(0.8)
    expect(top.summary).toBe('买入价−20%')
    expect(buyPrice(top.encounter, good)).toBe(sig3Big((v * 80n) / 100n))
    expect(() => resolveHaggle(game, top.encounter, 'buy', good.id, 4)).toThrow()
    expect(resolveHaggle(game, encounter, 'buy', good.id, 3).encounter.buyMods[good.id]).toBe(0.9)
    const low = resolveHaggle(game, encounter, 'buy', good.id, 2)
    expect(low.effect).toBe('none')
    expect(low.game).toBe(game)
  })

  it('卖出：上策 +20%、中策 +10%', () => {
    const { game, encounter } = base()
    expect(resolveHaggle(game, encounter, 'sell', 'item-1', 4).encounter.sellMods['item-1']).toBe(1.2)
    expect(resolveHaggle(game, encounter, 'sell', 'item-1', 3).encounter.sellMods['item-1']).toBe(1.1)
  })

  it('败招：一半涨价 10%，一半这件不卖了；卖出一半压价 10%，一半不收', () => {
    const { game, encounter } = base()
    const good = encounter.goods[0]!
    const effects = new Set<string>()
    let g = game
    for (let i = 0; i < 40; i++) {
      const r = resolveHaggle(g, encounter, 'buy', good.id, 1)
      g = r.game
      effects.add(r.effect)
      if (r.effect === 'worse') expect(r.encounter.buyMods[good.id]).toBe(1.1)
      if (r.effect === 'refused') expect(visibleGoods(r.encounter).find((x) => x.id === good.id)).toBeUndefined()
      const s = resolveHaggle(g, encounter, 'sell', 'item-1', 1)
      g = s.game
      if (s.effect === 'worse') expect(s.encounter.sellMods['item-1']).toBe(0.9)
      if (s.effect === 'refused') expect(s.encounter.refusedSell).toContain('item-1')
    }
    expect(effects).toEqual(new Set(['worse', 'refused']))
  })

  it('不能讨价的场次不能讨', () => {
    const { encounter } = findEncounter('lianti', (e) => e.who === 'normal', { haggle: false })
    expect(haggleBlockReason(encounter, 'buy', encounter.goods[0]!.id)).toBe('对方不讲价')
  })

  it('离线讨价抉择：3–4 个选项，至少一个好的一个坏的，占位符已填好', () => {
    const { encounter } = base()
    const c = offlineHaggleChoice(encounter, 'buy', '金疮药')
    expect(c.options.length).toBeGreaterThanOrEqual(3)
    expect(c.options.some((o) => o.rating >= 3) && c.options.some((o) => o.rating <= 2)).toBe(true)
    for (const t of [c.prompt, c.clue, ...c.options.map((o) => o.text), ...Object.values(c.reactions)]) expect(t).not.toMatch(/[{}]/)
  })
})

describe('抢夺与黑吃黑结算', () => {
  it('抢夺得胜：全部货物进行囊，外加行商身家（平均身家 × 档位 × 0.2–0.4）', () => {
    const { game, encounter } = findEncounter('riyue', (e) => e.who === 'normal' && e.wealthTier === 'common')
    const r = settleRobWin(game, encounter)
    expect(r.items).toHaveLength(encounter.goods.length)
    expect(r.game.inventory).toHaveLength(game.inventory.length + encounter.goods.length)
    expect(r.gain >= wealthLiang('riyue', 0.2) && r.gain <= wealthLiang('riyue', 0.4)).toBe(true)
    expect(walletTotal(r.game.wallet) - walletTotal(game.wallet)).toBe(r.gain)
    expect(r.events[0]!.text).toContain('结算')
  })

  it('讨价不卖了的货抢夺时也拿不到', () => {
    const { game, encounter } = findEncounter('riyue', (e) => e.who === 'normal')
    const enc = { ...encounter, refusedBuy: [encounter.goods[0]!.id] }
    expect(settleRobWin(game, enc).items).toHaveLength(encounter.goods.length - 1)
  })

  it('黑吃黑得胜：夺得劫匪身家 = 平均身家 × 档位', () => {
    const { game, encounter } = findEncounter('riyue', (e) => e.wealthTier === 'rich', { who: 'bandit' })
    const r = settleBanditWin(game, encounter)
    expect(r.gain).toBe(wealthLiang('riyue', 5))
    expect(walletTotal(r.game.wallet) - walletTotal(game.wallet)).toBe(r.gain)
  })

  it('落败：每种货币各扣 30%', () => {
    const g = at('lianti', 's', [1000, 10, 0, 0, 0, 0])
    expect(settleTradeLoss(g).game.wallet).toEqual([700, 7, 0, 0, 0, 0])
  })

  it('劫匪假扮：外观和普通行商一样，买下时被黑吃黑', () => {
    const { encounter } = createEncounter(at('riyue'), { who: 'bandit' })
    expect(encounterOpponent(encounter).title).toBe('行商')
    expect(encounterOpponent(encounter, true).title).toBe('假扮行商的劫匪')
  })

  it('对手强弱对应战斗的小境界偏移', () => {
    const weak = findEncounter('riyue', (e) => e.who === 'normal' && e.strength === 'weak').encounter
    const strong = findEncounter('riyue', (e) => e.who === 'normal' && e.strength === 'strong').encounter
    expect(encounterOpponent(weak).offset).toBe(-1)
    expect(encounterOpponent(strong).offset).toBe(1)
  })
})

describe('战斗接入已知对手', () => {
  it('planBattle 指定偏移、不带战利品；不传选项时和原来一样', () => {
    const g = at('riyue')
    const plain = planBattle(g)
    expect(planBattle(g, {})).toEqual(plain)
    for (const offset of [-1, 0, 1]) {
      const p = planBattle(g, { offset, noLoot: true })
      expect(p.plan.offset).toBe(offset)
      expect(p.plan.hasLoot).toBe(false)
      expect(p.plan.lootGrade).toBeUndefined()
    }
  })
})

describe('AI 文字校验', () => {
  const valid = (enc: TradeEncounter) => ({
    scene: '渡口栈桥下',
    mood: '夕照',
    nick: '背竹篓的老货郎',
    look: '一身短打，脚下草鞋磨得发白。',
    open: '客官看看，都是实在货。',
    abilities: ['短刀'],
    goods: enc.goods.map((_, i) => ({ name: `货物甲${'乙丙丁戊'[i]}`, kind: '丹药', description: '药香扑鼻。' })),
    rob: { before: '他抄起扁担。', youWin: '你夺下货物。', beg: '他连声求饶。', kill: '你一刀了结。', spare: '他踉跄逃走。', youLose: '你被打翻在地。', youEscape: '你逃了。', blocked: '他拦住你。' },
  })

  it('合格的输出通过，数字、代词不符、件数不对都不通过', () => {
    const { encounter } = createEncounter(at('lianti', 's'), { who: 'normal' })
    const enc = { ...encounter, female: false }
    const schema = encounterTextSchemaFor(enc)
    expect(schema.safeParse(valid(enc)).success).toBe(true)
    expect(schema.safeParse({ ...valid(enc), open: '只要 3 两银子。' }).success).toBe(false)
    expect(schema.safeParse({ ...valid(enc), open: '她笑着招呼你。' }).success).toBe(false)
    expect(schema.safeParse({ ...valid(enc), goods: valid(enc).goods.slice(1) }).success).toBe(false)
    expect(schema.safeParse({ ...valid(enc), rob: undefined }).success).toBe(false)
    expect(encounterTextSchemaFor({ ...enc, female: true }).safeParse(valid(enc)).success).toBe(false)
  })

  it('劫匪假扮还要写黑吃黑台词', () => {
    const { encounter } = createEncounter(at('lianti', 's'), { who: 'bandit' })
    const enc = { ...encounter, female: false }
    expect(encounterTextSchemaFor(enc).safeParse(valid(enc)).success).toBe(false)
    const bandit = { strike: '他翻脸动手。', exposed: '货箱里压着刀。', youWin: '你搜出钱袋。', youLose: '你被搜走钱财。', youEscape: '你逃脱了。' }
    expect(encounterTextSchemaFor(enc).safeParse({ ...valid(enc), bandit }).success).toBe(true)
  })

  it('applyEncounterText 只换文字不动数值', () => {
    const { encounter } = createEncounter(at('lianti', 's'), { who: 'normal' })
    const enc = { ...encounter, female: false }
    const v = encounterTextSchemaFor(enc).parse(valid(enc))
    const out = applyEncounterText(enc, v)
    expect(out.source).toBe('ai')
    expect(out.text.nick).toBe('背竹篓的老货郎')
    expect(out.goods.map((g) => g.item)).toEqual(enc.goods.map((g) => g.item))
    expect(out.goods[0]!.data.name).toBe('货物甲乙')
    expect(out.text.lines.lose).toBe('你被打翻在地。')
    expect(out.text.lines.win).toBe('你夺下货物。')
  })

  it('胜负写反就不通过：输的结局写「被你」、赢的结局或求饶写「你被」', () => {
    const { encounter } = createEncounter(at('lianti', 's'), { who: 'bandit' })
    const enc = { ...encounter, female: false }
    const schema = encounterTextSchemaFor(enc)
    const v = valid(enc)
    const bandit = { strike: '他翻脸动手。', exposed: '货箱里压着刀。', youWin: '你搜出钱袋。', youLose: '你被搜走钱财。', youEscape: '你逃脱了。' }
    expect(schema.safeParse({ ...v, bandit }).success).toBe(true)
    const bad = (patch: object) => {
      const r = schema.safeParse({ ...v, bandit, ...patch })
      expect(r.success).toBe(false)
      return r.error?.issues.map((i) => i.message).join('；') ?? ''
    }
    expect(bad({ rob: { ...v.rob, youLose: '他被你一掌震飞，从你怀中摸走银两。' } })).toContain('你输')
    expect(bad({ bandit: { ...bandit, youLose: '劫匪被你打翻在地。' } })).toContain('你输')
    expect(bad({ rob: { ...v.rob, youWin: '你被他打翻在地。' } })).toContain('你赢')
    expect(bad({ bandit: { ...bandit, youWin: '你被劫匪制住。' } })).toContain('你赢')
    expect(bad({ rob: { ...v.rob, beg: '你被他踩在脚下。' } })).toContain('求饶')
  })

  it('称呼、货物名和去重缓存完全相同时不通过；scene / mood 必填', () => {
    const { encounter } = createEncounter(at('lianti', 's'), { who: 'normal' })
    const enc = { ...encounter, female: false }
    expect(encounterTextSchemaFor(enc, { characters: ['背竹篓的老货郎'] }).safeParse(valid(enc)).success).toBe(false)
    expect(encounterTextSchemaFor(enc, { items: ['货物甲乙'] }).safeParse(valid(enc)).success).toBe(false)
    expect(encounterTextSchemaFor(enc, { characters: ['别人'], items: ['别的'] }).safeParse(valid(enc)).success).toBe(true)
    const { scene: _s, ...noScene } = valid(enc)
    void _s
    expect(encounterTextSchemaFor(enc).safeParse(noScene).success).toBe(false)
  })

  it('rememberEncounter：环境、称呼、货物名写进去重缓存；场景传给抢夺的对手', () => {
    const g = at('lianti', 's')
    const { encounter } = createEncounter(g, { who: 'normal' })
    const enc = { ...encounter, female: false }
    // 离线文字：没有场景，只记称呼和货物名
    const off = rememberEncounter(g, enc)
    expect(off.recent.scenes).toEqual([])
    expect(off.recent.characters).toEqual([enc.text.nick])
    expect(off.recent.items).toEqual(enc.goods.map((x) => x.data.name))
    const ai = applyEncounterText(enc, encounterTextSchemaFor(enc).parse(valid(enc)))
    const on = rememberEncounter(off, ai)
    expect(on.recent.scenes).toEqual(['渡口栈桥下｜夕照'])
    expect(on.recent.characters[0]).toBe('背竹篓的老货郎')
    expect(encounterOpponent(ai)).toMatchObject({ scene: '渡口栈桥下', mood: '夕照' })
    // 下一次提示词带上缓存
    expect(encounterPromptVars(on, ai).recent).toContain('背竹篓的老货郎')
  })

  it('来人和货物的出处：普通行商按主角境界，神秘商人按货物境界；没有地图时用通用说法', () => {
    const g = at('lianti', 's')
    expect(merchantRealmOf(createEncounter(g, { who: 'normal' }).encounter)).toBe('lianti')
    const mystic = createEncounter(g, { who: 'mystic' }).encounter
    expect(merchantRealmOf(mystic)).toBe(nextMajorRealmId('lianti'))
    const vars = encounterPromptVars(g, mystic)
    expect(vars.merchantOrigin).toBe(ORIGIN_UNKNOWN_TEXT)
    expect(vars.goods).toContain(`出自${ORIGIN_UNKNOWN_TEXT}`)
  })

  it('提示词变量齐全', () => {
    const g = at('riyue')
    const { encounter } = createEncounter(g, { who: 'bandit' })
    const vars = encounterPromptVars(g, encounter)
    expect(vars.mapLayer).toBeTruthy()
    expect(vars.currency).toBe('灵石')
    expect(vars.goods.split('\n')).toHaveLength(encounter.goods.length)
    expect(vars.scene).toContain('劫匪')
  })

  it('TRADE 常量和演示页一致', () => {
    expect('who' in TRADE).toBe(false) // 来人改由事件的内容表抽（用户 2026-12-08 定），这里不再留一份
    expect(TRADE.sellRatio).toBe(0.5)
  })
})
