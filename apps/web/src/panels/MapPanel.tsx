import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { REALM_NUMBERS, currentLocation, locationLabel, scaleName, travelEstimate, type MapCell } from '@cg-game/engine'
import { useGameStore } from '../game/store'
import { canTravelNow, hasUnnamedRegion, runMapTasks, travel } from '../map/flow'
import { placeRegions, squareOf, terrainFill, toPoints, type PlacedRegion } from '../map/layout'

interface View {
  cx: number
  cy: number
  size: number
}

const BTN =
  'min-h-11 rounded-sm border border-gold/60 px-3 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'

/** 各级的格子描边（rank 0 是最小一级）和区域外框描边：粗细、颜色逐级区分 */
const CELL_STROKE = [
  { color: 'var(--ink-soft)', width: 1, opacity: 0.85 },
  { color: 'var(--ink-soft)', width: 1.6, opacity: 0.8 },
  { color: 'var(--ink)', width: 2.4, opacity: 0.55 },
]
const OUTLINE_STROKE = [
  { color: 'var(--gold)', width: 2.2 },
  { color: 'var(--gold)', width: 3 },
]
const LABEL_PX = 34 // 格子名字在 [0, 1000]² 局部坐标里的字号
const MIN_LABEL_SCREEN_PX = 8 // 屏幕上小于这个字号就不画名字，免得糊成一团
const PAD = 1.12 // 缩放到一个区域时四周留白

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** 前往按钮旁：预计路程年数和保底修为 */
function TravelInfo({ cellId }: { cellId: string }) {
  const game = useGameStore((s) => s.game)
  const info = travelEstimate(game, cellId)
  const noExp = (REALM_NUMBERS[game.realm.realmId]?.meditationPerYear ?? 0) === 0
  return (
    <span className="text-xs leading-relaxed text-ink-soft" data-testid="travel-info">
      路程约 {info.years.toLocaleString('zh-CN')} 年（{info.hops} 格）·{' '}
      {noExp ? '游历无保底修为' : info.exp > 0 ? `保底修为约 +${Math.round(info.exp).toLocaleString('zh-CN')}` : '修为已至临破，无保底'}
    </span>
  )
}

