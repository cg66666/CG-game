import { checkBid, checkConsign, currentLot, formatWallet, itemMetaText, pendingOf, priceText, type Auction, type AuctionLot, type BidKind } from '@cg-game/engine'
import { useEffect, useRef } from 'react'
import { useGameStore, type TradeUi } from '../game/store'
import { AiLoading } from '../shell/AiLoading'
import { auctionBid, auctionNext, auctionPass, beginAuction, leaveAuction, leaveLobby, pickConsign } from './auctionFlow'

const BTN =
  'min-h-11 rounded-sm border border-gold/60 px-3 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'
const BTN_PRIMARY =
  'min-h-11 rounded-sm bg-cinnabar px-3 font-serif-cn text-sm tracking-widest text-paper focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50'
const BTN_SOFT =
  'min-h-11 rounded-sm border border-line px-3 text-xs tracking-widest text-ink-soft hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50'
const TAG = 'rounded-sm border px-1.5 py-0.5 text-xs tracking-widest'
const SECTION = 'm-0 text-xs tracking-[0.3em] text-ink-soft'
const TITLE = 'font-serif-cn text-base tracking-widest text-cinnabar'
const ORDINALS = ['第一件', '第二件', '第三件']

/** 按钮点一下只算一次：连点的第二下（detail > 1）不理，免得多出一口价，或点到换上来的下一个按钮 */
const once = (run: () => void) => (e: { detail: number }) => {
  if (e.detail <= 1) run()
}

function Wallet() {
  const wallet = useGameStore((s) => s.game.wallet)
  return <p className="m-0 text-xs break-words text-ink-soft">钱包：{formatWallet(wallet)}</p>
}

