import { describe, expect, it } from 'vitest'
import { newGame, type GameState } from '../../game'
import { extractVars, parsePrompt } from '../../prompts'
import { planBattle } from '../combat'
import type { Enemy } from '../combat/schemas'
import { SOCIAL } from '../social/data'
import ransomMd from './prompts/ransom.md?raw'
import {
  OFFLINE_RANSOM_TEXTS,
  RANSOM,
  SPOILS,
  TRADE,
  applyRansomText,
  currencyOf,
  formatPrice,
  ransomPromptVars,
  ransomTextSchemaFor,
  rollRansom,
  settleRansom,
  settleSpoils,
  walletTotal,
  wealthLiang,
} from '.'

const at = (realmId = 'riyue', seed = 's'): GameState => ({ ...newGame(seed), realm: { realmId, stage: 0, cultivation: 0 } })

// 指定 kind 即已知的人；异类在此基础上改掉 human
const planOf = (game: GameState, kind: string) => planBattle(game, { kind, offset: 0 }).plan
const beastOf = (game: GameState) => ({ ...planOf(game, '异类'), human: false })

const enemy: Enemy = {
  name: '黑鸦道人',
  title: '散修',
  appearance: '灰袍瘦削，气息阴冷',
  abilities: ['黑羽针', '遁影术'],
  scene: '断桥下',
  mood: '夕照',
}

const output = { female: false, plea: '饶我一命，我愿出钱赎身。', spare: '他丢下钱财，恨恨离去。', kill: '他应声倒地。', personality: '记仇' }

