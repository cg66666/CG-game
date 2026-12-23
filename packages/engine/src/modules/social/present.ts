// 赠礼：主角把行囊里的东西送给熟人或同行者（规则见 docs/social.md「赠礼」；熟人送主角的是 meeting.ts 的「赠与」）。
// 不耗时、不调 AI。好感对玩家隐藏，事件文字只写对方的反应，不带数字。
import type { ActionResult, GameState } from '../../game'
import type { Item } from '../../game/item'
import { nextRandom } from '../../random'
import { averageWealthLiang } from '../trade/money'
import { itemValue } from '../trade/value'
import { SOCIAL } from './data'
import { meetAgain } from './people'
import type { Person } from './types'

/** 往来记录里赠礼条目的固定开头；「今年送过没有」就靠它判断，不另加存档字段 */
export const PRESENT_DEED_PREFIX = '你赠了'

/** 送礼时物品的叫法：功法加书名号 */
export function presentItemName(item: Pick<Item, 'name' | 'effect'>): string {
  return item.effect === 'technique' && !item.name.startsWith('《') ? `《${item.name}》` : item.name
}

/** 这件东西送给此人涨多少好感：对方按自己的大境界看它值多少 */
export function presentFavor(item: Item, person: Pick<Person, 'realm'>): number {
  // 先用 bigint 放大再除，避免大数直接转 number 丢精度
  const ratio = Number((itemValue(item) * 10_000n) / averageWealthLiang(person.realm.realmId)) / 10_000
  const favor = 1 + Math.round(ratio * SOCIAL.presentFavorRatio)
  return Math.min(SOCIAL.presentFavorMax, Math.max(SOCIAL.presentFavorMin, favor))
}

/** 能不能送：主角在世、行囊不空、此人在世、今年还没送过他（相遇时送和同行时送合计一件） */
export function canPresent(game: GameState, personId: string): boolean {
  const p = game.social.people.find((x) => x.id === personId)
  if (!p || p.death || game.status === 'dead' || game.inventory.length === 0) return false
  return !p.deeds.some((d) => d.year === game.time.year && d.text.startsWith(PRESENT_DEED_PREFIX))
}

/** 对方的反应，按分量分三档；仇人和常人都要说得通 */
const REACTIONS: readonly (readonly ((name: string) => string)[])[] = [
  [
    (n) => `${n}接过去看了看，没说什么，随手收了起来。`,
    (n) => `${n}略一点头，把东西收下了。`,
    (n) => `${n}掂了掂分量，神色如常地收进囊中。`,
  ],
  [
    (n) => `${n}接过细看了一阵，神色缓和了几分，这才郑重收好。`,
    (n) => `${n}微微一怔，随即收下，再看你时眼神与方才有些不同。`,
    (n) => `${n}把东西翻来覆去看了两遍，低声道：“这份东西，我记下了。”`,
  ],
  [
    (n) => `${n}看清手中之物，半晌没有作声，末了只道：“这样的分量，我没法当作没见过。”`,
    (n) => `${n}神色一变，推让再三，见你执意相赠，才小心翼翼地收下。`,
    (n) => `${n}捧着它看了许久，沉声道：“今日之事，我会一直记着。”`,
  ],
]

/** 送出行囊里的一件东西；不满足条件或没有这件东西时抛错 */
export function givePresent(game: GameState, personId: string, itemId: string): ActionResult {
  const person = game.social.people.find((p) => p.id === personId)
  if (!person) throw new Error('没有这个人')
  if (game.status === 'dead') throw new Error('你已经不在人世，送不了东西了')
  if (person.death) throw new Error(`${person.name}已经不在人世`)
  const item = game.inventory.find((i) => i.id === itemId)
  if (!item) throw new Error('行囊里没有这件东西')
  if (!canPresent(game, personId)) throw new Error(`今年已经送过${person.name}东西了`)

  const favor = presentFavor(item, person)
  const [mid, top] = SOCIAL.presentReactionTiers
  const lines = REACTIONS[favor >= top ? 2 : favor >= mid ? 1 : 0]!
  const [v, rng] = nextRandom(game.rng)
  const name = presentItemName(item)
  const given = meetAgain(game, personId, { favor, deed: `${PRESENT_DEED_PREFIX}${person.female ? '她' : '他'}${name}` })
  return {
    game: { ...given, rng, inventory: given.inventory.filter((i) => i.id !== itemId) },
    events: [
      { kind: 'narration', text: lines[Math.floor(v * lines.length)]!(person.name) },
      { kind: 'system', text: `你把${name}赠给了${person.name}` },
    ],
  }
}
