import { useEffect, useState } from 'react'

const SHOW_SECONDS_AFTER = 3
const SLOW_AFTER = 20

/**
 * AI 生成中的加载提示：提示文字 + 墨点动画；超过 3 秒显示已等秒数，超过 20 秒提示模型较慢。
 * startedAt 缺省为组件挂载时间；换阶段想重新计时就给组件换 key。动画在 prefers-reduced-motion 下关闭，只留文字。
 * compact：精简版（叙事里的占位行），不显示秒数。
 */
export function AiLoading({ text, startedAt, compact = false, className = '' }: { text: string; startedAt?: number; compact?: boolean; className?: string }) {
  const [mountedAt] = useState(() => Date.now())
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [])
  const seconds = Math.max(0, Math.floor((now - (startedAt ?? mountedAt)) / 1000))

  return (
    <p
      role="status"
      aria-live="polite"
      data-testid="ai-loading"
      className={`m-0 flex flex-wrap items-center gap-x-1 gap-y-0.5 font-serif-cn tracking-widest text-ink-soft ${compact ? 'text-xs' : 'text-sm'} ${className}`}
    >
      <span>{text}</span>
      <span aria-hidden className="ai-dots inline-flex items-center gap-1 px-1">
        <span className="ai-dot bg-gold" />
        <span className="ai-dot bg-gold" />
        <span className="ai-dot bg-gold" />
      </span>
      <span aria-hidden className="ai-ellipsis">
        ……
      </span>
      {!compact && seconds >= SHOW_SECONDS_AFTER && (
        <span aria-hidden className="tabular-nums text-xs">
          · 已 {seconds} 秒
        </span>
      )}
      {!compact && seconds >= SLOW_AFTER && <span className="w-full text-xs text-cinnabar">模型较慢，请稍候</span>}
    </p>
  )
}