export function MapPanel() {
  const game = useGameStore((s) => s.game)
  const canGo = useGameStore(canTravelNow)
  const busyText = useGameStore((s) =>
    s.combat ? '战斗中，不能前往' : s.pendingEvent ? '眼前有事待决，不能前往' : s.mapProgress ? '正在生成地图，不能前往' : null,
  )
  const map = game.map

  const placed = useMemo(() => (map ? placeRegions(map) : []), [map])
  const lowest = placed[placed.length - 1]
  const sig = placed.map((p) => p.region.id).join('|')

  const homeView = useCallback((p: PlacedRegion | undefined): View => {
    if (!p) return { cx: 500, cy: 500, size: 1100 }
    const sq = squareOf(p)
    return { cx: sq.cx, cy: sq.cy, size: sq.size * PAD }
  }, [])

  const [view, setView] = useState<View>(() => homeView(lowest))
  const viewRef = useRef(view)
  viewRef.current = view
  const [selected, setSelected] = useState<{ regionId: string; cellId: string } | null>(null)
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
      const size = from.size * Math.pow(to.size / from.size, e)
      setView({ cx: from.cx + (to.cx - from.cx) * e, cy: from.cy + (to.cy - from.cy) * e, size })
      tween.current = t < 1 ? requestAnimationFrame(step) : null
    }
    tween.current = requestAnimationFrame(step)
  }, [])

  // 地图结构变了（开局、突破、回档）：回到本地视图，清掉选中
  useEffect(() => {
    stopTween()
    setView(homeView(lowest))
    setSelected(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])

  // 量一下 svg 的像素宽度，用来决定名字字号够不够大、位置点画多大
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setPx(el.getBoundingClientRect().width || 280))
    ro.observe(el)
    setPx(el.getBoundingClientRect().width || 280)
    return () => ro.disconnect()
  }, [map === undefined])

  const maxSize = 1100
  const minSize = Math.max(24, lowest ? squareOf(lowest).size * 0.35 : 24)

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
    setView({ cx: x - u * size + size / 2, cy: y - w * size + size / 2, size })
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
  }, [map === undefined, minSize])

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
      setView({ ...v, cx: v.cx - dx * unit, cy: v.cy - dy * unit })
    }
  }
  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId)
  }

  if (!map || !lowest) {
    return <p className="m-0 text-sm leading-relaxed text-ink-soft">天地尚未开辟……</p>
  }

  const here = currentLocation(game)
  const top = placed[0]!
  const sel = selected
    ? (() => {
        const region = map.regions.find((r) => r.id === selected.regionId)
        const cell = region?.cells.find((c) => c.id === selected.cellId)
        return region && cell ? { region, cell } : null
      })()
    : null
  const unnamed = hasUnnamedRegion(game)

  // 缩放按钮：对应可见的三级，从小到大
  const ascending = [...placed].reverse()
  const activeIdx = ascending.reduce(
    (best, p, i) => (Math.abs(Math.log(view.size / homeView(p).size)) < Math.abs(Math.log(view.size / homeView(ascending[best]!).size)) ? i : best),
    0,
  )
  const labelOf = (p: PlacedRegion, i: number) => (i === 0 ? `本地·${scaleName(p.region.level)}` : scaleName(p.region.level))

  const unitPx = view.size / px // 一个屏幕像素 = 多少根坐标单位

  const select = (regionId: string, cell: MapCell) => {
    if (gesture.current.suppressClick) return
    setSelected({ regionId, cellId: cell.id })
  }

  /** 递归画一级：自己的格子，里面再嵌下一级（裁成上一级格子的形状） */
  const renderRegion = (i: number): React.ReactNode => {
    const p = placed[i]
    if (!p) return null
    const { region, transform: t, rank } = p
    const cellStroke = CELL_STROKE[Math.min(rank, CELL_STROKE.length - 1)]!
    const outline = OUTLINE_STROKE[Math.min(rank, OUTLINE_STROKE.length - 1)]!
    const showLabels = LABEL_PX * t.k * (px / view.size) >= MIN_LABEL_SCREEN_PX
    const walkable = rank === 0
    return (
      <g key={region.id} clipPath={p.clip ? `url(#clip-${region.id})` : undefined} data-region-level={region.level}>
        {p.clip && <polygon points={toPoints(p.clip)} fill="var(--paper)" />}
        <g transform={`matrix(${t.k} 0 0 ${t.k} ${t.tx} ${t.ty})`}>
          {region.cells.map((c) => {
            const isHere = walkable && c.id === map.locationCellId
            const isSel = selected?.regionId === region.id && selected.cellId === c.id
            return (
              <polygon
                key={c.id}
                data-cell={c.id}
                data-terrain={c.terrain}
                points={toPoints(c.polygon)}
                fill={terrainFill(c.terrain)}
                fillOpacity={0.5}
                stroke={isSel ? 'var(--cinnabar)' : cellStroke.color}
                strokeOpacity={isSel ? 1 : cellStroke.opacity}
                strokeWidth={isSel ? 2.4 : isHere ? cellStroke.width + 0.8 : cellStroke.width}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
                className="cursor-pointer"
                onClick={() => select(region.id, c)}
              />
            )
          })}
          {showLabels &&
            region.cells.map((c) => (
              <text
                key={`t-${c.id}`}
                x={c.center[0]}
                y={c.center[1]}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={LABEL_PX}
                className="pointer-events-none font-serif-cn"
                fill="var(--ink)"
                stroke="var(--paper)"
                strokeWidth={4}
                strokeLinejoin="round"
                paintOrder="stroke"
              >
                {c.name}
              </text>
            ))}
        </g>
        {renderRegion(i + 1)}
        {p.clip && (
          <polygon
            points={toPoints(p.clip)}
            fill="none"
            stroke={outline.color}
            strokeWidth={outline.width}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
        )}
      </g>
    )
  }

  const heroCenter = here
    ? (() => {
        const [x, y] = here.cell.center
        return [lowest.transform.k * x + lowest.transform.tx, lowest.transform.k * y + lowest.transform.ty] as const
      })()
    : null

  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="map-panel">
      <div className="flex flex-col gap-1">
        <div className="font-serif-cn text-base tracking-widest" data-testid="map-location">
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
        {ascending.map((p, i) => (
          <button
            key={p.region.id}
            type="button"
            aria-pressed={i === activeIdx}
            onClick={() => animateTo(homeView(p))}
            className={`min-h-11 min-w-0 flex-1 truncate rounded-sm border px-1 font-serif-cn text-xs tracking-wider focus-visible:outline-2 focus-visible:outline-gold ${
              i === activeIdx ? 'border-cinnabar text-cinnabar' : 'border-line text-ink-soft hover:bg-line/50'
            }`}
          >
            {labelOf(p, i)}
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
      >
        <defs>
          {placed.map((p) => p.clip && (
            <clipPath key={p.region.id} id={`clip-${p.region.id}`}>
              <polygon points={toPoints(p.clip)} />
            </clipPath>
          ))}
        </defs>
        {renderRegion(0)}
        {heroCenter && (
          <g pointerEvents="none" data-testid="map-hero">
            <circle cx={heroCenter[0]} cy={heroCenter[1]} r={9 * unitPx} fill="none" stroke="var(--cinnabar)" strokeWidth={1.5 * unitPx} opacity={0.6} />
            <circle cx={heroCenter[0]} cy={heroCenter[1]} r={4.5 * unitPx} fill="var(--cinnabar)" stroke="var(--paper)" strokeWidth={1.2 * unitPx} />
          </g>
        )}
      </svg>
      <p className="m-0 text-xs leading-relaxed text-ink-soft">
        {scaleName(top.region.level)}·{top.region.name}　滚轮 / 双指缩放，拖拽平移，点格子查看
      </p>

      {sel && (
        <section aria-label="地点信息" data-testid="cell-card" className="fade-in flex flex-col gap-2 rounded-sm border border-line bg-paper px-3 py-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-serif-cn text-base tracking-widest" data-testid="cell-name">
              {sel.cell.name}
            </span>
            <span className="rounded-sm border border-line px-1.5 py-0.5 text-xs tracking-widest text-ink-soft">{sel.cell.terrain}</span>
          </div>
          <p className="m-0 text-xs leading-relaxed text-ink-soft">{sel.cell.description.trim() || '尚未探明。'}</p>
          <p className="m-0 text-xs text-ink-soft">
            所属：{sel.region.name}（{scaleName(sel.region.level)}）
          </p>
          {sel.region.id === lowest.region.id ? (
            sel.cell.id === map.locationCellId ? (
              <span className="self-start rounded-sm border border-cinnabar px-2 py-1 text-xs tracking-widest text-cinnabar">你在这里</span>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={BTN}
                  disabled={!canGo}
                  onClick={() => {
                    setSelected(null)
                    void travel(sel.cell.id)
                  }}
                >
                  前往
                </button>
                {!canGo && busyText && <span className="text-xs text-ink-soft">{busyText}</span>}
                <TravelInfo cellId={sel.cell.id} />
              </div>
            )
          ) : (
            <p className="m-0 text-xs text-ink-soft">这是{scaleName(sel.region.level - 1)}级的地方，只能远观，游历要在本地的{scaleName(lowest.region.level - 1)}之间走动。</p>
          )}
        </section>
      )}

      <section aria-label="可前往的地点" className="flex flex-col gap-1.5">
        <h3 className="m-0 font-serif-cn text-xs tracking-[0.3em] text-ink-soft">本地地点</h3>
        <div className="flex flex-wrap gap-1.5">
          {lowest.region.cells.map((c) => {
            const isHere = c.id === map.locationCellId
            return (
              <button
                key={c.id}
                type="button"
                data-testid="cell-chip"
                onClick={() => setSelected({ regionId: lowest.region.id, cellId: c.id })}
                className={`min-h-9 rounded-sm border px-2 text-xs tracking-wider focus-visible:outline-2 focus-visible:outline-gold ${
                  isHere ? 'border-cinnabar text-cinnabar' : 'border-line text-ink-soft hover:bg-line/50'
                }`}
              >
                {c.name}
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}
