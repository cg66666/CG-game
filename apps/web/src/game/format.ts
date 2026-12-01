import { REALM_NUMBERS, ageOf, type GameState } from '@cg-game/engine'

/** 寿元文字：「100」或「无限」 */
export function lifespanText(game: GameState): string {
  const n = REALM_NUMBERS[game.realm.realmId]?.lifespan
  return n === null || n === undefined ? '无限' : formatNumber(n)
}

/** 年龄 / 寿元，如「16 岁 / 寿元 100」「3000 岁 / 寿元无限」 */
export function ageLifespanText(game: GameState): string {
  const age = `${formatNumber(ageOf(game.time))} 岁`
  const life = lifespanText(game)
  return life === '无限' ? `${age} / 寿元无限` : `${age} / 寿元 ${life}`
}

export function formatNumber(n: number): string {
  return n.toLocaleString('zh-CN', { maximumFractionDigits: 0 })
}
