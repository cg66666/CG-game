// 把开发模式里的事件强制项转成引擎的 EventOverrides（游历 / 赶路掷事件时传进去），换算在 parse.ts 的 devEventOverrides（纯函数，有单测）。
// 开发模式关着、或什么都没强制时返回 undefined，引擎走默认行为。
import type { EventOverrides } from '@cg-game/engine'
import { devEventOverrides } from './parse'
import { activeDev } from './settings'

export function eventOverrides(): EventOverrides | undefined {
  const d = activeDev()
  return d ? devEventOverrides(d) : undefined
}
