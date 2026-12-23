import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import {
  MAP_DETAIL_RETRY,
  REALM_NUMBERS,
  cellKnowledge,
  cellPathText,
  currentLocation,
  geoMapOf,
  boundsOf,
  hasUnnamedRegion,
  locationChain,
  locationLabel,
  marketCellIds,
  scaleName,
  travelEstimate,
  wanderEstimate,
  type DetailFailure,
  type GeoCell,
  type GeoMap,
  type GeoRegion,
} from '@cg-game/engine'
import { useGameStore, type MapDetailState } from '../game/store'
import { canTravelNow, retryDetail, runMapTasks, travel, wanderIn } from '../map/flow'
import { fitView, pickAt, terrainFill, toPoints, viewOf, type View } from '../map/layout'
import { visitMarket } from '../trade/flow'

const BTN =
  'min-h-11 rounded-sm border border-gold/60 px-3 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'

/** 各级格子的描边（rank 0 是最低一级，最细、最淡；越往上越粗越深）：粗细、颜色逐级区分 */
const CELL_STROKE = [
  { color: 'var(--ink-soft)', width: 0.8, opacity: 0.4 },
  { color: 'var(--gold)', width: 1.5, opacity: 0.8 },
  { color: 'var(--ink)', width: 2.4, opacity: 0.6 },
]
const LABEL_FONT_PX = 11 // 地名的屏幕字号：固定，不随缩放变化
const LABEL_RANK_MIN_PX = 46 // 一级格子的平均边长在屏幕上不小于这个值，才在这一级写地名
const MARKET_MARK_PX = 7 // 市集方印的屏幕边长
const CLICK_RANK_MIN_PX = 14 // 点击选中这一级格子，要求它在屏幕上不小于这个边长，否则退到更粗的一级
const ROOT_SIZE = 1000 // 最高一级区域是 [0, 1000]²，视图不会超出它

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const homeView = (region: GeoRegion): View => viewOf(region)

/** 当前缩放下哪一级的格子最合适：平均边长在屏幕上不小于 minPx 的最低一级；都不够就取最高一级 */
function rankFor(geo: GeoMap, size: number, px: number, minPx: number): number {
  const r = geo.cellSizeByRank.findIndex((c) => (c * px) / size >= minPx)
  return r < 0 ? geo.cellSizeByRank.length - 1 : r
}

/**
 * 静态几何层：整棵树的所有格子（约 400 个多边形），全部用全局坐标直接画，没有裁剪也没有嵌套变换，只依赖地图本身（memo）。
 * 最低一级的格子铺底色（正好拼满 [0, 1000]²），再按级别由低到高叠各级的描边：越高越粗，最高一级最后画、压在最上面。
 */
