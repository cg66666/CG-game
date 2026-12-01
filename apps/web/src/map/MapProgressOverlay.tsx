import { useGameStore } from '../game/store'

/** 生成地图时盖住整个界面的遮罩：「天地初开……（1/3）」 */
export function MapProgressOverlay() {
  const p = useGameStore((s) => s.mapProgress)
  if (!p) return null
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-busy="true"
      aria-labelledby="map-progress-title"
      data-testid="map-progress"
      className="fixed inset-0 z-40 grid place-items-center bg-paper/90 p-6"
    >
      <div className="fade-in flex max-w-sm flex-col items-center gap-4 text-center">
        <h2 id="map-progress-title" className="m-0 font-serif-cn text-3xl tracking-[0.3em] text-ink">
          {p.title}……
        </h2>
        <p role="status" className="m-0 text-sm tracking-widest text-ink-soft">
          （{Math.min(p.done + 1, p.total)}/{p.total}）
        </p>
        <div
          role="progressbar"
          aria-label="地图生成进度"
          aria-valuemin={0}
          aria-valuemax={p.total}
          aria-valuenow={p.done}
          className="h-1.5 w-48 overflow-hidden rounded-sm border border-line bg-paper-2"
        >
          <div className="h-full bg-gold/70 transition-[width]" style={{ width: `${(p.done / p.total) * 100}%` }} />
        </div>
      </div>
    </div>
  )
}
