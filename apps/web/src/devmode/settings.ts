// 开发模式设置：只存在本机浏览器（localStorage），不进存档。
// 接口约定：界面与这些开关的使用由 devmode 目录实现；其他模块（交易、游历）只通过 activeDev() 读强制开关。
// 可以加字段，但不要改名或删除下面已有的字段。
import { parseDevSettings, defaultDevSettings, type DevSettings } from './parse'

export { defaultDevSettings, type DevSettings }

export const DEV_STORAGE_KEY = 'cg-game:dev-mode'

/** 读取设置；读不到或格式不对的字段用默认值（解析见 parse.ts） */
export function loadDevSettings(): DevSettings {
  try {
    return parseDevSettings(localStorage.getItem(DEV_STORAGE_KEY))
  } catch {
    return defaultDevSettings()
  }
}

/** 保存设置；返回是否成功 */
export function saveDevSettings(s: DevSettings): boolean {
  try {
    localStorage.setItem(DEV_STORAGE_KEY, JSON.stringify(s))
    return true
  } catch {
    return false
  }
}

/** 开发模式开着时返回设置，否则返回 null。各模块读强制开关一律用这个 */
export function activeDev(): DevSettings | null {
  const s = loadDevSettings()
  return s.enabled ? s : null
}