const MapLayers = memo(function MapLayers({ geo }: { geo: GeoMap }) {
  const ranks = geo.cellSizeByRank.length
  return (
    <>
      {Array.from({ length: ranks }, (_, rank) => {
        const stroke = CELL_STROKE[Math.min(rank, CELL_STROKE.length - 1)]!
        const cells = geo.regions.filter((r) => r.rank === rank).flatMap((r) => r.cells)
        return (
          <g key={rank} data-rank={rank} pointerEvents="none">
            {cells.map((c) => (
              <polygon
                key={c.id}
                data-cell={c.id}
                data-terrain={rank === 0 ? c.terrain : undefined}
                points={toPoints(c.polygon)}
                fill={rank === 0 ? terrainFill(c.terrain) : 'none'}
                fillOpacity={rank === 0 ? 0.5 : undefined}
                stroke={stroke.color}
                strokeOpacity={stroke.opacity}
                strokeWidth={stroke.width}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
        )
      })}
    </>
  )
})

/** 名字层：只给当前缩放对应的那一级格子写名字，字号是固定的屏幕大小；格子太小放不下的不写，所以不会互相压住 */
function Labels({ geo, view, px }: { geo: GeoMap; view: View; px: number }) {
  const rank = rankFor(geo, view.size, px, LABEL_RANK_MIN_PX)
  const unit = view.size / px // 一个屏幕像素 = 多少全局坐标单位
  const font = LABEL_FONT_PX * unit
  const half = view.size / 2
  const out: ReactNode[] = []
  for (const r of geo.regions) {
    if (r.rank !== rank) continue
    const b = r.bounds
    if (b.x > view.cx + half || b.x + b.w < view.cx - half || b.y > view.cy + half || b.y + b.h < view.cy - half) continue
    for (const c of r.cells) {
      if (Math.abs(c.center[0] - view.cx) > half || Math.abs(c.center[1] - view.cy) > half) continue
      const cb = boundsOf(c.polygon)
      // 放得下才写：宽要容得下全部字，高要容得下一行
      if (cb.w * 0.8 < c.name.length * font || cb.h * 0.8 < font * 1.4) continue
      out.push(
        <text
          key={c.id}
          x={c.center[0]}
          y={c.center[1]}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={font}
          className="pointer-events-none font-serif-cn"
          fill="var(--ink)"
          stroke="var(--paper)"
          strokeWidth={font * 0.18}
          strokeLinejoin="round"
          paintOrder="stroke"
        >
          {c.name}
        </text>,
      )
    }
  }
  return <>{out}</>
}

/** 市集方印：画在地名上方；只画视图里的，最低一级的地名能显示时才画 */
function MarketMarks({ geo, view, px, ids }: { geo: GeoMap; view: View; px: number; ids: ReadonlySet<string> }) {
  if (rankFor(geo, view.size, px, LABEL_RANK_MIN_PX) !== 0) return null
  const unit = view.size / px
  const side = MARKET_MARK_PX * unit
  const half = view.size / 2
  return (
    <g pointerEvents="none">
      {[...ids].map((id) => {
        const c = geo.cellById.get(id)
        if (!c || Math.abs(c.center[0] - view.cx) > half || Math.abs(c.center[1] - view.cy) > half) return null
        return (
          <rect
            key={id}
            data-testid="map-market"
            x={c.center[0] - side / 2}
            y={c.center[1] - 17 * unit}
            width={side}
            height={side}
            rx={unit}
            fill="var(--cinnabar)"
            stroke="var(--paper)"
            strokeWidth={1.2 * unit}
          />
        )
      })}
    </g>
  )
}

/** 地点名后的「市」字小标记 */
function MarketTag() {
  return (
    <span title="市集" className="ml-1 inline-block rounded-sm border border-cinnabar px-0.5 text-[10px] leading-tight text-cinnabar">
      市
    </span>
  )
}

/** 主角就在市集时的入口按钮 */
function MarketButton({ canGo }: { canGo: boolean }) {
  return (
    <button type="button" className={BTN} disabled={!canGo} onClick={() => void visitMarket()}>
      逛市集
    </button>
  )
}

/** 前往按钮旁：预计路程年数和保底修为 */
function TravelInfo({ cellId }: { cellId: string }) {
  const game = useGameStore((s) => s.game)
  const info = travelEstimate(game, cellId)
  const noExp = (REALM_NUMBERS[game.realm.realmId]?.meditationPerYear ?? 0) === 0
  return (
    <span className="text-xs leading-relaxed text-ink-soft" data-testid="travel-info">
      路程约 {info.years.toLocaleString('zh-CN')} 年 ·{' '}
      {noExp ? '游历无保底修为' : info.exp > 0 ? `保底修为约 +${Math.round(info.exp).toLocaleString('zh-CN')}` : '修为已至临破，无保底'}
    </span>
  )
}

/** 在某片乡野游历的按钮和预计：就在此地，或要先赶路几年 */
function WanderAction({ regionId, label, canGo, busyText }: { regionId: string; label: string; canGo: boolean; busyText: string | null }) {
  const game = useGameStore((s) => s.game)
  const est = wanderEstimate(game, regionId)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={BTN} disabled={!canGo} onClick={() => void wanderIn(regionId)}>
        {label}
      </button>
      <span className="text-xs leading-relaxed text-ink-soft" data-testid="wander-info">
        {est.local ? '就在此地' : `路程约 ${est.years.toLocaleString('zh-CN')} 年`}
      </span>
      {!canGo && busyText && <span className="w-full text-xs text-ink-soft">{busyText}</span>}
    </div>
  )
}

/**
 * 描述的显示（信息卡和「当前所在」共用）：没去过的地方只写「尚未踏足，不知详情」（特点也不透露）；
 * 去过的地方显示描述；详细描述还没生成时显示「正在打听……」（失败了会自动重试）；
 * 失败满次数才显示「打听未果」和重试按钮；没有在打听也没有失败记录（比如还没配置 LLM）给一个手动打听的按钮。
 */
function CellDescription({ know, pending, failure }: { know: ReturnType<typeof cellKnowledge>; pending: boolean; failure: DetailFailure | undefined }) {
  const CLS = 'm-0 text-xs leading-relaxed text-ink-soft'
  const retryBtn = (label: string) => (
    <button
      type="button"
      onClick={() => retryDetail(know.detailKey!)}
      className="text-cinnabar underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-gold"
    >
      {label}
    </button>
  )
  if (!know.known) return <p className={CLS}>尚未踏足，不知详情。</p>
  if (know.text) return <p className={CLS}>{know.text}</p>
  if (know.slot === 'description' || !know.detailKey) return <p className={CLS}>尚无描述。</p>
  if (failure && failure.count >= MAP_DETAIL_RETRY.maxFailures && !pending) {
    return (
      <p className={CLS}>
        打听未果{failure.error ? `（${failure.error}）` : ''}。{retryBtn('重试')}
      </p>
    )
  }
  if (pending || failure) {
    return (
      <p className={CLS} role="status">
        正在打听……
      </p>
    )
  }
  return <p className={CLS}>还没有打听到。{retryBtn('打听')}</p>
}

/** 地图下方的「当前所在」：从小到大依次列出当前地点、所在乡野、所在郡县的名字、地形和描述，可折叠，默认展开地点和乡野 */
function CurrentPlace({ game, mapDetail, inMarket, canGo }: { game: Parameters<typeof locationChain>[0]; mapDetail: MapDetailState; inMarket: boolean; canGo: boolean }) {
  const chain = locationChain(game)
  const [open, setOpen] = useState<Record<number, boolean>>({})
  return (
    <section aria-label="当前所在" data-testid="current-place" className="flex flex-col gap-1.5">
      <h3 className="m-0 font-serif-cn text-xs tracking-[0.3em] text-ink-soft">当前所在</h3>
      {inMarket && (
        <div className="self-start">
          <MarketButton canGo={canGo} />
        </div>
      )}
      {chain.map(({ cell, region }, i) => {
        const know = cellKnowledge(game, cell)
        const isOpen = open[i] ?? i < 2
        return (
          <div key={cell.id} className="flex flex-col gap-1 rounded-sm border border-line bg-paper px-3 py-2" data-testid="current-place-item">
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpen((o) => ({ ...o, [i]: !isOpen }))}
              className="flex min-h-9 items-center gap-1.5 text-left text-xs tracking-wider text-ink-soft focus-visible:outline-2 focus-visible:outline-gold"
            >
              <span aria-hidden className="w-3 text-center">
                {isOpen ? '▾' : '▸'}
              </span>
              <span>{scaleName(region.level - 1)}</span>
              <span className="font-serif-cn text-sm text-ink">{cell.name}</span>
              <span className="rounded-sm border border-line px-1.5 py-0.5">{cell.terrain}</span>
            </button>
            {isOpen && (
              <div className="pl-4">
                <CellDescription know={know} pending={!!know.detailKey && mapDetail.pending.includes(know.detailKey)} failure={know.detailKey ? mapDetail.failed[know.detailKey] : undefined} />
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}

/** 信息卡里「所在乡野」那一行：按可见规则，看不到的写「尚未踏足」 */
const areaText = (k: ReturnType<typeof cellKnowledge>): string => (!k.known ? '尚未踏足' : (k.text ?? '正在打听……'))

const CHIP = (active: boolean) =>
  `min-h-9 rounded-sm border px-2 text-xs tracking-wider focus-visible:outline-2 focus-visible:outline-gold ${
    active ? 'border-cinnabar text-cinnabar' : 'border-line text-ink-soft hover:bg-line/50'
  }`

/** 地点列表里的一个区域：点开才渲染下级，三四百个地点不会一次全部平铺 */
function RegionNode({ region, lowest, currentId, markets, onPick, depth }: { region: GeoRegion; lowest: number; currentId: string; markets: ReadonlySet<string>; onPick: (c: GeoCell) => void; depth: number }) {
  const [open, setOpen] = useState(false)
  const isLeafRegion = region.level === lowest
  return (
    <div className="flex flex-col gap-1" style={{ marginLeft: depth > 0 ? 10 : 0 }}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-9 items-center gap-1.5 text-left text-xs tracking-wider text-ink-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-gold"
      >
        <span aria-hidden className="w-3 text-center">
          {open ? '▾' : '▸'}
        </span>
        <span className="font-serif-cn text-ink">{region.name}</span>
        <span>
          （{scaleName(region.level)} · {region.cells.length}）
        </span>
      </button>
      {open &&
        (isLeafRegion ? (
          <div className="flex flex-wrap gap-1.5 pl-4">
            {region.cells.map((c) => (
              <button key={c.id} type="button" data-testid="cell-chip" onClick={() => onPick(c)} className={CHIP(c.id === currentId)}>
                {c.name}
                {markets.has(c.id) && <MarketTag />}
              </button>
            ))}
          </div>
        ) : (
          region.cells.map((c) => c.child && <RegionNode key={c.id} region={c.child} lowest={lowest} currentId={currentId} markets={markets} onPick={onPick} depth={depth + 1} />)
        ))}
    </div>
  )
}

export function MapPanel() {
  const game = useGameStore((s) => s.game)
  const canGo = useGameStore(canTravelNow)
  const busyText = useGameStore((s) =>
    s.combat ? '战斗中，不能前往' : s.trade ? '正在交易，不能前往' : s.social ? '正在与人交谈，不能前往' : s.pendingEvent ? '眼前有事待决，不能前往' : s.mapProgress ? '正在生成地图，不能前往' : null,
  )
  const mapDetail = useGameStore((s) => s.mapDetail)
  const root = game.map?.root
  const geo = useMemo(() => geoMapOf(game), [root, game.seed]) // eslint-disable-line react-hooks/exhaustive-deps
  const markets = useMemo(() => marketCellIds(game), [game.map, game.seed]) // eslint-disable-line react-hooks/exhaustive-deps
  const here = currentLocation(game)
  const chain = locationChain(game) // 从最低一级到最高一级
  const homeKey = geo ? `${geo.root.id}|${geo.lowestLevel}` : ''

  const [view, setView] = useState<View>(() => (chain[0] ? homeView(chain[0].region) : { cx: 500, cy: 500, size: ROOT_SIZE }))
  const viewRef = useRef(view)
  viewRef.current = view
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [px, setPx] = useState(280)
  const svgRef = useRef<SVGSVGElement>(null)
  const tween = useRef<number | null>(null)

  const stopTween = () => {
    if (tween.current !== null) cancelAnimationFrame(tween.current)
    tween.current = null
  }
  useEffect(() => stopTween, [])

  /** 平滑过渡到目标视图（reduced-motion 时直接切换） */
  const animateTo = useCallback((to: View) => {
    stopTween()
    if (reducedMotion()) {
      setView(to)
      return
    }
    const from = viewRef.current
    const t0 = performance.now()
    const dur = 280
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / dur)
      const e = 1 - Math.pow(1 - t, 3)
      // 边长按对数插值，缩放手感均匀
      setView(fitView({ cx: from.cx + (to.cx - from.cx) * e, cy: from.cy + (to.cy - from.cy) * e, size: from.size * Math.pow(to.size / from.size, e) }))
      tween.current = t < 1 ? requestAnimationFrame(step) : null
    }
    tween.current = requestAnimationFrame(step)
  }, [])

  // 当前缩放对应哪一级（0 = 本地）：最近的那一级
  const zoomRank = chain.length
    ? chain.reduce((best, c, i) => (Math.abs(Math.log(view.size / homeView(c.region).size)) < Math.abs(Math.log(view.size / homeView(chain[best]!.region).size)) ? i : best), 0)
    : 0
  const zoomRankRef = useRef(zoomRank)
  zoomRankRef.current = zoomRank

  // 地图结构变了（开局、突破、回档）：回到本地视图，清掉选中
  useEffect(() => {
    stopTween()
    const c = locationChain(useGameStore.getState().game)[0]
    if (c) setView(homeView(c.region))
    setSelectedId(null)
  }, [homeKey])

  // 到了新地点：保持当前缩放的那一级，对准主角现在所在的位置
  const locationId = game.map?.locationCellId
  const firstLoc = useRef(true)
  useEffect(() => {
    if (firstLoc.current) {
      firstLoc.current = false
      return
    }
    const c = locationChain(useGameStore.getState().game)
    const target = c[Math.min(zoomRankRef.current, c.length - 1)]
    if (target) animateTo(homeView(target.region))
  }, [locationId, animateTo])

  // 量一下 svg 的像素宽度，用来决定名字字号够不够大、位置点画多大
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setPx(el.getBoundingClientRect().width || 280))
    ro.observe(el)
    setPx(el.getBoundingClientRect().width || 280)
    return () => ro.disconnect()
  }, [geo === null])

  const maxSize = ROOT_SIZE
  const lowestSize = chain[0] ? homeView(chain[0].region).size : ROOT_SIZE
  const minSize = Math.max(12, lowestSize * 0.3)

  /** 以屏幕上的点 (clientX, clientY) 为不动点缩放到 newSize */
  const zoomAt = (clientX: number, clientY: number, newSize: number) => {
    const el = svgRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const v = viewRef.current
    const size = clamp(newSize, minSize, maxSize)
    const u = (clientX - rect.left) / rect.width
    const w = (clientY - rect.top) / rect.height
    const x = v.cx - v.size / 2 + u * v.size
    const y = v.cy - v.size / 2 + w * v.size
    setView(fitView({ cx: x - u * size + size / 2, cy: y - w * size + size / 2, size }))
  }

  // 滚轮缩放：要阻止页面跟着滚动，必须用非被动监听
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      stopTween()
      zoomAt(e.clientX, e.clientY, viewRef.current.size * Math.exp(e.deltaY * 0.0015))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo === null, minSize])

  // 拖拽平移 + 双指缩放
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef({ moved: 0, suppressClick: false })

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    stopTween()
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 1) gesture.current = { moved: 0, suppressClick: false }
    else {
      // 第二根手指落下：本次手势不再算点击
      gesture.current.suppressClick = true
      for (const id of pointers.current.keys()) e.currentTarget.setPointerCapture(id)
    }
  }
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    const rect = e.currentTarget.getBoundingClientRect()
    const v = viewRef.current
    const unit = v.size / rect.width
    if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.entries()]
      const other = a![0] === e.pointerId ? b![1] : a![1]
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y)
      const d1 = Math.hypot(e.clientX - other.x, e.clientY - other.y)
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (d0 > 0 && d1 > 0) zoomAt((e.clientX + other.x) / 2, (e.clientY + other.y) / 2, v.size * (d0 / d1))
      return
    }
    const dx = e.clientX - prev.x
    const dy = e.clientY - prev.y
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    gesture.current.moved += Math.abs(dx) + Math.abs(dy)
    if (gesture.current.moved > 6) {
      if (!gesture.current.suppressClick) e.currentTarget.setPointerCapture(e.pointerId)
      gesture.current.suppressClick = true
      setView(fitView({ ...v, cx: v.cx - dx * unit, cy: v.cy - dy * unit }))
    }
  }
  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId)
  }

  // 点地图：把点击位置换成全局坐标，选中当前缩放对应那一级的格子（拖拽后的那一下 click 不算）
  const onMapClick = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (gesture.current.suppressClick || !geo) return
    const rect = e.currentTarget.getBoundingClientRect()
    const v = viewRef.current
    const x = v.cx - v.size / 2 + ((e.clientX - rect.left) / rect.width) * v.size
    const y = v.cy - v.size / 2 + ((e.clientY - rect.top) / rect.height) * v.size
    const cell = pickAt(geo, [x, y], rankFor(geo, v.size, rect.width, CLICK_RANK_MIN_PX))
    if (cell) setSelectedId(cell.id)
  }

  /** 从列表里挑一个地点：选中并把视图对准它所在的最低一级区域 */
  const pick = useCallback(
    (c: GeoCell) => {
      setSelectedId(c.id)
      animateTo(homeView(c.region))
    },
    [animateTo],
  )

  if (!geo || !here) {
    return <p className="m-0 text-sm leading-relaxed text-ink-soft">天地尚未开辟……</p>
  }

  const selected = selectedId ? (geo.cellById.get(selectedId) ?? null) : null
  const selectedIsLeaf = selected !== null && !selected.child
  const know = selected ? cellKnowledge(game, selected) : null
  const unnamed = hasUnnamedRegion(game)
  const unitPx = view.size / px // 一个屏幕像素 = 多少根坐标单位
  const hero = here.cell.center
  const inMarket = markets.has(here.cell.id)
  const labelOf = (i: number) => (i === 0 ? `本地·${scaleName(chain[i]!.region.level)}` : scaleName(chain[i]!.region.level))

  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="map-panel">
      <div className="flex flex-col gap-1">
        <div className="font-serif-cn text-base leading-snug tracking-widest" data-testid="map-location">
          {locationLabel(game) ?? '位置未知'}
        </div>
        {unnamed && (
          <button
            type="button"
            onClick={() => void runMapTasks('retry')}
            className="self-start text-left text-xs leading-relaxed text-cinnabar underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-gold"
          >
            地名未生成，点此重试
          </button>
        )}
      </div>

      <div className="flex gap-1.5" role="group" aria-label="地图缩放">
        {chain.map((c, i) => (
          <button
            key={c.region.id}
            type="button"
            aria-pressed={i === zoomRank}
            onClick={() => animateTo(homeView(c.region))}
            className={`min-h-11 min-w-0 flex-1 truncate rounded-sm border px-1 font-serif-cn text-xs tracking-wider focus-visible:outline-2 focus-visible:outline-gold ${
              i === zoomRank ? 'border-cinnabar text-cinnabar' : 'border-line text-ink-soft hover:bg-line/50'
            }`}
          >
            {labelOf(i)}
          </button>
        ))}
      </div>

      <svg
        ref={svgRef}
        role="img"
        aria-label={`地图：${locationLabel(game) ?? ''}`}
        viewBox={`${view.cx - view.size / 2} ${view.cy - view.size / 2} ${view.size} ${view.size}`}
        className="block aspect-square w-full touch-none select-none rounded-sm border border-line bg-paper"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={onMapClick}
      >
        <MapLayers geo={geo} />
        <MarketMarks geo={geo} view={view} px={px} ids={markets} />
        <Labels geo={geo} view={view} px={px} />
        {selected && (
          <g pointerEvents="none">
            {selectedIsLeaf && selected.id !== here.cell.id && (
              <line
                x1={hero[0]}
                y1={hero[1]}
                x2={selected.center[0]}
                y2={selected.center[1]}
                stroke="var(--cinnabar)"
                strokeWidth={1.5}
                strokeDasharray="5 4"
                vectorEffect="non-scaling-stroke"
                opacity={0.7}
              />
            )}
            <polygon
              points={toPoints(selected.polygon)}
              fill="var(--cinnabar)"
              fillOpacity={0.18}
              stroke="var(--cinnabar)"
              strokeWidth={2.4}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        )}
        <g pointerEvents="none" data-testid="map-hero">
          <circle cx={hero[0]} cy={hero[1]} r={9 * unitPx} fill="none" stroke="var(--cinnabar)" strokeWidth={1.5 * unitPx} opacity={0.6} />
          <circle cx={hero[0]} cy={hero[1]} r={4.5 * unitPx} fill="var(--cinnabar)" stroke="var(--paper)" strokeWidth={1.2 * unitPx} />
        </g>
      </svg>
      <p className="m-0 text-xs leading-relaxed text-ink-soft">
        {scaleName(geo.root.level)}·{geo.root.name}（{geo.leaves.length} 处地点）　滚轮 / 双指缩放，拖拽平移，点格子查看；朱砂小方印是市集
      </p>

      {selected && (
        <section aria-label="地点信息" data-testid="cell-card" className="fade-in flex flex-col gap-2 rounded-sm border border-line bg-paper px-3 py-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-serif-cn text-base tracking-widest" data-testid="cell-name">
              {selected.name}
            </span>
            <span className="rounded-sm border border-line px-1.5 py-0.5 text-xs tracking-widest text-ink-soft">{selected.terrain}</span>
            {markets.has(selected.id) && <span className="rounded-sm border border-cinnabar px-1.5 py-0.5 text-xs tracking-widest text-cinnabar">市集</span>}
          </div>
          {know && (
            <CellDescription
              know={know}
              pending={!!know.detailKey && mapDetail.pending.includes(know.detailKey)}
              failure={know.detailKey ? mapDetail.failed[know.detailKey] : undefined}
            />
          )}
          <p className="m-0 text-xs leading-relaxed text-ink-soft" data-testid="cell-path">
            所属：{cellPathText(selected)}
          </p>
          {selectedIsLeaf && selected.region.parentCell && (
            <p className="m-0 text-xs leading-relaxed text-ink-soft" data-testid="cell-area">
              所在{scaleName(selected.region.level)}：{selected.region.parentCell.name}——{areaText(cellKnowledge(game, selected.region.parentCell))}
            </p>
          )}
          {selectedIsLeaf ? (
            selected.id === here.cell.id ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-sm border border-cinnabar px-2 py-1 text-xs tracking-widest text-cinnabar">你在这里</span>
                {inMarket && <MarketButton canGo={canGo} />}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={BTN}
                  disabled={!canGo}
                  onClick={() => {
                    setSelectedId(null)
                    void travel(selected.id)
                  }}
                >
                  前往
                </button>
                <TravelInfo cellId={selected.id} />
                {!canGo && busyText && <span className="w-full text-xs text-ink-soft">{busyText}</span>}
              </div>
            )
          ) : selected.child && selected.child.level === geo.lowestLevel ? (
            <WanderAction regionId={selected.child.id} label="在此游历" canGo={canGo} busyText={busyText} />
          ) : (
            <p className="m-0 text-xs text-ink-soft">这是{scaleName(selected.region.level - 1)}级的地方，只能远观；放大后点里面的地点前往。</p>
          )}
          {selectedIsLeaf && (
            <WanderAction regionId={selected.region.id} label={`在此地所在的${scaleName(selected.region.level)}游历`} canGo={canGo} busyText={null} />
          )}
        </section>
      )}

      <CurrentPlace game={game} mapDetail={mapDetail} inMarket={inMarket} canGo={canGo} />

      <section aria-label="可前往的地点" className="flex flex-col gap-1.5">
        <h3 className="m-0 font-serif-cn text-xs tracking-[0.3em] text-ink-soft">本地地点</h3>
        <div className="flex flex-wrap gap-1.5">
          {here.region.cells.map((c) => (
            <button key={c.id} type="button" data-testid="cell-chip" onClick={() => pick(c)} className={CHIP(c.id === here.cell.id)}>
              {c.name}
              {markets.has(c.id) && <MarketTag />}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
          className="min-h-9 self-start text-xs tracking-wider text-ink-soft underline underline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-gold"
        >
          {showAll ? '收起其他地点' : `更多……（全部 ${geo.leaves.length} 处地点）`}
        </button>
        {showAll && <RegionNode region={geo.root} lowest={geo.lowestLevel} currentId={here.cell.id} markets={markets} onPick={pick} depth={0} />}
      </section>
    </div>
  )
}
