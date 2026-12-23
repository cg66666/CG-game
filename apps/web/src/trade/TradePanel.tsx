import {
  ACQUAINTANCE_TRADE,
  STRENGTH_GUESS_LABELS,
  buyPrice,
  buysFromPlayer,
  canRob,
  checkBuy,
  checkSell,
  formatWallet,
  haggleBlockReason,
  itemMetaText,
  pendingOf,
  priceText,
  sellPrice,
  visibleGoods,
  type TradeEncounter,
} from '@cg-game/engine'
import { useState } from 'react'
import { useGameStore, type TradeUi, type TradeView } from '../game/store'
import { AiLoading } from '../shell/AiLoading'
import { AuctionPanel } from './AuctionPanel'
import { openAuctionLobby } from './auctionFlow'
import { tradeBuy, tradeCancelHaggle, tradeHaggle, tradeLeave, tradePickHaggle, tradeRob, tradeSell, tradeSwap } from './flow'

const WRAP =
  'shrink-0 border-t border-line bg-paper-2 pt-3 pr-[max(1rem,env(safe-area-inset-right))] pb-3 pl-[max(1rem,env(safe-area-inset-left))] md:pb-[max(0.75rem,env(safe-area-inset-bottom))]'

const BTN =
  'min-h-11 rounded-sm border border-gold/60 px-3 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'
const BTN_PRIMARY =
  'min-h-11 rounded-sm bg-cinnabar px-3 font-serif-cn text-sm tracking-widest text-paper focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50'
const BTN_SOFT =
  'min-h-11 rounded-sm border border-line px-3 text-xs tracking-widest text-ink-soft hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50'
const OPTION =
  'min-h-11 rounded-sm border border-gold/60 px-4 py-2 text-left font-serif-cn text-sm leading-relaxed text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50'
const TAG = 'rounded-sm border px-1.5 py-0.5 text-xs tracking-widest'
const SECTION = 'm-0 text-xs tracking-[0.3em] text-ink-soft'

/** 交易忙碌提示：沿用 busy 文字（去掉结尾省略号，由动画代替），带动画和已等秒数；文字变了重新计时 */
function BusyText({ busy }: { busy: string | null }) {
  const text = (busy ?? '正在生成').replace(/[.…。]+$/, '')
  return <AiLoading key={text} text={text} />
}

function SourceTag({ source }: { source: 'ai' | 'offline' }) {
  return source === 'offline' ? <span className="text-xs text-ink-soft">离线示例</span> : null
}

