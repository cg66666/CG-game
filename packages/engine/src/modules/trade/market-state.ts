// 市集的存档形状与校验。单独成文件、只有类型导入：game/index.ts 读档时要用，避免循环依赖。
import type { TradeEncounter } from './index'

/** 最近一次逛的市集（只留一处）：同一年里反复进出是同一场 */
export interface MarketVisit {
  /** 市集所在的地点 id */
  cellId: string
  /** 哪一年逛的；年份、境界、地点任一变了就换一场新的 */
  year: number
  realmId: string
  /** 铺子：货单、讨价修正、文字都在里面（who = 'market'） */
  encounter: TradeEncounter
  /** 今年这里有没有拍卖会：没有 / 正要开拍 / 已经拍过（或去过了） */
  auction: 'none' | 'open' | 'done'
  /** 进场时的货物件数（少于它说明买过了）；没有按没买过算 */
  stock?: number
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 读档校验：形状不对就丢掉（下次进市集重新生成） */
export function validMarket(v: unknown): MarketVisit | undefined {
  if (!isObject(v) || typeof v.cellId !== 'string' || typeof v.year !== 'number' || typeof v.realmId !== 'string') return undefined
  if (v.auction !== 'none' && v.auction !== 'open' && v.auction !== 'done') return undefined
  const e = v.encounter
  if (!isObject(e) || e.who !== 'market' || !Array.isArray(e.goods) || !isObject(e.text) || !isObject(e.shop)) return undefined
  if (!isObject(e.buyMods) || !isObject(e.sellMods)) return undefined
  if (![e.buyTried, e.sellTried, e.refusedBuy, e.refusedSell].every(Array.isArray)) return undefined
  if (v.stock !== undefined && typeof v.stock !== 'number') return undefined
  return v as unknown as MarketVisit
}
