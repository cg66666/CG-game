// 拍卖会与散场后的截杀：界面流程。数值全由引擎算（engine 的 trade/auction.ts），规则见 docs/trade.md 第 2、3 节。
// 拍卖只在内存里（store.trade.auction）：刷新页面等于离场；钱、物品和「今年这处已经拍过」由引擎写进 game。
import {
  STRENGTH_GUESS_LABELS,
  applyAuctionText,
  auctionPromptVars,
  auctionTextSchemaFor,
  bidLot,
  checkBid,
  checkConsign,
  createAuction,
  currentLot,
  fleeWaylay,
  nextLot,
  passLot,
  priceText,
  rememberAuction,
  rollWaylay,
  settleWaylayLoss,
  startLot,
  waylayOpponent,
  type Auction,
  type AuctionStep,
  type AuctionTextOutput,
  type BidKind,
  type Waylay,
} from '@cg-game/engine'
import { activeDev } from '../devmode/settings'
import { useGameStore, type TradeUi } from '../game/store'
import { continueButton, deadAfterFight, endTrade, errorMessage, fightOpponent, generate, isCurrent, showDialog } from './flow'

const store = () => useGameStore.getState()
const system = (e: unknown) => store().appendEntry('system', errorMessage(e))

/** 拍卖进行中且空闲时的状态；不满足返回 null */
function running(): (TradeUi & { auction: Auction }) | null {
  const t = store().trade
  return t && t.auction && !t.busy && t.view.kind === 'auction' ? (t as TradeUi & { auction: Auction }) : null
}

/** 开场前且空闲时的状态 */
function lobby(): { id: string; consign: string | null } | null {
  const t = store().trade
  return t && !t.busy && t.view.kind === 'auctionLobby' ? { id: t.id, consign: t.view.consign } : null
}

// ---- 开场前 ----

/** 从市集去拍卖会：切到开场前的界面（挑寄拍）。没有拍卖或正忙时不动 */
export function openAuctionLobby(): void {
  const t = store().trade
  const game = store().game
  if (!t || t.busy || t.view.kind !== 'shop' || t.encounter?.who !== 'market') return
  if (game.status === 'dead' || game.market?.auction !== 'open') return
  store().patchTrade(t.id, { view: { kind: 'auctionLobby', consign: null } })
}

/** 挑一件寄拍；同一件再点是取消 */
export function pickConsign(itemId: string | null): void {
  const l = lobby()
  if (!l) return
  if (itemId === null || itemId === l.consign) {
    store().patchTrade(l.id, { view: { kind: 'auctionLobby', consign: null } })
    return
  }
  const check = checkConsign(store().game, itemId)
  if (!check.ok) {
    store().appendEntry('system', check.reason)
    return
  }
  store().patchTrade(l.id, { view: { kind: 'auctionLobby', consign: itemId } })
}

/** 回铺子：拍卖仍然没开，之后还能再去 */
export function leaveLobby(): void {
  const l = lobby()
  if (l) store().patchTrade(l.id, { view: { kind: 'shop' } })
}

/** 开场：掷拍品 → AI 写文字（失败用离线文字）→ 第一件开拍 */
export async function beginAuction(): Promise<void> {
  const l = lobby()
  const game = store().game
  if (!l || game.status === 'dead' || game.market?.auction !== 'open') return
  // 挑好之后行囊可能变过（用掉了、参悟了），开场前再查一次
  if (l.consign !== null) {
    const check = checkConsign(game, l.consign)
    if (!check.ok) {
      store().appendEntry('system', check.reason)
      store().patchTrade(l.id, { view: { kind: 'auctionLobby', consign: null } })
      return
    }
  }
  const id = l.id
  let created: ReturnType<typeof createAuction>
  try {
    created = createAuction(game, l.consign)
  } catch (e) {
    system(e)
    return
  }
  store().setGame(created.game)
  // offlineReason 清掉铺子那次的原因，免得串到拍卖会上
  store().patchTrade(id, { auction: created.auction, view: { kind: 'auction' }, busy: '宾客陆续入场，正在生成……', offlineReason: undefined })
  store().appendEntry('action', '赴拍卖会')

  let auction = created.auction
  let reason: string | undefined
  try {
    const recent = created.game.recent
    const avoid = { characters: recent?.characters, items: recent?.items }
    const v = await generate<AuctionTextOutput>('auction.md', 'trade:auction', auctionPromptVars(created.game, auction), auctionTextSchemaFor(auction, avoid))
    auction = applyAuctionText(auction, v)
  } catch (e) {
    reason = errorMessage(e)
  }
  if (!isCurrent(id)) return

  try {
    store().setGame(rememberAuction(store().game, auction))
  } catch (e) {
    system(e)
  }
  store().patchTrade(id, { auction, busy: null, ...(reason ? { offlineReason: reason } : {}) })
  const { house, open } = auction.text
  store().appendEntry('narration', open.includes(house) ? open : `你走进${house}。${open}`)
  try {
    applyStep(id, startLot(store().game, auction))
  } catch (e) {
    system(e)
  }
}

// ---- 竞价 ----

/**
 * 写回引擎的一步：这一步里拍完的那件，结果写进叙事（场上逐行动静只在面板里显示）。
 * 最后一件拍完就接着收场（phase = 'done'），面板同时显示结果和小结。
 */
