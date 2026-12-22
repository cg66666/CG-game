// 模块入口：奇遇的内容已经在引擎的两层表里抽好（event.path，用户 2026-12-08 定），这里按路径分发到那项内容的界面流程：
// - 机缘（path ['fortune']，非交互，直接结算，不出事件卡）：结果引擎已经应用，这里负责起物品名、流式写一段经历、追加汇总条目；
// - 历险（path ['adventure', 'treasure' | 'explore' | 'calamity']）：以后是原创抉择长剧情，现在走占位「（历险·寻宝尚未接入，此事暂且略过）」。
// 作者往引擎 events/data.ts 的 EVENT_TABLE.encounter.contents 加内容后，在下面按 path 再加一个分支；还没接入的内容走占位。
import { fallbackItemData, finishItemIncident, rememberRecent, type Incident } from '@cg-game/engine'
import { useGameStore } from '../game/store'
import { nameIncidentItem, narrateIncident } from './incident'
import { placeholderRun } from './placeholder'
import type { EventRunner } from './types'

const store = () => useGameStore.getState()

/**
 * 机缘：先让 AI 起名（实物收获，失败用占位名）并放进行囊，再流式写经历，最后追加汇总事件。
 * 期间禁止再游历 / 赶路（wanderBusy）；中途开了新游戏（种子变了）就停手。
 */
async function runIncident(incident: Incident): Promise<void> {
  const seed = store().game.seed
  store().setWanderBusy(true)
  try {
    let inc = incident
    // 收获是实物：先让 AI 起名（失败用占位名），再放进行囊，然后才写经历（经历里写得到的物品）
    if (inc.pendingItem) {
      const ai = await nameIncidentItem(inc)
      const named = ai ?? fallbackItemData(inc.pendingItem)
      if (store().game.seed !== seed) return
      const done = finishItemIncident(store().game, inc, named)
      // AI 起的物品名写进去重缓存（「无名丹药」这类占位名不记）
      store().setGame(ai ? rememberRecent(done.game, { items: [ai.name] }) : done.game)
      inc = done.incident
    }
    await narrateIncident(inc, seed)
    if (store().game.seed !== seed) return
    for (const e of inc.events) store().appendEntry(e.kind === 'narration' ? 'narration' : 'system', e.text)
  } finally {
    store().setWanderBusy(false)
  }
}

export const run: EventRunner = async (ctx) => {
  const ev = ctx.event
  if (ev.type === 'encounter' && ev.path?.[0] === 'fortune' && ev.incident) {
    await runIncident(ev.incident)
    return
  }
  // 历险等还没接入的内容：只追加占位结果文字，不花时间、不给奖励
  placeholderRun(ctx, 'encounter')
}