/** 置换：从行囊里挑 1–3 件，提议换 goodId 这件货 */
function SwapPicker({ trade, enc, goodId, onDone }: { trade: TradeUi; enc: TradeEncounter; goodId: string; onDone: () => void }) {
  const inventory = useGameStore((s) => s.game.inventory)
  const [picked, setPicked] = useState<string[]>([])
  const busy = trade.busy !== null
  const max = ACQUAINTANCE_TRADE.swap.maxOffer
  // 行囊变动（卖掉、换掉）后，已经不在的不算数
  const chosen = picked.filter((id) => inventory.some((i) => i.id === id))
  const toggle = (id: string) => setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])
  const offer = () => {
    if (tradeSwap(goodId, chosen)) {
      setPicked([])
      onDone()
    }
  }
  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-line pt-2">
      {inventory.length === 0 ? (
        <p className="m-0 text-xs text-ink-soft">行囊空空，没有可换的东西。</p>
      ) : (
        <>
          <p className="m-0 text-xs text-ink-soft">挑 1–{max} 件行囊里的东西去换。</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {inventory.map((it) => {
              const on = chosen.includes(it.id)
              const refused = enc.refusedSell.includes(it.id)
              return (
                <li key={it.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    data-testid="trade-swap-item"
                    className={`flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 py-2 text-left ${on ? BTN_PRIMARY : BTN_SOFT}`}
                    disabled={busy || refused || (!on && chosen.length >= max)}
                    onClick={() => toggle(it.id)}
                  >
                    <span className="font-serif-cn text-sm">{it.name}</span>
                    <span>{refused ? '对方不收' : itemMetaText(pendingOf(it))}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}
      <div className="flex gap-2">
        <button type="button" data-testid="trade-swap-offer" className={`${BTN_PRIMARY} flex-1`} disabled={busy || chosen.length === 0} onClick={offer}>
          提议置换
        </button>
        <button type="button" className={BTN_SOFT} onClick={onDone}>
          算了
        </button>
      </div>
    </div>
  )
}

/** 货单：名称、品级·类别·效果、描述、价格、讨价、买下（钱不够时置灰并说明）；熟人的货可置换，只能物时不显示价格 */
function GoodsList({ trade, enc }: { trade: TradeUi; enc: TradeEncounter }) {
  const game = useGameStore((s) => s.game)
  const goods = visibleGoods(enc)
  const busy = trade.busy !== null
  const [swapping, setSwapping] = useState<string | null>(null)
  const itemOnly = enc.friend?.payMode === 'itemOnly'
  return (
    <section aria-label="货单" className="flex flex-col gap-2">
      <h3 className={SECTION}>货单（{goods.length}）</h3>
      {goods.length === 0 ? (
        <p className="m-0 text-sm text-ink-soft">货都卖完了。</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {goods.map((g) => {
            const check = checkBuy(game, enc, g.id)
            const haggleReason = haggleBlockReason(enc, 'buy', g.id)
            // 这件货还能不能提议置换（次数没用完）；拿什么换在 SwapPicker 里挑
            const swapOpen = enc.friend ? (enc.friend.swapTries[g.id] ?? 0) < ACQUAINTANCE_TRADE.swap.maxTries : false
            const modded = enc.buyMods[g.id] !== undefined && enc.buyMods[g.id] !== 1
            return (
              <li key={g.id} className="rounded-sm border border-line px-3 py-2 text-sm" data-testid="trade-good">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-serif-cn text-base tracking-widest">{g.data.name}</span>
                  <span className={`${TAG} border-gold text-gold`}>{g.data.kind}</span>
                </div>
                <p className="m-0 mt-1 text-xs text-ink-soft">{itemMetaText(g.item)}</p>
                <p className="m-0 mt-1 text-xs leading-relaxed text-ink-soft">{g.data.description}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {itemOnly ? (
                    <span className="min-w-0 flex-1 text-xs text-ink-soft">{modded ? '（已讨价）' : ''}</span>
                  ) : (
                    <span className="min-w-0 flex-1 text-sm text-ink" data-testid="trade-price">
                      {priceText(buyPrice(enc, g), g.item.grade)}
                      {modded && <span className="ml-1 text-xs text-ink-soft">（已讨价）</span>}
                    </span>
                  )}
                  {enc.haggle && (
                    <button type="button" className={BTN} disabled={busy || haggleReason !== null} title={haggleReason ?? undefined} onClick={() => void tradeHaggle('buy', g.id)}>
                      讨价
                    </button>
                  )}
                  {enc.friend && (
                    <button
                      type="button"
                      data-testid="trade-swap"
                      className={BTN}
                      aria-expanded={swapping === g.id}
                      disabled={busy || !swapOpen}
                      title={swapOpen ? undefined : '这件对方不愿再谈了'}
                      onClick={() => setSwapping(swapping === g.id ? null : g.id)}
                    >
                      置换
                    </button>
                  )}
                  {!itemOnly && (
                    <button type="button" className={BTN_PRIMARY} disabled={busy || !check.ok} onClick={() => tradeBuy(g.id)}>
                      买下
                    </button>
                  )}
                </div>
                {!itemOnly && !check.ok && <p className="m-0 mt-1 text-xs text-cinnabar">{check.reason}</p>}
                {enc.friend && !swapOpen && <p className="m-0 mt-1 text-xs text-ink-soft">这件对方不愿再谈了</p>}
                {swapping === g.id && swapOpen && <SwapPicker trade={trade} enc={enc} goodId={g.id} onDone={() => setSwapping(null)} />}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** 你的行囊 · 卖给他/她（市集是卖给铺子）：卖价、讨价、卖出 */
function SellList({ trade, enc }: { trade: TradeUi; enc: TradeEncounter }) {
  const game = useGameStore((s) => s.game)
  const busy = trade.busy !== null
  const to = enc.who === 'market' ? '铺子' : enc.female ? '她' : '他'
  return (
    <section aria-label={`你的行囊 · 卖给${to}`} className="flex flex-col gap-2">
      <h3 className={SECTION}>你的行囊 · 卖给{to}</h3>
      {game.inventory.length === 0 ? (
        <p className="m-0 text-sm text-ink-soft">行囊空空。</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {game.inventory.map((it) => {
            const check = checkSell(game, enc, it.id)
            const haggleReason = haggleBlockReason(enc, 'sell', it.id)
            return (
              <li key={it.id} className="rounded-sm border border-line px-3 py-2 text-sm" data-testid="trade-sell-item">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-serif-cn tracking-widest">{it.name}</span>
                  <span className="text-xs text-ink-soft">{itemMetaText(pendingOf(it))}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 text-sm text-ink">
                    {check.ok ? priceText(sellPrice(enc, it), it.grade) : <span className="text-xs text-ink-soft">{check.reason}</span>}
                    {check.ok && enc.sellMods[it.id] !== undefined && enc.sellMods[it.id] !== 1 && <span className="ml-1 text-xs text-ink-soft">（已讨价）</span>}
                  </span>
                  {enc.haggle && check.ok && (
                    <button type="button" className={BTN} disabled={busy || haggleReason !== null} title={haggleReason ?? undefined} onClick={() => void tradeHaggle('sell', it.id)}>
                      讨价
                    </button>
                  )}
                  <button type="button" className={BTN} disabled={busy || !check.ok} onClick={() => tradeSell(it.id)}>
                    卖出
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function ShopView({ trade, enc }: { trade: TradeUi; enc: TradeEncounter }) {
  const wallet = useGameStore((s) => s.game.wallet)
  const auctionOpen = useGameStore((s) => s.game.market?.auction === 'open')
  const busy = trade.busy !== null
  const t = enc.text
  const market = enc.who === 'market'
  const shop = market ? enc.shop : undefined
  return (
    <>
      {busy && <BusyText busy={trade.busy} />}
      <div className="flex flex-col gap-1">
        {shop && (
          <>
            <div className="flex flex-wrap items-baseline gap-2" data-testid="market-shop">
              <span className="font-serif-cn text-base tracking-widest text-cinnabar">
                {shop.place} · {shop.name}
              </span>
              <span className={`${TAG} border-gold text-gold`}>{shop.kind}</span>
              <SourceTag source={enc.source} />
            </div>
            <p className="m-0 text-xs leading-relaxed text-ink-soft">{shop.desc}</p>
          </>
        )}
        <div className="flex flex-wrap items-baseline gap-2">
          <span className={`font-serif-cn tracking-widest ${shop ? 'text-sm text-ink' : 'text-base text-cinnabar'}`}>{t.nick}</span>
          {enc.who === 'mystic' && <span className={`${TAG} border-gold text-gold`}>神秘商人</span>}
          {!shop && <SourceTag source={enc.source} />}
        </div>
        {t.look && <p className="m-0 text-xs leading-relaxed text-ink-soft">{t.look}</p>}
        <p className="m-0 font-serif-cn text-sm leading-relaxed text-ink">{t.open}</p>
        {(enc.friend || market) && trade.offlineReason && <p className="m-0 text-xs leading-relaxed break-words text-ink-soft">生成失败：{trade.offlineReason}</p>}
      </div>
      {market && auctionOpen && (
        <div className="flex flex-wrap items-center gap-2 rounded-sm border border-cinnabar px-3 py-2" data-testid="market-auction">
          <span className="min-w-0 flex-1 font-serif-cn text-sm tracking-widest text-cinnabar">今日此地有拍卖会</span>
          <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={openAuctionLobby}>
            去拍卖会
          </button>
        </div>
      )}
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs leading-relaxed">
        {enc.friend && (
          <>
            <dt className="text-ink-soft">结算</dt>
            <dd className="m-0 text-ink" data-testid="trade-pay-mode">
              {enc.friend.payMode === 'itemOnly' ? '只愿以物换物' : '钱或物皆可'}
            </dd>
          </>
        )}
        <dt className="text-ink-soft">讨价</dt>
        <dd className="m-0 text-ink" data-testid="trade-haggle">
          {enc.who === 'mystic' ? '神秘商人不讲价，只卖不收' : enc.haggle ? '可以讨价（每件只能讨一次）' : '对方不讲价'}
        </dd>
        <dt className="text-ink-soft">钱包</dt>
        <dd className="m-0 text-ink" data-testid="trade-wallet">
          {formatWallet(wallet)}
        </dd>
      </dl>
      {!enc.friend && !market && (
        <div className="flex flex-wrap items-center gap-2">
          {canRob(enc) && (
            <>
              <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => void tradeRob()}>
                抢夺
              </button>
              <span className="text-xs text-ink-soft" data-testid="trade-risk">
                风险推测：{STRENGTH_GUESS_LABELS[enc.guess]}
              </span>
            </>
          )}
          <button type="button" className={`${BTN} ml-auto`} disabled={busy} onClick={() => tradeLeave('avoid')}>
            绕开
          </button>
        </div>
      )}
      <GoodsList trade={trade} enc={enc} />
      {buysFromPlayer(enc) && <SellList trade={trade} enc={enc} />}
      <button type="button" className={BTN} disabled={busy} onClick={() => tradeLeave('leave')}>
        离开
      </button>
    </>
  )
}

function HaggleView({ trade, view }: { trade: TradeUi; view: Extract<TradeView, { kind: 'haggle' }> }) {
  const choice = view.choice
  return (
    <div className="flex flex-col gap-3" data-testid="trade-haggle-view">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-serif-cn text-base tracking-widest text-cinnabar">
          讨价（{view.side === 'sell' ? '卖出' : trade.encounter?.friend?.payMode === 'itemOnly' ? '置换' : '买入'}）· {view.itemName}
        </span>
        {choice && <SourceTag source={view.source} />}
      </div>
      {!choice ? (
        <BusyText busy={trade.busy} />
      ) : (
        <>
          <p className="m-0 font-serif-cn text-sm leading-relaxed text-ink">{choice.prompt}</p>
          <p className="m-0 text-xs leading-relaxed text-ink-soft">线索：{choice.clue}</p>
          <p className="m-0 text-xs text-ink-soft">选一种开口的方式，每件只能讨一次。</p>
          <div className="flex flex-col gap-2">
            {view.order.map((i, k) => (
              <button key={`${k}-${choice.options[i]!.text}`} type="button" className={OPTION} onClick={() => tradePickHaggle(k)}>
                {choice.options[i]!.text}
              </button>
            ))}
            <button type="button" className={BTN_SOFT} onClick={tradeCancelHaggle}>
              算了，先不讨价
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function DialogView({ view }: { view: Extract<TradeView, { kind: 'dialog' }> }) {
  return (
    <div className="flex flex-col gap-2" data-testid="trade-dialog">
      <p className="m-0 font-serif-cn text-base tracking-widest text-cinnabar">{view.title}</p>
      {view.lines.filter(Boolean).map((line, i) => (
        <p key={i} className={`m-0 text-sm leading-relaxed ${line.startsWith('结算') ? 'text-xs text-ink-soft' : 'font-serif-cn text-ink'}`}>
          {line}
        </p>
      ))}
      <div className="mt-1 flex gap-2">
        {view.buttons.map((b) => (
          <button key={b.label} type="button" className={`${b.primary ? BTN_PRIMARY : BTN} flex-1`} onClick={b.onClick}>
            {b.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** 交易进行中替换行动区：行商、货单、你的行囊、讨价抉择和结局对话 */
export function TradePanel() {
  const trade = useGameStore((s) => s.trade)
  if (!trade) return null
  const enc = trade.encounter
  return (
    <div className={WRAP} data-testid="trade-panel">
      <div className="mx-auto flex max-h-[60dvh] max-w-160 flex-col gap-3 overflow-y-auto overscroll-contain">
        {trade.view.kind === 'dialog' ? (
          <DialogView view={trade.view} />
        ) : trade.view.kind === 'auctionLobby' || trade.view.kind === 'auction' ? (
          <AuctionPanel trade={trade} />
        ) : !enc ? (
          <BusyText busy={trade.busy} />
        ) : trade.view.kind === 'haggle' ? (
          <HaggleView trade={trade} view={trade.view} />
        ) : (
          <ShopView trade={trade} enc={enc} />
        )}
      </div>
    </div>
  )
}
