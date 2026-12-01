import { useSyncExternalStore } from 'react'

export type Layout = 'desktop' | 'tablet' | 'mobile'

// 断点与 Tailwind 的 lg（1024px）、md（768px）保持一致
const DESKTOP = '(min-width: 1024px)'
const TABLET = '(min-width: 768px)'

function getLayout(): Layout {
  if (window.matchMedia(DESKTOP).matches) return 'desktop'
  if (window.matchMedia(TABLET).matches) return 'tablet'
  return 'mobile'
}

function subscribe(onChange: () => void) {
  const lists = [window.matchMedia(DESKTOP), window.matchMedia(TABLET)]
  lists.forEach((l) => l.addEventListener('change', onChange))
  return () => lists.forEach((l) => l.removeEventListener('change', onChange))
}

/** 当前布局；首次渲染同步读取，避免闪烁 */
export function useLayout(): Layout {
  return useSyncExternalStore(subscribe, getLayout)
}
