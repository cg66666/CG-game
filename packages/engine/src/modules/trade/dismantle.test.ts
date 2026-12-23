import { describe, expect, it } from 'vitest'
import { newGame, type GameState, type PendingItem } from '../../game'
import { grantItem } from '../../game/loot'
import { DISMANTLE, canDismantle, dismantleItem, dismantleValue } from './dismantle'
import { itemValue } from './value'
import { walletTotal } from './money'

const base = (): GameState => ({ ...newGame('s'), realm: { realmId: 'riyue', stage: 0, cultivation: 0 } })
const data = { name: '测试物', kind: '器物', description: '测试用' }

/** 往行囊放一件物品，返回游戏与物品 id */
function withItem(game: GameState, pending: PendingItem, name = data.name): { game: GameState; id: string } {
  const granted = grantItem(game, pending, { ...data, name })
  return { game: granted.game, id: granted.item.id }
}

const artifact: PendingItem = { grade: 'riyue', category: 'artifact', effect: 'attrPower', stage: 0 }
const consumable: PendingItem = { grade: 'lianti', category: 'consumable', effect: 'exp' }
const technique: PendingItem = { grade: 'lianti', category: 'artifact', effect: 'technique', techniqueEffect: 'attrPower', compatibility: 0.5 }

describe('分解', () => {
  it('草稿比例为两成', () => {
    expect(DISMANTLE.ratio).toBe(0.2)
  })

  it('实物可拆，消耗品不可拆', () => {
    const { game, id } = withItem(base(), artifact)
    const { game: g2, id: pid } = withItem(base(), consumable)
    expect(canDismantle(game.inventory.find((i) => i.id === id)!)).toBe(true)
    expect(canDismantle(g2.inventory.find((i) => i.id === pid)!)).toBe(false)
  })

  it('拆得的钱是估值的两成，比卖给商人（五成）少', () => {
    const { game, id } = withItem(base(), artifact)
    const item = game.inventory.find((i) => i.id === id)!
    const { price } = dismantleValue(item)
    const value = itemValue(item)
    expect(price).toBeGreaterThan(0n)
    expect(price).toBeLessThanOrEqual((value * 20n) / 100n)
    expect(price).toBeGreaterThanOrEqual((value * 15n) / 100n)
    expect(price * 2n).toBeLessThan(value)
  })

  it('拆解后物品从行囊移除，钱包总额增加拆得的钱', () => {
    const { game, id } = withItem(base(), artifact)
    const { price } = dismantleValue(game.inventory.find((i) => i.id === id)!)
    const r = dismantleItem(game, id)
    expect(r.game.inventory.find((i) => i.id === id)).toBeUndefined()
    expect(walletTotal(r.game.wallet) - walletTotal(game.wallet)).toBe(price)
    expect(r.events[0]!.kind).toBe('system')
    expect(r.events[0]!.text).toMatch(/^拆解测试物，得 /)
  })

  it('功法典籍可拆', () => {
    const { game, id } = withItem(base(), technique, '测试功法')
    const r = dismantleItem(game, id)
    expect(r.game.inventory.find((i) => i.id === id)).toBeUndefined()
  })

  it('消耗品被拒，物品仍在', () => {
    const { game, id } = withItem(base(), consumable, '测试丹')
    expect(() => dismantleItem(game, id)).toThrow('测试丹是消耗品，不能拆解')
    expect(game.inventory.some((i) => i.id === id)).toBe(true)
  })

  it('找不到物品报错', () => {
    expect(() => dismantleItem(base(), 'no-such-id')).toThrow('行囊里没有这件物品')
  })

  it('坐化后报错', () => {
    const { game, id } = withItem(base(), artifact)
    expect(() => dismantleItem({ ...game, status: 'dead' }, id)).toThrow('主角已坐化，无法继续操作')
  })

  it('最低 1 两', () => {
    const { game, id } = withItem(base(), artifact)
    const item = { ...game.inventory.find((i) => i.id === id)!, priceRoll: [0, 0] as [number, number] }
    // 估值极小时也不低于 1 两
    const tiny = { ...item, grade: 'lianti', category: 'artifact' as const, effect: 'attrPower' as const, stage: 0 }
    expect(dismantleValue(tiny).price).toBeGreaterThanOrEqual(1n)
  })
})
