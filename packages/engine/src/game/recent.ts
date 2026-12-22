// 去重缓存（用户 2026-12-08 定）：AI 最近写过的环境、人物、物品各留最近 RECENT_LIMIT 条短名，随存档保存。
// 生成时只把相关的一两类拼成一行极简提示（recentPromptText），让 AI 换个写法；人物名、物品名和缓存完全相同算校验不通过（avoidRecentIssue），
// 环境只提醒不硬校验。每次生成后用 rememberRecent 写回：已有的挪到最前，超过上限挤掉最旧的。

/** 每类最多保留的条数 */
export const RECENT_LIMIT = 20

/**
 * 去重缓存：每类最近的在最前。
 * - scenes：环境，「具体小场景｜景物意象」，如「五谷庙殿角｜香灰未冷」；
 * - characters：人物的称呼或名字（敌人、行商、神秘商人等）；
 * - items：物品名（战利品、货物、机缘拾得的物品）。
 */
export interface RecentState {
  scenes: string[]
  characters: string[]
  items: string[]
}

export type RecentKind = keyof RecentState

export const RECENT_KIND_LABELS: Record<RecentKind, string> = { scenes: '环境', characters: '人物', items: '物品' }

export const emptyRecent = (): RecentState => ({ scenes: [], characters: [], items: [] })

/** 比较用的短名：去掉首尾空白、书名号和引号，中间的空白也去掉 */
export function normalizeRecentName(name: string): string {
  return name.replace(/[《》「」『』“”"']/g, '').replace(/\s+/g, '').trim()
}

/** 把一批新名字放到最前（批内保持原顺序），已有的挪到最前，去重，按 limit 截断 */
export function pushRecent(list: readonly string[], names: readonly string[], limit = RECENT_LIMIT): string[] {
  const fresh: string[] = []
  const seen = new Set<string>()
  for (const raw of names) {
    const n = normalizeRecentName(raw)
    if (!n || seen.has(n)) continue
    seen.add(n)
    fresh.push(n)
  }
  const rest = list.filter((x) => !seen.has(normalizeRecentName(x)))
  return [...fresh, ...rest].slice(0, limit)
}

/** 读到的缓存可能是旧存档或改坏的：补成合法的（只留字符串、去重、截断） */
export function upgradeRecent(raw: unknown): RecentState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<RecentKind, unknown>>
  const list = (v: unknown) => pushRecent([], Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  return { scenes: list(r.scenes), characters: list(r.characters), items: list(r.items) }
}

/** 一个环境条目：「小场景｜意象」；意象为空就只有小场景 */
export function sceneEntry(scene: string, mood?: string): string {
  const s = scene.trim()
  const m = (mood ?? '').trim()
  return m ? `${s}｜${m}` : s
}

/** 把新出现的名字写进 game.recent（没有就先补空），返回新的 game */
export function rememberRecent<G extends { recent?: RecentState }>(game: G, add: Partial<Record<RecentKind, readonly (string | undefined | null)[]>>): G {
  const cur = game.recent ?? emptyRecent()
  const next: RecentState = { ...cur }
  for (const kind of Object.keys(RECENT_KIND_LABELS) as RecentKind[]) {
    const names = (add[kind] ?? []).filter((x): x is string => typeof x === 'string' && x.trim() !== '')
    if (names.length > 0) next[kind] = pushRecent(cur[kind], names)
  }
  return { ...game, recent: next }
}

/**
 * 给提示词的一行：只带指定的类别，没有内容的类别略过，如「已出现过，避免重复——人物：甲、乙；物品：丙、丁」；
 * 指定的类别全空时返回「（无）」。
 */
export function recentPromptText(recent: RecentState | undefined, kinds: readonly RecentKind[]): string {
  const parts = kinds.flatMap((k) => {
    const list = recent?.[k] ?? []
    return list.length > 0 ? [`${RECENT_KIND_LABELS[k]}：${list.join('、')}`] : []
  })
  return parts.length > 0 ? `已出现过，避免重复——${parts.join('；')}` : '（无）'
}

/** 名字和缓存里的某一条完全相同（比较前去掉书名号、引号、空白） */
export function isRecentName(name: string, list: readonly string[] | undefined): boolean {
  const n = normalizeRecentName(name)
  return n !== '' && (list ?? []).some((x) => normalizeRecentName(x) === n)
}

/** 校验不通过时给模型看的修复说明 */
export function recentClashMessage(kind: 'characters' | 'items', name: string): string {
  return `${RECENT_KIND_LABELS[kind]}名「${normalizeRecentName(name)}」最近已经出现过，换一个不同的名字`
}

/** 生成时要避开的名字（交给 schema 工厂）；不传或为空就不校验 */
export interface RecentAvoid {
  characters?: readonly string[]
  items?: readonly string[]
}
