import { describe, expect, it } from 'vitest'
import { newGame, type GameState } from '../../game'
import type { RealmState } from '../realm'
import { ORIGIN_UNKNOWN_TEXT, createMapSkeleton, locationChain, originPromptText, placePromptText, realmRegionText, regionForRealm, scaleName } from '.'

const realmAt = (realmId: string): RealmState => ({ realmId, stage: 0, cultivation: 0 })
const startAt = (realmId: string, seed = 'origin-seed'): GameState => createMapSkeleton({ ...newGame(seed), realm: realmAt(realmId) })
/** 祖先链上第 level 级区域的名字 */
const nameAt = (g: GameState, level: number) => locationChain(g).find((x) => x.region.level === level)!.region.name

describe('regionForRealm：按境界关联地域', () => {
  it('同境界 → 最低一级可见区域；高一级 → 上一级；高两级 → 再上一级', () => {
    const g = startAt('lianti') // 可见 1–3 级
    expect(regionForRealm(g, 'lianti')).toEqual({ name: nameAt(g, 1), scaleName: scaleName(1), level: 1, beyond: false })
    expect(regionForRealm(g, 'xingchen')).toMatchObject({ level: 2, name: nameAt(g, 2), beyond: false })
    expect(regionForRealm(g, 'riyue')).toMatchObject({ level: 3, name: nameAt(g, 3), beyond: false })
  })

  it('过渡境界不升级：天人境和日月境关联同一级', () => {
    const g = startAt('lianti')
    expect(regionForRealm(g, 'tianren')).toMatchObject({ level: 3, beyond: false })
    const h = startAt('riyue') // 可见 3–5 级
    expect(regionForRealm(h, 'tianren')).toMatchObject({ level: 3, beyond: false })
    expect(regionForRealm(h, 'rongtian')).toMatchObject({ level: 4, beyond: false })
  })

  it('超出可见的三级：取最高一级并标 beyond，提示词写成更遥远、尚不知晓的地方', () => {
    const g = startAt('lianti')
    const r = regionForRealm(g, 'rongtian')!
    expect(r).toMatchObject({ level: 3, name: nameAt(g, 3), beyond: true })
    expect(realmRegionText(r)).toBe(`比${nameAt(g, 3)}（${scaleName(3)}）更遥远、主角尚不知晓的地方`)
    expect(regionForRealm(g, 'chuangshi')).toMatchObject({ level: 3, beyond: true })
  })

  it('低于最低一级：取最低一级', () => {
    const g = startAt('riyue')
    expect(regionForRealm(g, 'lianti')).toMatchObject({ level: 3, beyond: false })
    expect(regionForRealm(g, 'xingchen')).toMatchObject({ level: 3, beyond: false })
  })

  it('没有地图的旧存档：返回 null，提示词用通用说法', () => {
    const g = newGame('no-map')
    expect(regionForRealm(g, 'lianti')).toBeNull()
    expect(originPromptText(g, 'lianti')).toBe(ORIGIN_UNKNOWN_TEXT)
    expect(placePromptText(g)).toBe(ORIGIN_UNKNOWN_TEXT)
    expect(realmRegionText(null)).toBe(ORIGIN_UNKNOWN_TEXT)
  })

  it('originPromptText / placePromptText：写成一句地域文字', () => {
    const g = startAt('lianti')
    expect(originPromptText(g, 'xingchen')).toBe(`${nameAt(g, 2)}（${scaleName(2)}）`)
    expect(originPromptText(g, undefined)).toBe(ORIGIN_UNKNOWN_TEXT)
    const here = locationChain(g)[0]!
    expect(placePromptText(g)).toBe(`${here.cell.name}（${here.cell.terrain}），属${here.region.name}（${scaleName(here.region.level)}）`)
    const other = here.region.cells.find((c) => c.id !== here.cell.id)!
    expect(placePromptText(g, other.id)).toContain(other.name)
    expect(placePromptText(g, 'no-such-cell')).toContain(here.cell.name)
  })
})
