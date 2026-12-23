import { describe, expect, it } from 'vitest'
import { newGame, type GameState } from '../../game'
import { extractVars, parsePrompt } from '../../prompts'
import { OFFLINE_CHOICES, OFFLINE_FIGHTS, FEMALE_NAMES, MALE_NAMES, OFFLINE_TIERS } from './offline'
import { socialPromptFingerprint } from './sync'
import { applyMeetingText, attitudeText, meetingPromptFile, meetingPromptVars, meetingSchemaFor, offlineMeetingText } from './texts'
import type { Meeting, MeetingKind, Person } from './types'
import clashMd from './prompts/clash.md?raw'
import feudMd from './prompts/feud.md?raw'
import reunionMd from './prompts/reunion.md?raw'
import strangerMd from './prompts/stranger.md?raw'

const PROMPTS = { 'stranger.md': strangerMd, 'reunion.md': reunionMd, 'clash.md': clashMd, 'feud.md': feudMd }
const STRANGERS: MeetingKind[] = ['choice', 'pass', 'nod', 'fight']
const KNOWN: MeetingKind[] = ['reunion', 'discuss', 'gift', 'trade', 'clash', 'provoke', 'ambush']
const KINDS: MeetingKind[] = [...STRANGERS, ...KNOWN]
const PROMPT_OF: Record<MeetingKind, keyof typeof PROMPTS> = {
  choice: 'stranger.md', pass: 'stranger.md', nod: 'stranger.md', fight: 'stranger.md',
  reunion: 'reunion.md', discuss: 'reunion.md', gift: 'reunion.md', trade: 'reunion.md',
  clash: 'clash.md', provoke: 'feud.md', ambush: 'feud.md',
}
const GIFTS: NonNullable<Meeting['gift']>[] = [
  { grade: 'riyue', category: 'consumable', effect: 'exp' },
  { grade: 'riyue', category: 'artifact', effect: 'combatWin', stage: 0 },
  { grade: 'riyue', category: 'artifact', effect: 'technique', techniqueEffect: 'combatWin', compatibility: 0.5, stage: 0 },
]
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

interface Opts {
  favor?: number
  watchWin?: boolean
  watchDeath?: boolean
  progressed?: boolean
  gift?: number
}

function meeting(kind: MeetingKind, female: boolean, realmId = 'lianti', opts: Opts = {}): Omit<Meeting, 'text' | 'source'> {
  const isKnown = KNOWN.includes(kind)
  const known = isKnown ?{ id: 'p-1', name: '周大山', title: '趟子手', personality: '话不多', look: '粗布短打', abilities: ['长拳'], favor: opts.favor ?? 5 } : {}
  const p = person(female, realmId, known)
  return {
    kind,
    person: p,
    playerRealmId: 'lianti',
    favor: isKnown ? opts.favor ?? 5 : 0,
    ...(kind === 'fight' || kind === 'clash'
      ? { fight: { foeRealm: p.realm, watchWin: opts.watchWin ?? true, ...(kind === 'clash' ? { watchDeath: opts.watchDeath ?? false } : {}) } }
      : {}),
    ...(isKnown ? { reunion: { years: 30, realmBefore: p.realm, realmNow: opts.progressed ? { ...p.realm, stage: 1 } : p.realm } } : {}),
    ...(kind === 'gift' ? { gift: GIFTS[opts.gift ?? 0]! } : {}),
  }
}

/** 离线生成一场相遇 */
function offline(m: Omit<Meeting, 'text' | 'source'>, rng: number): Meeting {
  const out = offlineMeetingText(m, rng)
  return { ...m, person: out.person, text: out.text, source: 'offline' }
}

/** 离线相遇还原成 AI 输出的形状 */
const asOutput = (m: Meeting) =>
  KNOWN.includes(m.kind)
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
            const opts: Opts = {
              favor: [20, -20, -70, 90][seed % 4]!,
              watchWin: seed % 3 > 0,
              watchDeath: seed % 2 === 0,
              progressed: seed % 5 > 1,
              gift: seed % 3,
            }
            const m = offline(meeting(kind, female, realmId, opts), seed * 7919)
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

