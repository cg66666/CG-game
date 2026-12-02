import { describe, expect, it } from 'vitest'
import * as legacy from './attributes'
import * as game from '.'
import * as realm from '../modules/realm'

// 属性与战力的单测在 modules/realm/attributes.test.ts；这里只检查旧路径（game/attributes）还能用。
describe('旧路径 game/attributes 转导出', () => {
  it('从旧路径和 game 入口都能拿到境界模块里的属性函数（同一个）', () => {
    for (const name of ['ATTRIBUTES', 'ATTRIBUTE_NUMBERS', 'LUCK', 'basePower', 'combatPower', 'enemyPower', 'playerAttributes', 'winChanceByPower'] as const) {
      expect(legacy[name], name).toBe(realm[name])
      expect(game[name], name).toBe(realm[name])
    }
  })
})
