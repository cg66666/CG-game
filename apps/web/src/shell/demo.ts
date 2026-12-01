// 示例数据，接入推演后删除。仅用于界面演示，不含世界观设定。
import type { NarrativeEntry } from './types'

export const demoEntries: NarrativeEntry[] = [
  { id: 'demo-1', kind: 'system', text: '（界面演示）' },
  { id: 'demo-2', kind: 'narration', text: '晨光透过窗纸，屋内一片静谧。远处传来隐约的钟声，一圈一圈荡开。' },
  { id: 'demo-3', kind: 'action', text: '四处看看' },
  { id: 'demo-4', kind: 'narration', text: '案上一盏残灯，墙角一只旧蒲团，此外别无他物。' },
  { id: 'demo-5', kind: 'system', text: '（推演尚未接入）' },
]

export const demoActions: string[] = ['打坐调息', '四处看看', '查看自身']
