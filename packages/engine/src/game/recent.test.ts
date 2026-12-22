import { describe, expect, it } from 'vitest'
import { RECENT_LIMIT, emptyRecent, isRecentName, itemSchemaAvoiding, itemSchema, newGame, pushRecent, recentPromptText, rememberRecent, sceneEntry, upgradeRecent, upgradeSavedGame } from '.'

describe('去重缓存 recent', () => {
  it('pushRecent：新的放最前、已有的挪到最前、去重、上限 20', () => {
    expect(pushRecent(['甲', '乙', '丙'], ['乙'])).toEqual(['乙', '甲', '丙'])
    expect(pushRecent(['甲'], ['丁', '戊', '丁'])).toEqual(['丁', '戊', '甲'])
    expect(pushRecent(['《青木诀》'], ['青木诀'])).toEqual(['青木诀'])
    expect(pushRecent([], [' ', ''])).toEqual([])
    const many = Array.from({ length: 30 }, (_, i) => `名${i}`)
    const out = pushRecent(many.slice(0, RECENT_LIMIT), ['新'])
    expect(out).toHaveLength(RECENT_LIMIT)
    expect(out[0]).toBe('新')
    expect(out).not.toContain(`名${RECENT_LIMIT - 1}`) // 最旧的被挤掉
  })

  it('rememberRecent：只写给定的类别，没有缓存的先补空', () => {
    const g = newGame('r')
    expect(g.recent).toEqual(emptyRecent())
    const g2 = rememberRecent(g, { characters: ['老货郎'], items: ['赤纹丹', undefined], scenes: [sceneEntry('五谷庙殿角', '香灰未冷')] })
    expect(g2.recent).toEqual({ scenes: ['五谷庙殿角｜香灰未冷'], characters: ['老货郎'], items: ['赤纹丹'] })
    expect(g.recent.items).toEqual([]) // 不改原对象
    const g3 = rememberRecent({ ...g2, recent: undefined as never }, { items: ['玄铁'] })
    expect(g3.recent).toEqual({ scenes: [], characters: [], items: ['玄铁'] })
    expect(sceneEntry('蔓延河畔', ' ')).toBe('蔓延河畔')
  })

  it('recentPromptText：只带指定类别，空类别略过，全空给（无）', () => {
    const r = { scenes: ['河畔｜夕照'], characters: ['甲', '乙'], items: ['丙', '丁'] }
    expect(recentPromptText(r, ['characters', 'items'])).toBe('已出现过，避免重复——人物：甲、乙；物品：丙、丁')
    expect(recentPromptText(r, ['scenes'])).toBe('已出现过，避免重复——环境：河畔｜夕照')
    expect(recentPromptText({ ...r, characters: [] }, ['characters', 'items'])).toBe('已出现过，避免重复——物品：丙、丁')
    expect(recentPromptText(emptyRecent(), ['items'])).toBe('（无）')
    expect(recentPromptText(undefined, ['items'])).toBe('（无）')
  })

  it('isRecentName / itemSchemaAvoiding：与缓存完全相同的物品名校验不通过', () => {
    expect(isRecentName(' 《赤纹丹》', ['赤纹丹'])).toBe(true)
    expect(isRecentName('赤纹丹二', ['赤纹丹'])).toBe(false)
    const item = { name: '赤纹丹', kind: '丹药', description: '一枚赤色丹丸' }
    expect(itemSchemaAvoiding(['赤纹丹']).safeParse(item).success).toBe(false)
    expect(itemSchemaAvoiding(['别的']).safeParse(item).success).toBe(true)
    expect(itemSchemaAvoiding([])).toBe(itemSchema)
  })

  it('旧存档迁移：没有 recent 补空，改坏的整理成合法的', () => {
    const { recent: _r, ...old } = newGame('old')
    void _r
    expect(upgradeSavedGame(old).recent).toEqual(emptyRecent())
    expect(upgradeSavedGame({ ...old, recent: { scenes: ['甲', 3, '甲'], characters: 'x' } }).recent).toEqual({ scenes: ['甲'], characters: [], items: [] })
    expect(upgradeRecent(null)).toEqual(emptyRecent())
  })
})
