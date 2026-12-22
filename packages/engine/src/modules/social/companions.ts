// 同行者：谁正在同行、每人能出多少力。
// 战斗模块要引用本文件，所以运行时只引用境界和 data.ts（引用 map / events / combat 会循环依赖）。
import type { GameState } from '../../game'
import type { BattleAlly } from '../combat'
import { basePower } from '../realm'
import { SOCIAL } from './data'
import type { Person } from './types'

/** 活着的同行者 */
export function companionsOf(game: GameState): Person[] {
  return game.social.people.filter((p) => p.companionSince !== undefined && !p.death)
}

/** 同行者在战斗里出的力：每人的战力已乘 SOCIAL.companionPowerRatio */
export function companionAllies(game: GameState): BattleAlly[] {
  return companionsOf(game).map((p) => ({ name: p.name, realm: p.realm, power: basePower(p.realm) * SOCIAL.companionPowerRatio }))
}