describe('熟人相遇的校验与合并', () => {
  const made = (kind: MeetingKind, opts: Opts = {}) => offline(meeting(kind, false, 'riyue', opts), 3)
  const withLine = (m: Meeting, k: string, v: string) => ({ ...m.text, lines: { ...m.text.lines!, [k]: v } })
  const withFeud = (m: Meeting, k: string, v: string) => ({ ...m.text, feud: { ...m.text.feud!, [k]: v } })

  it('缺字段、含数字、代词错被拒', () => {
    expect(issuesOf(made('gift'), { ...made('gift').text, gift: undefined })).toContain('gift')
    expect(issuesOf(made('clash'), { ...made('clash').text, lines: undefined })).toContain('lines')
    for (const kind of ['provoke', 'ambush'] as const) {
      expect(issuesOf(made(kind), { ...made(kind).text, feud: undefined })).toContain('feud')
    }
    expect(issuesOf(made('discuss'), { ...made('discuss').text, narration: '长进了3成' })).toContain('narration')
    expect(issuesOf(made('discuss'), { ...made('discuss').text, narration: '她与你论道' })).toContain('narration')
    expect(issuesOf(made('trade'), made('trade').text)).toEqual([])
    expect(made('trade').text.change).toBeUndefined()
  })

  it('赠物和去重缓存里的物品同名被拒', () => {
    const m = made('gift')
    const g = { ...game, recent: { ...game.recent, items: [m.text.gift!.name] } }
    expect(issuesOf(m, m.text, g)).toContain('gift.name')
    expect(issuesOf(m, { ...m.text, gift: { ...m.text.gift!, kind: '丹' } })).toContain('gift.kind')
  })

  it('熟人交战：该死没写死、不该死写死、写成结识都被拒', () => {
    const dies = made('clash', { watchWin: false, watchDeath: true })
    expect(issuesOf(dies, withLine(dies, 'watch', '他负伤逃走了'))).toContain('lines.watch')
    expect(issuesOf(dies, withLine(dies, 'watch', '他险些丧命，总算逃脱'))).toContain('lines.watch')
    expect(issuesOf(dies, withLine(dies, 'watch', '他被一击穿心，当场毙命'))).toEqual([])
    const lives = made('clash', { watchWin: false })
    expect(issuesOf(lives, withLine(lives, 'watch', '他力竭身亡'))).toContain('lines.watch')
    expect(issuesOf(lives, withLine(lives, 'watch', '他险些丧命，拖着伤逃走了'))).toEqual([])
    expect(issuesOf(lives, withLine(lives, 'watch', '周大山取胜而归'))).toContain('lines.watch')
    expect(issuesOf(lives, withLine(lives, 'helpWin', '他向你报上姓名，愿与你结识'))).toContain('lines.helpWin')
    expect(issuesOf(lives, withLine(lives, 'spare', '你放他走，他却气绝于地'))).toContain('lines.spare')
  })

  it('挑衅与偷袭：胜负写反被拒', () => {
    for (const kind of ['provoke', 'ambush'] as const) {
      const m = made(kind)
      expect(issuesOf(m, withFeud(m, 'win', '你不敌，只得退开'))).toContain('feud.win')
      expect(issuesOf(m, withFeud(m, 'win', '他倒在地上，已经断气'))).toContain('feud.win')
      expect(issuesOf(m, withFeud(m, 'lose', '你赢了这一场'))).toContain('feud.lose')
      expect(issuesOf(m, withFeud(m, 'lose', '周大山被你打倒'))).toContain('feud.lose')
      expect(issuesOf(m, withFeud(m, 'escape', '你得胜而去'))).toContain('feud.escape')
      expect(issuesOf(m, withFeud(m, 'spare', '你收手时他已身亡'))).toContain('feud.spare')
    }
  })

  it('合并：熟人身份不动，各类只写自己的字段', () => {
    for (const kind of KNOWN) {
      const m = made(kind)
      const after = applyMeetingText(m, { ...m.text, narration: '故人来了', name: '另一个' })
      expect(after.person, kind).toBe(m.person)
      expect(after.text, kind).toEqual({ ...m.text, narration: '故人来了' })
      expect(after.source).toBe('ai')
    }
  })

  it('仇人被相助时的离线文字不写热络', () => {
    const foe = made('clash', { favor: -80 })
    const friend = made('clash', { favor: 40 })
    expect(foe.text.lines!.helpWin).not.toBe(friend.text.lines!.helpWin)
    expect(foe.text.narration).toContain('结怨')
  })
})

