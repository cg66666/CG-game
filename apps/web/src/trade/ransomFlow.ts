// 败敌赎命流程：游历里的战斗得胜后，引擎掷对方出不出钱买命 → AI 写文字（失败用离线文案）→ 收下赎金放人，或斩杀。
// 占用 store.trade 这个槽位（没有遭遇，只用对话框视图）；不存档，刷新页面等于这次作罢。规则见 docs/trade.md 第 4 节。
import {
  applyRansomText,
  formatPrice,
  ransomPromptVars,
  ransomTextSchemaFor,
  rollRansom,
  settleRansom,
  type BattlePlan,
  type Enemy,
  type RansomOffer,
  type RansomTextOutput,
} from '@cg-game/engine'
import { activeDev } from '../devmode/settings'
import { useGameStore } from '../game/store'
import { endTrade, errorMessage, generate, isCurrent, showDialog, spoken, waitTradeEnd } from './flow'

const store = () => useGameStore.getState()
let seq = 0

/** 返回玩家的选择；null = 对方没出钱买命，或中途被打断 */
export async function runRansom({ plan, enemy }: { plan: BattlePlan; enemy: Enemy }): Promise<'spare' | 'kill' | null> {
  const st = store()
  if (st.trade || st.combat || st.game.status === 'dead') return null
  const rolled = rollRansom(st.game, plan, activeDev()?.ransomAlways === true)
  st.setGame(rolled.game)
  if (!rolled.offer) return null

  let chosen: 'spare' | 'kill' | null = null
  const choose = (how: 'spare' | 'kill') => {
    if (!isCurrent(id)) return
    chosen = how
    decide(id, how, offer, enemy)
  }

  const id = `ransom-${Date.now().toString(36)}-${++seq}`
  st.setTrade({ id, encounter: null, view: { kind: 'shop' }, busy: '对方似乎有话要说……' })
  const ended = waitTradeEnd(id)

  let offer: RansomOffer = rolled.offer
  let reason: string | undefined
  try {
    const vars = ransomPromptVars(rolled.game, plan, enemy, offer)
    offer = applyRansomText(offer, await generate<RansomTextOutput>('ransom.md', 'trade:ransom', vars, ransomTextSchemaFor(enemy)))
  } catch (e) {
    reason = errorMessage(e)
  }

  if (isCurrent(id)) {
    if (reason) store().patchTrade(id, { offlineReason: reason })
    const plea = spoken(enemy.name, offer.text.plea)
    store().appendEntry('narration', plea)
    const price = formatPrice(offer.price, offer.currency)
    showDialog(
      '败敌赎命',
      [plea, `结算：${enemy.name}愿出 ${price} 买命`],
      [
        { label: '收下赎金放人', primary: true, onClick: () => choose('spare') },
        { label: '斩杀', onClick: () => choose('kill') },
      ],
    )
  }
  await ended
  return chosen
}

function decide(id: string, how: 'spare' | 'kill', offer: RansomOffer, enemy: Enemy): void {
  if (!isCurrent(id)) return
  store().appendEntry('action', how === 'spare' ? '收下赎金放人' : '斩杀')
  store().appendEntry('narration', offer.text[how])
  try {
    if (how === 'spare') store().commitResult(settleRansom(store().game, offer, enemy))
  } catch (e) {
    store().appendEntry('system', errorMessage(e))
  }
  endTrade()
}