function applyStep(id: string, step: AuctionStep): void {
  const prevAuction = store().trade?.auction
  const prev = prevAuction ? currentLot(prevAuction) : null
  const lot = currentLot(step.auction)
  const justEnded = lot !== null && lot.state === 'ended' && !(prev?.id === lot.id && prev.state === 'ended')

  store().setGame(step.game)
  store().patchTrade(id, { auction: step.auction })
  const result = justEnded ? lot.log[lot.log.length - 1] : undefined
  if (result) store().appendEntry('narration', result)
  store().commitResult({ game: step.game, events: step.events })

  const { phase, index, lots } = step.auction
  if (justEnded && phase === 'running' && index >= lots.length - 1) applyStep(id, nextLot(step.game, step.auction))
}

/** 出价：以起拍价开口 / 小加 / 大加 */
export function auctionBid(kind: BidKind): void {
  const t = running()
  const lot = t ? currentLot(t.auction) : null
  if (!t || !lot || lot.state === 'ended' || t.auction.phase !== 'running') return
  try {
    const game = store().game
    const check = checkBid(game, t.auction, kind)
    if (!check.ok) {
      store().appendEntry('system', check.reason)
      return
    }
    const step = bidLot(game, t.auction, kind)
    store().appendEntry('action', `为「${lot.data.name}」出价 ${priceText(check.price, lot.item.grade)}`)
    applyStep(t.id, step)
  } catch (e) {
    system(e)
  }
}

/** 放弃当前这件 */
export function auctionPass(): void {
  const t = running()
  const lot = t ? currentLot(t.auction) : null
  if (!t || !lot || lot.state === 'ended' || t.auction.phase !== 'running') return
  try {
    const step = passLot(store().game, t.auction)
    store().appendEntry('action', `放弃「${lot.data.name}」`)
    applyStep(t.id, step)
  } catch (e) {
    system(e)
  }
}

/** 这件拍完后开拍下一件 */
export function auctionNext(): void {
  const t = running()
  if (!t || t.auction.phase !== 'running' || currentLot(t.auction)?.state !== 'ended') return
  try {
    applyStep(t.id, nextLot(store().game, t.auction))
  } catch (e) {
    system(e)
  }
}

// ---- 散场与截杀 ----

/** 散场离开 / 提前离场（当前件还在竞价时不能走）：掷一次截杀 */
export function leaveAuction(): void {
  const t = running()
  if (!t || (t.auction.phase !== 'done' && currentLot(t.auction)?.state === 'bidding')) return
  const id = t.id
  store().appendEntry('action', '离场')
  store().appendEntry('narration', t.auction.text.close)
  let waylay: Waylay | null = null
  try {
    const r = rollWaylay(store().game, t.auction, activeDev()?.waylayAlways ?? false)
    store().setGame(r.game)
    waylay = r.waylay
  } catch (e) {
    system(e)
  }
  if (!waylay) return endTrade('你随人群散去。')

  const w = waylay
  const auction = t.auction
  // 应战、逃跑只认第一次点击
  let chosen = false
  const pick = (run: () => void) => () => {
    if (chosen || !isCurrent(id)) return
    chosen = true
    run()
  }
  store().appendEntry('narration', w.lines.before)
  showDialog(
    '半路截杀',
    [w.lines.before, `风险推测：${STRENGTH_GUESS_LABELS[w.guess]}`, `对方要夺「${w.itemName}」`],
    [
      {
        label: '应战',
        primary: true,
        onClick: pick(() => {
          store().appendEntry('action', '应战')
          void fightWaylay(id, auction, w)
        }),
      },
      { label: '逃跑', onClick: pick(() => flee(id, auction, w)) },
    ],
  )
}

/** 逃跑：成了脱身，没成只能应战 */
function flee(id: string, auction: Auction, waylay: Waylay): void {
  store().appendEntry('action', '逃跑')
  let r: ReturnType<typeof fleeWaylay>
  try {
    r = fleeWaylay(store().game)
  } catch (e) {
    system(e)
    endTrade()
    return
  }
  const line = r.success ? waylay.lines.escape : waylay.lines.blocked
  store().appendEntry('narration', line)
  store().commitResult({ game: r.game, events: r.events })
  if (!r.success) {
    void fightWaylay(id, auction, waylay)
    return
  }
  store().appendEntry('system', '结算：拍品保住了')
  showDialog('脱身', [line, '结算：拍品保住了'], [continueButton()])
}

async function fightWaylay(id: string, auction: Auction, waylay: Waylay): Promise<void> {
  // 先撤掉对话框，免得开打前重复点
  store().patchTrade(id, { view: { kind: 'auction' }, busy: '交手中……' })
  let outcome: Awaited<ReturnType<typeof fightOpponent>>
  try {
    outcome = await fightOpponent(id, waylayOpponent(auction, waylay))
  } catch (e) {
    system(e)
    outcome = null
  }
  if (!isCurrent(id)) return
  if (outcome === null) return endTrade('这场争斗没能打起来，对方悻悻退去。')
  if (deadAfterFight()) return

  if (outcome === 'defeat') {
    store().appendEntry('narration', waylay.lines.lose)
    let lost = ''
    try {
      const r = settleWaylayLoss(store().game, waylay)
      store().commitResult(r)
      lost = r.events[0]?.text ?? ''
    } catch (e) {
      system(e)
    }
    showDialog('落败', [waylay.lines.lose, lost], [continueButton()])
    return
  }
  const line = outcome === 'win' ? waylay.lines.win : waylay.lines.escape
  store().appendEntry('narration', line)
  store().appendEntry('system', '结算：拍品保住了')
  showDialog(outcome === 'win' ? '得胜' : '脱身', [line, '结算：拍品保住了'], [continueButton()])
}
