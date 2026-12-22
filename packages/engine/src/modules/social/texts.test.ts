import { describe, expect, it } from 'vitest'
import { newGame, type GameState } from '../../game'
import { extractVars, parsePrompt } from '../../prompts'
import { OFFLINE_CHOICES, OFFLINE_FIGHTS, FEMALE_NAMES, MALE_NAMES, OFFLINE_TIERS } from './offline'
import { socialPromptFingerprint } from './sync'
import { applyMeetingText, attitudeText, meetingPromptFile, meetingPromptVars, meetingSchemaFor, offlineMeetingText } from './texts'
import type { Meeting, MeetingKind, Person } from './types'
import reunionMd from './prompts/reunion.md?raw'
import strangerMd from './prompts/stranger.md?raw'

const PROMPTS = { 'stranger.md': strangerMd, 'reunion.md': reunionMd }
const KINDS: MeetingKind[] = ['choice', 'pass', 'nod', 'fight', 'reunion']
const REALM_IDS = ['lianti', 'riyue', 'huatian', 'shen']
const game: GameState = newGame('social-texts')

function person(female: boolean, realmId: string, extra: Partial<Person> = {}): Person {
  const realm = { realmId, stage: 0, cultivation: 0 }
  return {
    id: '', name: '', title: '', personality: '', look: '', abilities: [], female, talent: 1, realm,
    bornYear: -30, favor: 0, metYear: 0, updatedYear: 0, seen: { year: 0, realm }, home: { regionIds: [], placeText: '' }, deeds: [],
    ...extra,
  }
}

function meeting(kind: MeetingKind, female: boolean, realmId = 'lianti', opts: { favor?: number; watchWin?: boolean; progressed?: boolean } = {}): Omit<Meeting, 'text' | 'source'> {
  const known = kind === 'reunion' ? { id: 'p-1', name: '周大山', title: '趟子手', personality: '话不多', look: '粗布短打', abilities: ['长拳'], favor: opts.favor ?? 5 } : {}
  const p = person(female, realmId, known)
  return {
    kind,
    person: p,
    playerRealmId: 'lianti',
    ...(kind === 'fight' ? { fight: { foeRealm: p.realm, watchWin: opts.watchWin ?? true } } : {}),
    ...(kind === 'reunion' ? { reunion: { years: 30, realmBefore: p.realm, realmNow: opts.progressed ? { ...p.realm, stage: 1 } : p.realm } } : {}),
  }
}

/** 离线生成一场相遇 */
function offline(m: Omit<Meeting, 'text' | 'source'>, rng: number): Meeting {
  const out = offlineMeetingText(m, rng)
  return { ...m, person: out.person, text: out.text, source: 'offline' }
}

/** 离线相遇还原成 AI 输出的形状 */
const asOutput = (m: Meeting) =>
  m.kind === 'reunion'
    ? { ...m.text }
    : { ...m.text, name: m.person.name, title: m.person.title, personality: m.person.personality, look: m.person.look, abilities: m.person.abilities }

const issuesOf = (m: Meeting, output: unknown, g = game) => {
  const r = meetingSchemaFor(g, m).safeParse(output)
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'))
}

describe('离线文案', () => {
  it('各种相遇、各档境界、男女、多个种子都能通过校验', () => {
    for (const kind of KINDS) {
      for (const realmId of REALM_IDS) {
        for (const female of [false, true]) {
          for (let seed = 0; seed < 60; seed++) {
            const m = offline(meeting(kind, female, realmId, { favor: seed % 2 ? 20 : -20, watchWin: seed % 3 > 0, progressed: seed % 5 > 1 }), seed * 7919)
            expect(issuesOf(m, asOutput(m)), `${kind} ${realmId} ${female} ${seed} ${JSON.stringify(m.text)}`).toEqual([])
          }
        }
      }
    }
  })

  it('每一套抉择、交战都合规', () => {
    for (const female of [false, true]) {
      const fill = (v: unknown) => JSON.parse(JSON.stringify(v).replaceAll('{ta}', female ? '她' : '他').replaceAll('{title}', '药农')) as never
      for (const c of OFFLINE_CHOICES) {
        const m = offline(meeting('choice', female), 1)
        const out = { ...asOutput(m), narration: fill(c.narration), choice: fill({ prompt: c.prompt, clue: c.clue, options: c.options, reactions: c.reactions }) }
        expect(issuesOf(m, out), c.personality).toEqual([])
      }
      for (const f of OFFLINE_FIGHTS) {
        for (const watchWin of [true, false]) {
          const m = offline(meeting('fight', female, 'lianti', { watchWin }), 1)
          const lines = fill({ ...f.lines, watch: watchWin ? f.lines.watch.win : f.lines.watch.lose })
          expect(issuesOf(m, { ...asOutput(m), narration: fill(f.narration), lines })).toEqual([])
        }
      }
    }
  })

  it('词池数量够用，代词随性别，随机数会推进，熟人不改身份', () => {
    expect(new Set(MALE_NAMES).size).toBeGreaterThanOrEqual(20)
    expect(new Set(FEMALE_NAMES).size).toBeGreaterThanOrEqual(20)
    expect(OFFLINE_TIERS).toHaveLength(4)
    expect(OFFLINE_CHOICES.length).toBeGreaterThanOrEqual(5)
    expect(OFFLINE_FIGHTS.length).toBeGreaterThanOrEqual(2)
    const m = meeting('nod', true)
    const out = offlineMeetingText(m, 42)
    expect(out.rng).not.toBe(42)
    expect(FEMALE_NAMES).toContain(out.person.name)
    expect(offlineMeetingText(m, 42)).toEqual(out)
    const old = meeting('reunion', false)
    expect(offlineMeetingText(old, 3).person).toBe(old.person)
  })
})