/** 开场前：挑一件寄拍（可不选） */
function Lobby({ consign, busy }: { consign: string | null; busy: boolean }) {
  const game = useGameStore((s) => s.game)
  return (
    <div className="flex flex-col gap-3" data-testid="auction-lobby">
      <div className="flex flex-col gap-1">
        <span className={TITLE}>拍卖会</span>
        <p className="m-0 text-xs leading-relaxed text-ink-soft">共三件拍品，价高者得，不能讨价。开场前可从行囊里寄拍一件。</p>
        <Wallet />
      </div>
      <section aria-label="寄拍" className="flex flex-col gap-2">
        <h3 className={SECTION}>寄拍（可不选）</h3>
        {game.inventory.length === 0 ? (
          <p className="m-0 text-sm text-ink-soft">行囊空空。</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {game.inventory.map((it) => {
              const check = checkConsign(game, it.id)
              const on = consign === it.id
              return (
                <li key={it.id}>
                  <button
                    type="button"
                    data-testid="auction-consign-item"
                    aria-pressed={on}
                    className={`flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 py-2 text-left ${on ? BTN_PRIMARY : BTN_SOFT}`}
                    disabled={busy || !check.ok}
                    onClick={once(() => pickConsign(it.id))}
                  >
                    <span className="font-serif-cn text-sm">{it.name}</span>
                    <span>{itemMetaText(pendingOf(it))}</span>
                    {!check.ok && <span className="w-full">{check.reason}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>
      <div className="flex gap-2">
        <button type="button" className={`${BTN} flex-1`} disabled={busy} onClick={once(leaveLobby)}>
          回铺子
        </button>
        <button type="button" className={`${BTN_PRIMARY} flex-1`} disabled={busy} onClick={once(() => void beginAuction())}>
          开场
        </button>
      </div>
    </div>
  )
}

const leaderName = (auction: Auction, leader: number | 'player') => (leader === 'player' ? '你' : (auction.guests[leader]?.name ?? '场上客人'))

function LotCard({ auction, lot }: { auction: Auction; lot: AuctionLot }) {
  return (
    <div className="rounded-sm border border-line px-3 py-2 text-sm break-words" data-testid="auction-lot">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-serif-cn text-base tracking-widest">{lot.data.name}</span>
        <span className={`${TAG} border-gold text-gold`}>{lot.data.kind}</span>
        {lot.consignedItemId !== undefined && <span className={`${TAG} border-cinnabar text-cinnabar`}>你的寄拍</span>}
      </div>
      <p className="m-0 mt-1 text-xs text-ink-soft">{itemMetaText(lot.item)}</p>
      <p className="m-0 mt-1 text-xs leading-relaxed text-ink-soft">{lot.data.description}</p>
      <p className="m-0 mt-2 text-sm text-ink" data-testid="auction-price">
        {lot.sold
          ? lot.sold.to === null
            ? '流拍'
            : `成交价 ${priceText(lot.sold.price, lot.item.grade)} · ${lot.sold.to === 'player' ? '你' : leaderName(auction, lot.sold.to)}拍得`
          : lot.leader === null
            ? `起拍价 ${priceText(lot.start, lot.item.grade)}`
            : `当前价 ${priceText(lot.price, lot.item.grade)} · ${leaderName(auction, lot.leader)}领先`}
      </p>
    </div>
  )
}

function Guests({ auction, lot }: { auction: Auction; lot: AuctionLot }) {
  const hints = lot.bidders.filter((b) => b.hint && !b.out)
  return (
    <section aria-label="来客" className="flex flex-col gap-1">
      <ul className="m-0 flex list-none flex-wrap gap-1 p-0">
        {lot.bidders.map((b) => (
          <li key={b.guest} className={`${TAG} border-line ${b.out ? 'text-ink-soft line-through opacity-50' : 'text-ink'}`}>
            {auction.guests[b.guest]?.name}
            {b.out && <span className="sr-only">（已退出）</span>}
          </li>
        ))}
      </ul>
      {hints.map((b) => (
        <p key={b.guest} className="m-0 text-xs leading-relaxed text-ink-soft">
          {b.hint}
        </p>
      ))}
    </section>
  )
}

/** 场上动静：最新的在下面，有新行时滚到底 */
function Log({ lot }: { lot: AuctionLot }) {
  const ref = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lot.id, lot.log.length])
  return (
    <ul ref={ref} aria-live="polite" data-testid="auction-log" className="m-0 max-h-28 shrink-0 list-none overflow-y-auto rounded-sm border border-line px-3 py-2 text-xs leading-relaxed break-words text-ink">
      {lot.log.map((line, i) => (
        <li key={`${lot.id}-${i}`}>{line}</li>
      ))}
    </ul>
  )
}

/** 当前这件的出价按钮 */
function Bids({ auction, lot, busy }: { auction: Auction; lot: AuctionLot; busy: boolean }) {
  const game = useGameStore((s) => s.game)
  const kinds: BidKind[] = lot.leader === null ? ['open'] : ['small', 'big']
  const options = kinds.map((kind) => ({ kind, check: checkBid(game, auction, kind) }))
  const reasons = [...new Set(options.flatMap(({ check }) => (check.ok ? [] : [check.reason])))]
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-2">
        {options.map(({ kind, check }) => (
          <button key={kind} type="button" data-testid={`auction-bid-${kind}`} className={`${BTN_PRIMARY} flex-1`} disabled={busy || !check.ok} onClick={once(() => auctionBid(kind))}>
            {kind === 'open' ? '以起拍价开口' : `${kind === 'small' ? '小加' : '大加'}${check.ok ? ` → ${priceText(check.price, lot.item.grade)}` : ''}`}
          </button>
        ))}
        <button type="button" data-testid="auction-pass" className={BTN} disabled={busy} onClick={once(auctionPass)}>
          放弃
        </button>
      </div>
      {reasons.map((r) => (
        <p key={r} className="m-0 text-xs text-cinnabar">
          {r}
        </p>
      ))}
    </div>
  )
}

/** 本场小结 */
function Summary({ auction }: { auction: Auction }) {
  return (
    <section aria-label="本场小结" className="flex flex-col gap-1">
      <h3 className={SECTION}>本场小结</h3>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs leading-relaxed break-words text-ink">
        {auction.lots.map((l) => {
          const sold = l.sold
          const price = sold ? priceText(sold.price, l.item.grade) : ''
          return (
            <li key={l.id}>
              {l.data.name}：
              {!sold
                ? '未开拍'
                : sold.to === null
                  ? '流拍'
                  : sold.to === 'player'
                    ? `你以 ${price} 拍得`
                    : l.consignedItemId !== undefined
                      ? `寄拍成交，进账 ${price}`
                      : `${leaderName(auction, sold.to)}以 ${price} 拍得`}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Room({ trade, auction }: { trade: TradeUi; auction: Auction }) {
  const busy = trade.busy !== null
  const done = auction.phase === 'done'
  const lot = currentLot(auction) ?? auction.lots[auction.lots.length - 1] ?? null
  // 生成文字、交手期间只显示忙碌提示
  if (trade.busy !== null) {
    return (
      <div className="flex flex-col gap-2" data-testid="auction-panel">
        <span className={TITLE}>拍卖会</span>
        <AiLoading key={trade.busy} text={trade.busy.replace(/[.…。]+$/, '')} />
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3" data-testid="auction-panel">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className={TITLE}>{auction.text.house}</span>
          {!done && (
            <span className="text-xs text-ink-soft">
              {ORDINALS[auction.index] ?? `第 ${auction.index + 1} 件`} / 共 {auction.lots.length} 件
            </span>
          )}
          {auction.source === 'offline' && <span className="text-xs text-ink-soft">离线示例</span>}
        </div>
        {trade.offlineReason && <p className="m-0 text-xs leading-relaxed break-words text-ink-soft">生成失败：{trade.offlineReason}</p>}
        <Wallet />
      </div>
      {lot && (
        <>
          <LotCard auction={auction} lot={lot} />
          <Guests auction={auction} lot={lot} />
          <Log lot={lot} />
        </>
      )}
      {done ? (
        <>
          <p className="m-0 font-serif-cn text-sm leading-relaxed text-ink">{auction.text.close}</p>
          <Summary auction={auction} />
          <button type="button" data-testid="auction-leave" className={BTN_PRIMARY} disabled={busy} onClick={once(leaveAuction)}>
            散场离开
          </button>
        </>
      ) : (
        <>
          {lot &&
            (lot.state === 'ended' ? (
              <button type="button" data-testid="auction-next" className={BTN_PRIMARY} disabled={busy} onClick={once(auctionNext)}>
                下一件
              </button>
            ) : (
              <Bids auction={auction} lot={lot} busy={busy} />
            ))}
          <button type="button" data-testid="auction-leave" className={BTN_SOFT} disabled={busy || lot?.state === 'bidding'} onClick={once(leaveAuction)}>
            提前离场
          </button>
        </>
      )}
    </div>
  )
}

/** 拍卖会：开场前挑寄拍、竞价、逐件结果（view.kind 为 auctionLobby / auction 时由 TradePanel 渲染） */
export function AuctionPanel({ trade }: { trade: TradeUi }) {
  if (trade.view.kind === 'auctionLobby') return <Lobby consign={trade.view.consign} busy={trade.busy !== null} />
  return trade.auction ? <Room trade={trade} auction={trade.auction} /> : null
}
