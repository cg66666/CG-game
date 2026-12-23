// 开发模式设置的纯解析（不碰 localStorage，方便单测）：读不到或格式不对的字段用默认值。
import { EVENT_TYPES, parseEventContentKey, tradeContentOfWho, type EventOverrides, type EventType } from '@cg-game/engine'

export interface DevSettings {
  /** 开发模式总开关：关着时所有强制项都不生效，开发面板也不显示 */
  enabled: boolean
  /** 游历 / 赶路时每次移动（游历则每年）都遇事 */
  alwaysEvent: boolean
  /** 遇事时强制为这一类型；null 为按事件表正常掷 */
  forceEvent: EventType | null
  /**
   * 遇事时强制为这项内容：「模块/内容/子内容」形式的 key，如 'encounter/adventure/calamity'（奇遇·历险·天灾）、'trade/bandit'；
   * 只在掷到（或强制成）对应模块时生效；null 为按内容表正常抽。用户 2026-12-08 加
   */
  forceContent: string | null
  /** 交易：来人强制为普通行商 / 劫匪假扮 / 神秘商人；null 为正常掷（旧字段，保留兼容：掷事件时映射成强制交易模块的内容，「强制内容」选了交易的内容时以它为准） */
  tradeWho: 'normal' | 'bandit' | 'mystic' | null
  /** 交易：本场能否讨价强制为可 / 不可；null 为正常掷 */
  tradeHaggle: 'yes' | 'no' | null
  /** 逛市集必有拍卖会 */
  auctionAlways: boolean
  /** 拍得东西后必遭截杀 */
  waylayAlways: boolean
  /** 游历战斗得胜后必有败敌赎命（不限敌人种类） */
  ransomAlways: boolean
}

export function defaultDevSettings(): DevSettings {
  return { enabled: false, alwaysEvent: false, forceEvent: null, forceContent: null, tradeWho: null, tradeHaggle: null, auctionAlways: false, waylayAlways: false, ransomAlways: false }
}

/**
 * 解析本机存的 JSON 文本；forceEvent 只认 EVENT_TYPES 里现有的类型，旧版合并掉的（treasure / explore / enlightenment / calamity 等）和乱写的值按 null（正常掷）；
 * forceContent 只认两层表里现有的内容路径（parseEventContentKey），旧值（如改名前的 'encounter/incident'）和乱写的值按 null。
 */
export function parseDevSettings(raw: string | null): DevSettings {
  const d = defaultDevSettings()
  try {
    if (!raw) return d
    const o = JSON.parse(raw) as Partial<Record<keyof DevSettings, unknown>>
    const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null)
    return {
      enabled: o.enabled === true,
      alwaysEvent: o.alwaysEvent === true,
      forceEvent: oneOf(o.forceEvent, EVENT_TYPES),
      forceContent: parseEventContentKey(o.forceContent) ? (o.forceContent as string) : null,
      tradeWho: oneOf(o.tradeWho, ['normal', 'bandit', 'mystic'] as const),
      tradeHaggle: oneOf(o.tradeHaggle, ['yes', 'no'] as const),
      auctionAlways: o.auctionAlways === true,
      waylayAlways: o.waylayAlways === true,
      ransomAlways: o.ransomAlways === true,
    }
  } catch {
    return d
  }
}

/**
 * 设置 → 引擎的 EventOverrides（纯函数，开发模式关着时调用方不调它）：
 * 「强制内容」转成按模块的强制路径；旧的「交易：来人」（tradeWho）映射成强制交易模块的内容（「强制内容」选了交易的内容时以它为准）。
 * 什么都没强制时返回 undefined。
 */
export function devEventOverrides(d: DevSettings): EventOverrides | undefined {
  const o: EventOverrides = {}
  if (d.alwaysEvent) o.alwaysEvent = true
  if (d.forceEvent && (EVENT_TYPES as readonly string[]).includes(d.forceEvent)) o.forceType = d.forceEvent
  const forceContent: Partial<Record<EventType, readonly string[]>> = {}
  if (d.tradeWho) forceContent.trade = [tradeContentOfWho(d.tradeWho)]
  const fc = parseEventContentKey(d.forceContent)
  if (fc) forceContent[fc.type] = fc.path
  if (Object.keys(forceContent).length > 0) o.forceContent = forceContent
  return Object.keys(o).length > 0 ? o : undefined
}
