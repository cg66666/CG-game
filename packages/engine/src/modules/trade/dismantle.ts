// 分解：行囊里的实物（含功法典籍，失效的也行）随时可拆成钱财，消耗品不能拆；拆了即毁，不耗时。
import type { ActionResult, GameState, Item } from '../../game'
import { itemValue } from './value'
import { currencyOf, formatPrice, receive, sig3Big } from './money'

export const DISMANTLE = {
  /** 拆解得钱 = 估值 × 20%【草稿】（卖给商人是 50%，所以拆比卖少） */
  ratio: 0.2,
}

/** 能不能拆：实物（artifact，含功法典籍）可以，消耗品不行 */
export function canDismantle(item: Item): boolean {
  return item.category === 'artifact'
}

/** 拆解可得：估值 × 比例，取 3 位有效数字，至少 1 两；货币按物品品级的通行货币 */
export function dismantleValue(item: Item): { price: bigint; currency: number } {
  const pct = BigInt(Math.round(DISMANTLE.ratio * 100))
  const p = sig3Big((itemValue(item) * pct) / 100n)
  return { price: p > 0n ? p : 1n, currency: currencyOf(item.grade) }
}

/** 拆解一件物品：移除出行囊，得钱进钱包，记一条事件 */
export function dismantleItem(game: GameState, itemId: string): ActionResult {
  if (game.status === 'dead') throw new Error('主角已坐化，无法继续操作')
  const item = game.inventory.find((i) => i.id === itemId)
  if (!item) throw new Error('行囊里没有这件物品')
  if (!canDismantle(item)) throw new Error(`${item.name}是消耗品，不能拆解`)
  const { price, currency } = dismantleValue(item)
  return {
    game: {
      ...game,
      inventory: game.inventory.filter((i) => i.id !== itemId),
      wallet: receive(game.wallet, price, currency),
    },
    events: [{ kind: 'system', text: `拆解${item.name}，得 ${formatPrice(price, currency)}` }],
  }
}