describe('提示词', () => {
  it('变量与占位符一一对应，且都有值', () => {
    for (const kind of KINDS) {
      const m = offline(meeting(kind, true, 'riyue'), 9)
      const file = meetingPromptFile(m)
      expect(file).toBe(PROMPT_OF[kind])
      // 买卖与置换不调这里的 AI，不用填变量
      if (kind === 'trade') continue
      const vars = meetingPromptVars(game, m)
      expect(Object.keys(vars).sort(), kind).toEqual(extractVars(parsePrompt(PROMPTS[file]).body).sort())
      for (const [k, v] of Object.entries(vars)) expect(v, `${kind} ${k}`).toBeTruthy()
    }
  })

  it('frontmatter 标明起草来源和 output', () => {
    expect(parsePrompt(strangerMd).meta).toMatchObject({ output: 'strangerTextSchema', model: 'fast' })
    expect(parsePrompt(reunionMd).meta).toMatchObject({ output: 'reunionTextSchema', model: 'fast' })
    expect(parsePrompt(clashMd).meta).toMatchObject({ output: 'clashTextSchema', model: 'fast' })
    expect(parsePrompt(feudMd).meta).toMatchObject({ output: 'feudTextSchema', model: 'fast' })
    for (const md of Object.values(PROMPTS)) expect(parsePrompt(md).meta.description).toContain('Claude 起草，待作者修改')
  })

  it('境界、地图层级数据和提示词保持同步', () => {
    const now = socialPromptFingerprint()
    for (const [file, md] of Object.entries(PROMPTS)) {
      expect(
        parsePrompt(md).meta.synced,
        `境界或地图层级数据改过了：请重读并按需改写 modules/social/prompts/ 下的 stranger.md、reunion.md、clash.md、feud.md，再把 ${file} 的 synced 改成 "${now}"`,
      ).toBe(now)
    }
  })

  it('态度描述各段都不含数字', () => {
    const all = [-500, -50, -20, 0, 9, 10, 40, 100, 9999].map((f) => attitudeText(f))
    for (const t of all) expect(t).not.toMatch(/[0-9０-９%％]/)
    expect(new Set(all).size).toBe(6)
  })

  it('本来有旧怨、被修为压下去的单独描述', () => {
    const awed = '与你有过旧怨，如今慑于你的修为才收起敌意，言语恭敬而小心'
    expect(attitudeText(60, -80)).toBe(awed)
    expect(attitudeText(0, -1)).toBe(awed)
    expect(attitudeText(-1, -80)).toBe(attitudeText(-1))
    expect(attitudeText(60, 0)).toBe(attitudeText(60))
    // 提示词里 attitude 用相遇时的有效好感和本来的好感
    const m = offline({ ...meeting('reunion', false, 'riyue', { favor: -80 }), favor: 60 }, 3)
    expect(meetingPromptVars(game, m).attitude).toBe(awed)
    expect(m.text.narration).not.toContain('结怨')
  })

  it('寻访来的：本场要写什么前面加一句', () => {
    const note = '这次不是偶遇'
    for (const kind of KNOWN.filter((k) => k !== 'trade')) {
      const plain = offline(meeting(kind, false, 'riyue'), 5)
      expect(meetingPromptVars(game, plain).fields, kind).not.toContain(note)
      const fields = meetingPromptVars(game, { ...plain, sought: true }).fields!
      expect(fields.startsWith(note), kind).toBe(true)
      expect(fields, kind).toContain(meetingPromptVars(game, plain).fields)
    }
  })
})
