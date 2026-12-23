import { describe, expect, it } from 'vitest'
import { newGame, type GameState } from '../../game'
import { parsePrompt, renderPrompt } from '../../prompts'
import { createMapSkeleton, geoMapOf } from '../map'
import { getRealm, requiredCultivation, vergeLine, type RealmState } from '../realm'
import type { Person } from '../social/types'
import { marketCellIds } from '../trade'
import actMd from './prompts/act.md?raw'
import { ACT_INPUT_MAX, ACT_INTENTS, actPromptVars, actSchema, resolveAct } from './act'

const base = newGame('act')
const at = (realm: Partial<RealmState>): GameState => ({ ...base, realm: { ...base.realm, ...realm } })
/** 某境界最后一个小境界、修为圆满 */
const full = (realmId: string, stage: number): GameState => {
  const realm: RealmState = { realmId, stage, cultivation: 0, ...(realmId === 'dao' ? { daoSteps: stage + 1 } : {}) }
  return { ...base, realm: { ...realm, cultivation: requiredCultivation(realm) } }
}
const lastStage = (realmId: string) => getRealm(realmId)!.stages.length - 1

const narration = '你在溪边坐下，看水面浮着几片落叶，远处传来樵夫的歌声，一时竟忘了赶路。'

describe('actSchema', () => {
  it('story 带叙事通过，首尾空白去掉', () => {
    expect(actSchema.parse({ intent: 'story', narration: `  ${narration}  ` }).narration).toBe(narration)
  })

  it('现有功能的几类可以不带叙事，打坐可带年数', () => {
    for (const intent of ACT_INTENTS.filter((i) => i !== 'story')) expect(actSchema.safeParse({ intent }).success).toBe(true)
    expect(actSchema.parse({ intent: 'meditate', years: 10 }).years).toBe(10)
  })

  it('story 没写叙事不通过，报中文', () => {
    const r = actSchema.safeParse({ intent: 'story' })
    expect(r.success).toBe(false)
    expect(r.error!.issues[0]).toMatchObject({ path: ['narration'], message: 'intent 为 story 时必须写 narration' })
  })

  it.each([
    ['太短', '你坐下了。'],
    ['太长', '风'.repeat(301)],
    ['含半角数字', `${narration}过了3天。`],
    ['含全角数字', `${narration}过了３天。`],
    ['含花括号', `${narration}{ta}`],
  ])('叙事%s不通过', (_, text) => {
    expect(actSchema.safeParse({ intent: 'story', narration: text }).success).toBe(false)
  })

  it('叙事长度边界 20 和 300 通过', () => {
    expect(actSchema.safeParse({ intent: 'story', narration: '风'.repeat(20) }).success).toBe(true)
    expect(actSchema.safeParse({ intent: 'story', narration: '风'.repeat(300) }).success).toBe(true)
  })

  it('类别不在表里、年数不是正整数不通过', () => {
    expect(actSchema.safeParse({ intent: 'fly', narration }).success).toBe(false)
    // 不是 story 时顺手写了空的或不合格的 narration，不计较
    for (const text of ['', '好。', `${narration}过了3天。`]) expect(actSchema.safeParse({ intent: 'meditate', narration: text }).success).toBe(true)
    for (const years of [0, -1, 1.5, '10']) expect(actSchema.safeParse({ intent: 'meditate', years }).success).toBe(false)
  })
})