describe('AI 输出校验与合并', () => {
  const stranger = offline(meeting('choice', false), 5)
  const fight = offline(meeting('fight', false, 'lianti', { watchWin: true }), 5)
  const good = asOutput(stranger)

  it('缺字段、含数字、代词错、评级单一都被拒', () => {
    expect(issuesOf(stranger, { ...good, name: undefined })).toContain('name')
    expect(issuesOf(stranger, { ...good, choice: undefined })).toContain('choice')
    expect(issuesOf(stranger, { ...good, narration: '走了3里路' })).toContain('narration')
    expect(issuesOf(stranger, { ...good, look: '胜算五成%' })).toContain('look')
    expect(issuesOf(stranger, { ...good, narration: '她向你走来' })).toContain('narration')
    const options = stranger.text.choice!.options.map((o) => ({ ...o, rating: 2 }))
    expect(issuesOf(stranger, { ...good, choice: { ...stranger.text.choice!, options } })).toContain('choice.options')
    expect(issuesOf(fight, { ...asOutput(fight), lines: undefined })).toContain('lines')
    const reunion = offline(meeting('reunion', false), 5)
    expect(issuesOf(reunion, { ...asOutput(reunion), change: undefined })).toContain('change')
    expect(issuesOf(reunion, asOutput(reunion))).toEqual([])
  })

  it('和去重缓存或人脉里的人同名被拒', () => {
    const recent = { ...game, recent: { ...game.recent, characters: [stranger.person.name] } }
    expect(issuesOf(stranger, good, recent)).toContain('name')
    const known = { ...game, social: { nextId: 2, people: [person(false, 'lianti', { id: 'p-1', name: stranger.person.name })] } } as GameState
    expect(issuesOf(stranger, good, known)).toContain('name')
  })

  it('交战输赢写反被拒', () => {
    const base = asOutput(fight)
    const withLine = (k: string, v: string) => ({ ...base, lines: { ...fight.text.lines!, [k]: v } })
    expect(issuesOf(fight, withLine('helpWin', '你被对手打倒在地'))).toContain('lines.helpWin')
    expect(issuesOf(fight, withLine('helpFail', '你们得胜而归'))).toContain('lines.helpFail')
    expect(issuesOf(fight, withLine('betrayWin', '你不敌，只得退开'))).toContain('lines.betrayWin')
    expect(issuesOf(fight, withLine('betrayFail', '他被你打倒'))).toContain('lines.betrayFail')
    expect(issuesOf(fight, withLine('watch', '他落败逃走'))).toContain('lines.watch')
    const lose = offline(meeting('fight', false, 'lianti', { watchWin: false }), 5)
    expect(issuesOf(lose, { ...asOutput(lose), lines: { ...lose.text.lines!, watch: '他胜了这一场' } })).toContain('lines.watch')
  })

  it('合并：生人写入姓名等，熟人身份不动，来源记为 AI', () => {
    const merged = applyMeetingText(stranger, { ...good, name: '白守拙' })
    expect(merged.person.name).toBe('白守拙')
    expect(merged.person.talent).toBe(stranger.person.talent)
    expect(merged.text.choice).toEqual(stranger.text.choice)
    expect(merged.source).toBe('ai')
    const reunion = offline(meeting('reunion', false), 5)
    const after = applyMeetingText(reunion, { ...asOutput(reunion), name: '另一个', change: '他修为精进' })
    expect(after.person).toBe(reunion.person)
    expect(after.text.change).toBe('他修为精进')
  })
})

describe('提示词', () => {
  it('变量与占位符一一对应，且都有值', () => {
    for (const kind of KINDS) {
      const m = offline(meeting(kind, true, 'riyue'), 9)
      const file = meetingPromptFile(m)
      expect(file).toBe(kind === 'reunion' ? 'reunion.md' : 'stranger.md')
      const vars = meetingPromptVars(game, m)
      expect(Object.keys(vars).sort(), kind).toEqual(extractVars(parsePrompt(PROMPTS[file]).body).sort())
      for (const [k, v] of Object.entries(vars)) expect(v, `${kind} ${k}`).toBeTruthy()
    }
  })

  it('frontmatter 标明起草来源和 output', () => {
    expect(parsePrompt(strangerMd).meta).toMatchObject({ output: 'strangerTextSchema', model: 'fast' })
    expect(parsePrompt(reunionMd).meta).toMatchObject({ output: 'reunionTextSchema', model: 'fast' })
    for (const md of Object.values(PROMPTS)) expect(parsePrompt(md).meta.description).toContain('Claude 起草，待作者修改')
  })

  it('境界、地图层级数据和提示词保持同步', () => {
    const now = socialPromptFingerprint()
    for (const [file, md] of Object.entries(PROMPTS)) {
      expect(
        parsePrompt(md).meta.synced,
        `境界或地图层级数据改过了：请重读并按需改写 modules/social/prompts/stranger.md 和 reunion.md，再把 ${file} 的 synced 改成 "${now}"`,
      ).toBe(now)
    }
  })

  it('态度描述各段都不含数字', () => {
    const all = [-500, -50, -20, 0, 9, 10, 40, 100, 9999].map(attitudeText)
    for (const t of all) expect(t).not.toMatch(/[0-9０-９%％]/)
    expect(new Set(all).size).toBe(6)
  })
})
