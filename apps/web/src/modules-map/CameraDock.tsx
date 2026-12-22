import { useEffect, useRef } from 'react'

/** 镜头按钮的动作：放大、缩小、向左转、向右转、俯视、平视、重置 */
export type CamOp = 'zoomIn' | 'zoomOut' | 'left' | 'right' | 'top' | 'level' | 'reset'

/**
 * 执行一次镜头动作。dt 为 null：单击的一步；dt 为秒数：按住时每帧连续执行（只有缩放和左右转支持连续）。
 */
export type CamAction = (op: CamOp, dt: number | null) => void

const BUTTONS: Array<{ op: CamOp; icon: string; label: string; hold: boolean }> = [
  { op: 'zoomIn', icon: '＋', label: '放大', hold: true },
  { op: 'zoomOut', icon: '－', label: '缩小', hold: true },
  { op: 'left', icon: '⟲', label: '向左转', hold: true },
  { op: 'right', icon: '⟳', label: '向右转', hold: true },
  { op: 'top', icon: '俯', label: '俯视', hold: false },
  { op: 'level', icon: '平', label: '平视', hold: false },
  { op: 'reset', icon: '⌂', label: '重置视角', hold: false },
]

/** 按下后多久开始连续执行（毫秒）；在此之前松开就只算单击的一步 */
const HOLD_DELAY = 260

interface Props {
  action: CamAction
  /** 距右边缘的像素（宽屏详情面板打开时让到面板左边） */
  right: number
  hidden: boolean
}

/** 右下角的悬浮镜头按钮组（夜空玻璃风格），按住可连续转动 / 缩放 */
export function CameraDock({ action, right, hidden }: Props) {
  const actionRef = useRef(action)
  actionRef.current = action
  const holdRef = useRef<{ op: CamOp; raf: number; timer: number; last: number } | null>(null)

  const stop = () => {
    const h = holdRef.current
    if (!h) return
    window.clearTimeout(h.timer)
    cancelAnimationFrame(h.raf)
    holdRef.current = null
  }
  useEffect(() => stop, [])

  const start = (op: CamOp, hold: boolean) => {
    stop()
    actionRef.current(op, null)
    if (!hold) return
    const h = { op, raf: 0, timer: 0, last: 0 }
    holdRef.current = h
    h.timer = window.setTimeout(() => {
      h.last = performance.now()
      const loop = () => {
        if (holdRef.current !== h) return
        const now = performance.now()
        actionRef.current(op, Math.min(0.1, (now - h.last) / 1000))
        h.last = now
        h.raf = requestAnimationFrame(loop)
      }
      h.raf = requestAnimationFrame(loop)
    }, HOLD_DELAY)
  }

  return (
    <div
      role="toolbar"
      aria-label="镜头"
      className={`absolute bottom-3 z-10 flex flex-col gap-1.5 ${hidden ? 'hidden' : ''}`}
      style={{ right }}
    >
      {BUTTONS.map((b) => (
        <button
          key={b.op}
          type="button"
          title={b.label}
          aria-label={b.label}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture?.(e.pointerId)
            start(b.op, b.hold)
          }}
          onPointerUp={stop}
          onPointerCancel={stop}
          onLostPointerCapture={stop}
          onKeyDown={(e) => {
            // 键盘聚焦到按钮时，回车 / 空格执行一步
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              e.stopPropagation()
              actionRef.current(b.op, null)
            }
          }}
          className="mm-btn mm-dock-btn inline-flex size-10 items-center justify-center rounded-lg text-base select-none"
        >
          <span aria-hidden>{b.icon}</span>
        </button>
      ))}
    </div>
  )
}

/** 画面角落的一行操作提示（很淡，不拦截鼠标）；触屏 / 窄屏用触摸版 */
export function ControlHint({ touch, hidden }: { touch: boolean; hidden: boolean }) {
  return (
    <p
      className={`mm-hint pointer-events-none absolute top-[72px] left-3 z-10 m-0 text-[11px] tracking-wider ${hidden ? 'hidden' : ''}`}
    >
      {touch ? '单指拖动旋转 · 双指捏合缩放 / 平移 · 双击聚焦' : '左键拖动旋转 · 右键拖动平移 · 滚轮缩放 · 双击聚焦'}
    </p>
  )
}