describe('resolveAct', () => {
  it('story 原样给叙事；游历给提议', () => {
    expect(resolveAct(base, { intent: 'story', narration })).toEqual({ kind: 'story', narration })
    expect(resolveAct(base, { intent: 'wander' })).toEqual({ kind: 'proposal', action: 'wander', text: '在附近游历一番？' })
  })

  it('打坐：年数缺省 1', () => {
    expect(resolveAct(base, { intent: 'meditate' })).toEqual({ kind: 'proposal', action: 'meditate', years: 1, text: '闭关打坐 1 年？' })
    expect(resolveAct(base, { intent: 'meditate', years: 10 })).toMatchObject({ years: 10, text: '闭关打坐 10 年？' })
  })

  it('打坐：超过寿元所剩就截到所剩', () => {
    // 炼体寿元 150，开局 16 岁
    expect(resolveAct(base, { intent: 'meditate', years: 1000 })).toMatchObject({ years: 134, text: '闭关打坐 134 年？' })
  })

  it('打坐：截成 0 年、打坐不涨修为、临破、圆满都做不了', () => {
    const old: GameState = { ...base, time: { ...base.time, birthYear: base.time.year - 150 } }
    expect(resolveAct(old, { intent: 'meditate', years: 5 })).toMatchObject({ kind: 'refused', reason: '时日无多，已无法再闭关' })
    expect(resolveAct(at({ realmId: 'lunhui' }), { intent: 'meditate' })).toMatchObject({ kind: 'refused', reason: '此境界无法靠打坐增加修为' })
    expect(resolveAct(at({ cultivation: vergeLine(base.realm) }), { intent: 'meditate' })).toMatchObject({
      kind: 'refused',
      reason: '已达临破，打坐无法再精进，需在外历练补足修为',
    })
    expect(resolveAct(full('lianti', lastStage('lianti')), { intent: 'meditate' })).toMatchObject({ kind: 'refused', reason: '修为已圆满，等待突破' })
  })

  it('突破：没圆满做不了', () => {
    expect(resolveAct(base, { intent: 'breakthrough' })).toEqual({ kind: 'refused', reason: '修为尚未圆满，还不能突破' })
  })

  it('突破：圆满时提议写明失败后果', () => {
    expect(resolveAct(full('lianti', lastStage('lianti')), { intent: 'breakthrough' })).toEqual({
      kind: 'proposal',
      action: 'breakthrough',
      text: '尝试突破？若不成，境界会跌落，修为清零',
    })
    expect(resolveAct(full('dao', 8), { intent: 'breakthrough' })).toMatchObject({ text: '尝试突破？若不成，身死道消，回到神境初期' })
  })

  it('突破：最高境界做不了', () => {
    expect(resolveAct(full('chuangshi', lastStage('chuangshi')), { intent: 'breakthrough' })).toEqual({ kind: 'refused', reason: '已是最高境界' })
  })

  it('市集：此地有才提议', () => {
    const game = createMapSkeleton(base)
    const ids = marketCellIds(game)
    const moveTo = (cellId: string): GameState => ({ ...game, map: { ...game.map!, locationCellId: cellId } })
    expect(resolveAct(moveTo([...ids][0]!), { intent: 'market' })).toEqual({ kind: 'proposal', action: 'market', text: '去逛市集？' })
    const other = geoMapOf(game)!.leaves.find((c) => !ids.has(c.id))!.id
    expect(resolveAct(moveTo(other), { intent: 'market' })).toEqual({ kind: 'refused', reason: '此地没有市集' })
  })

  it('坐化后什么都做不了，任何一类都不改 game', () => {
    expect(resolveAct({ ...base, status: 'dead' }, { intent: 'story', narration })).toEqual({ kind: 'refused', reason: '已坐化' })
    const game = createMapSkeleton(base)
    const before = JSON.stringify(game)
    for (const intent of ACT_INTENTS) resolveAct(game, { intent, narration, years: 3 })
    expect(JSON.stringify(game)).toBe(before)
  })
})

describe('act.md 与提示词变量', () => {
  const { meta, body } = parsePrompt(actMd)

  it('frontmatter', () => {
    expect(meta).toMatchObject({ model: 'fast', temperature: 0.8, output: 'actSchema' })
    expect(meta.description).toContain('Claude 起草，待作者修改')
  })

  it('变量全部能填上', () => {
    const game = createMapSkeleton(base)
    const r = renderPrompt(body, actPromptVars(game, '在溪边坐一会儿', '你走到溪边。'))
    expect(r.missing).toEqual([])
    expect(r.text).not.toContain('{{')
    expect(r.text).toContain('在溪边坐一会儿')
    expect(r.text).toContain('你走到溪边。')
    expect(r.text).toContain('独自一人')
  })

  it('没有地图、没有经过也能填上；圆满时注明可以突破', () => {
    const vars = actPromptVars(full('lianti', lastStage('lianti')), '走走', '  ')
    expect(renderPrompt(body, vars).missing).toEqual([])
    expect(vars.story).toBe('（无）')
    expect(vars.market).toBe('此地没有市集')
    expect(vars.breakthrough).toBe('修为已圆满，可以尝试突破')
  })

  it('同行者写名字和身份', () => {
    const person = { id: 'p-1', name: '沈青', title: '镖局趟子手', companionSince: 0 } as Person
    const game: GameState = { ...base, social: { nextId: 2, people: [person] } }
    expect(actPromptVars(game, '走走', '').companions).toBe('沈青（镖局趟子手）')
  })

  it('玩家输入上限', () => {
    expect(ACT_INPUT_MAX).toBe(100)
  })
})