describe('败敌赎命', () => {
  it('异类（含没有 human 字段的旧安排）：没有赎命，也不消耗随机数', () => {
    const game = at()
    const old = { ...planOf(game, '散修'), human: undefined }
    for (const plan of [beastOf(game), old]) {
      const r = rollRansom(game, plan)
      expect(r.offer).toBeNull()
      expect(r.game).toBe(game)
    }
  })

  it('修士得胜后约两成出钱买命', () => {
    let game = at()
    const plan = planOf(game, '散修')
    let hit = 0
    for (let i = 0; i < 5000; i++) {
      const r = rollRansom(game, plan)
      expect(r.game.rng).not.toBe(game.rng)
      game = r.game
      if (r.offer) hit++
    }
    expect(hit / 5000).toBeGreaterThan(0.17)
    expect(hit / 5000).toBeLessThan(0.23)
  })

  it('force：不看种类和概率', () => {
    let game = at()
    const plan = beastOf(game)
    for (let i = 0; i < 50; i++) {
      const r = rollRansom(game, plan, true)
      expect(r.offer).not.toBeNull()
      game = r.game
    }
  })

  it('赎金在区间内，按敌人大境界的通行货币', () => {
    const factors = TRADE.wealthTiers.map((t) => t.factor)
    for (const realmId of ['lianti', 'riyue']) {
      let game = at(realmId)
      const plan = planOf(game, '剑修')
      const lo = wealthLiang(plan.enemyRealm.realmId, Math.min(...factors) * RANSOM.share[0])
      const hi = wealthLiang(plan.enemyRealm.realmId, Math.max(...factors) * RANSOM.share[1])
      for (let i = 0; i < 100; i++) {
        const r = rollRansom(game, plan, true)
        game = r.game
        expect(r.offer!.price >= 1n && r.offer!.price >= (lo * 99n) / 100n && r.offer!.price <= (hi * 101n) / 100n).toBe(true)
        expect(r.offer!.currency).toBe(currencyOf(plan.enemyRealm.realmId))
      }
    }
  })

  it('同状态同结果', () => {
    const game = at()
    const plan = planOf(game, '体修')
    expect(rollRansom(game, plan, true)).toEqual(rollRansom(game, plan, true))
  })

  it('收下赎金：钱进钱包，多一个仇人', () => {
    const game = at()
    const rolled = rollRansom(game, planOf(game, '魔修'), true)
    const offer = { ...rolled.offer!, female: true }
    const r = settleRansom(rolled.game, offer, enemy)
    expect(walletTotal(r.game.wallet) - walletTotal(game.wallet)).toBe(offer.price)
    expect(r.game.social.people).toHaveLength(game.social.people.length + 1)
    const foe = r.game.social.people.at(-1)!
    expect(foe).toMatchObject({ name: enemy.name, title: enemy.title, look: enemy.appearance, female: true, favor: SOCIAL.favorMerchantFoe, realm: offer.foeRealm })
    expect(foe.deeds[0]!.text).toBe('你收了她的赎金，放她离去')
    expect(r.events[0]!.text).toBe(`结算：收下赎金 ${formatPrice(offer.price, offer.currency)}`)
  })

  it('搜得钱财：异类没有钱，也不消耗随机数', () => {
    const game = at()
    const r = settleSpoils(game, beastOf(game), enemy.name)
    expect(r.game).toBe(game)
    expect(r.events).toEqual([])
  })

  it('搜得钱财：修士的金额在区间内，按敌人大境界的货币进钱包', () => {
    const factors = TRADE.wealthTiers.map((t) => t.factor)
    for (const realmId of ['lianti', 'riyue']) {
      let game = at(realmId)
      const plan = planOf(game, '散修')
      const enemyRealmId = plan.enemyRealm.realmId
      const lo = wealthLiang(enemyRealmId, Math.min(...factors) * SPOILS.share[0])
      const hi = wealthLiang(enemyRealmId, Math.max(...factors) * SPOILS.share[1])
      for (let i = 0; i < 100; i++) {
        const r = settleSpoils(game, plan, enemy.name)
        const gain = walletTotal(r.game.wallet) - walletTotal(game.wallet)
        expect(gain >= 1n && gain >= (lo * 99n) / 100n && gain <= (hi * 101n) / 100n).toBe(true)
        expect(r.events).toEqual([{ kind: 'system', text: `结算：从${enemy.name}身上搜得 ${formatPrice(gain, currencyOf(enemyRealmId))}` }])
        expect(r.game.rng).not.toBe(game.rng)
        game = r.game
      }
    }
  })

  it('搜得钱财：同状态同结果', () => {
    const game = at()
    const plan = planOf(game, '修士')
    expect(settleSpoils(game, plan, enemy.name)).toEqual(settleSpoils(game, plan, enemy.name))
  })

  it('AI 输出校验', () => {
    const schema = ransomTextSchemaFor(enemy)
    expect(schema.safeParse(output).success).toBe(true)
    expect(schema.safeParse({ ...output, plea: '我出300灵石买命。' }).success).toBe(false)
    expect(schema.safeParse({ ...output, plea: '我出三百灵石买命。' }).success).toBe(false)
    expect(schema.safeParse({ ...output, kill: '{name}倒下了。' }).success).toBe(false)
    expect(schema.safeParse({ ...output, spare: '她恨恨离去。' }).success).toBe(false)
    expect(schema.safeParse({ ...output, female: true }).success).toBe(false)
    expect(schema.safeParse({ ...output, personality: '这个性子写得实在是太长太长超过了十五个字' }).success).toBe(false)

    const game = at()
    const offer = rollRansom(game, planOf(game, '散修'), true).offer!
    const applied = applyRansomText(offer, output)
    expect(applied).toMatchObject({ source: 'ai', female: false, price: offer.price, text: { plea: output.plea } })
  })

  it('提示词变量一一对应且都有值', () => {
    const game = at()
    const plan = planOf(game, '阵法师')
    const offer = rollRansom(game, plan, true).offer!
    const vars = ransomPromptVars(game, plan, enemy, offer)
    const { meta, body } = parsePrompt(ransomMd)
    expect(Object.keys(vars).sort()).toEqual(extractVars(body).sort())
    for (const [k, v] of Object.entries(vars)) expect(v, k).toBeTruthy()
    expect(meta).toMatchObject({ output: 'ransomTextSchema', model: 'fast' })
    expect(meta.description).toContain('Claude 起草，待作者修改')
  })

  it('离线文案通过同样的校验（男女通用），不含数字和花括号', () => {
    for (const text of OFFLINE_RANSOM_TEXTS) {
      for (const female of [true, false]) expect(ransomTextSchemaFor(enemy).safeParse({ female, ...text }).success).toBe(true)
      for (const s of Object.values(text)) expect(s).not.toMatch(/[0-9０-９{}他她]/)
    }
  })
})
