// 按境界关联地域（用户 2026-12-08 定）：物品或人物的境界（品级）越高，出自主角祖先链上越高一级的区域。
// 主角可见的区域级别是 [t, t+1, t+2]（t = mapTierOf(主角大境界序号)）；境界为 R 的东西关联级别 mapTierOf(order(R)) 的那个祖先区域：
// 同境界 → 最低一级可见区域，高一个大境界 → 上一级，高两个 → 再上一级；过渡境界由 mapTierOf 自动处理（不扩地图，也就不升级）。
// 高到超出可见的三级时关联最高一级，并标记 beyond（提示词里写成「来自比该地域更遥远、主角尚不知晓的地方」）；低于最低一级时关联最低一级。
// 环境（场景）关联主角所在的地点和它所属的最低一级区域（placePromptText）。
import type { GameState } from '../../game'
import { getRealm } from '../realm'
import { hydrateMap, mapTierOf, scaleName, type GeoCell, type GeoRegion } from './tree'

/** 某个境界关联的地域 */
export interface RealmRegion {
  /** 区域名，如「清河乡」 */
  name: string
  /** 级别名，如「乡野」 */
  scaleName: string
  /** 区域级别（MAP_SCALES 的下标） */
  level: number
  /** 境界高到超出可见的三级：name 是可见的最高一级，东西其实来自比它更遥远、主角尚不知晓的地方 */
  beyond: boolean
}

/** 读档后的当前位置（不依赖 map/index，免得循环引用）；没有地图或地图坏了返回 null */
function hereCell(game: GameState): GeoCell | null {
  if (!game.map) return null
  try {
    return hydrateMap(game.map, game.seed).cellById.get(game.map.locationCellId) ?? null
  } catch {
    return null
  }
}

/** 从最低一级到最高一级的祖先区域 */
function regionChain(cell: GeoCell): GeoRegion[] {
  const chain: GeoRegion[] = []
  for (let r: GeoRegion | undefined = cell.region; r; r = r.parentCell?.region) chain.push(r)
  return chain
}

const toRealmRegion = (r: GeoRegion, beyond: boolean): RealmRegion => ({ name: r.name, scaleName: scaleName(r.level), level: r.level, beyond })

/**
 * 境界为 realmId 的物品或人物关联的地域：主角当前位置的祖先链上、级别为 mapTierOf(order(realmId)) 的区域。
 * 低于最低一级取最低一级；高于最高一级取最高一级并标 beyond。没有地图（旧存档还没「天地初开」）返回 null；不认识的 realmId 按第一个大境界算。
 */
export function regionForRealm(game: GameState, realmId: string): RealmRegion | null {
  const cell = hereCell(game)
  if (!cell) return null
  const chain = regionChain(cell)
  const low = chain[0]!
  const top = chain[chain.length - 1]!
  const target = mapTierOf(getRealm(realmId)?.order ?? 1)
  if (target <= low.level) return toRealmRegion(low, false)
  if (target > top.level) return toRealmRegion(top, true)
  return toRealmRegion(chain.find((r) => r.level === target) ?? top, false)
}

/** 没有地图时的说法 */
export const ORIGIN_UNKNOWN_TEXT = '主角所在的这一带'

/** 地域写成提示词里的一句：「清河乡（乡野）」；beyond 时写「比天南州（州府）更遥远、主角尚不知晓的地方」 */
export function realmRegionText(r: RealmRegion | null): string {
  if (!r) return ORIGIN_UNKNOWN_TEXT
  const where = `${r.name}（${r.scaleName}）`
  return r.beyond ? `比${where}更遥远、主角尚不知晓的地方` : where
}

/** 境界为 realmId 的东西出自哪里，直接给提示词用 */
export function originPromptText(game: GameState, realmId: string | undefined): string {
  return realmId ? realmRegionText(regionForRealm(game, realmId)) : ORIGIN_UNKNOWN_TEXT
}

/**
 * 环境的地域：地点和它所属的最低一级区域，如「柳家湾（村落），属清河乡（乡野）」。
 * cellId 指定地点（机缘的发生地）；不传或找不到就用主角当前所在的地点；没有地图返回 ORIGIN_UNKNOWN_TEXT。
 */
export function placePromptText(game: GameState, cellId?: string): string {
  const here = hereCell(game)
  if (!here) return ORIGIN_UNKNOWN_TEXT
  let cell: GeoCell = here
  if (cellId) {
    try {
      cell = hydrateMap(game.map!, game.seed).cellById.get(cellId) ?? here
    } catch {
      cell = here
    }
  }
  const place = cell.terrain ? `${cell.name}（${cell.terrain}）` : cell.name
  return `${place}，属${cell.region.name}（${scaleName(cell.region.level)}）`
}
