// AI 调用标签（label）到中文加载提示的映射。label 的写法见各 flow：
//   combat:enemy / combat:narrate / combat:choice / combat:ending
//   trade:encounter / trade:haggle
//   events:incident（机缘经历，流式）/ events:incident-item（为所得之物起名）/ events:act（自由行动）
//   map:name / map:subtree（地图生成，已有全屏遮罩）/ map:detail-location / map:detail-region（打听风物，后台）
//   settings:test（设置页测试连接）/ dev:*（开发页提示词调试），这两处在自己的页面里显示加载提示
import type { AiCall } from '../llm'

/** foreground：前台生成，行动区要显示加载；map：已有全屏遮罩；background：后台懒加载，不打扰；tool：设置页和开发页，自带提示 */
export type AiScope = 'foreground' | 'map' | 'background' | 'tool'

export interface AiDescribe {
  text: string
  scope: AiScope
}

export function describeAi(label: string): AiDescribe {
  if (label.startsWith('combat:enemy')) return { text: '遭遇强敌，正在探明对手', scope: 'foreground' }
  if (label.startsWith('combat:ending')) return { text: '胜负将分，正在落笔', scope: 'foreground' }
  if (label.startsWith('combat:')) return { text: '战局推演中', scope: 'foreground' }
  if (label.startsWith('trade:encounter')) return { text: '行商近前', scope: 'foreground' }
  if (label.startsWith('trade:haggle')) return { text: '对方正在盘算', scope: 'foreground' }
  if (label.startsWith('events:incident-item')) return { text: '为所得之物起名', scope: 'foreground' }
  if (label.startsWith('events:act')) return { text: '你且行且思', scope: 'foreground' }
  if (label.startsWith('events:')) return { text: '机缘推演中', scope: 'foreground' }
  if (label.startsWith('map:detail')) return { text: '打听风物', scope: 'background' }
  if (label.startsWith('map:')) return { text: '天地初开', scope: 'map' }
  if (label.startsWith('settings:') || label.startsWith('dev:')) return { text: '推演中', scope: 'tool' }
  return { text: '推演中', scope: 'foreground' }
}

/** 取最早开始的前台调用（没有返回 null），行动区据此显示加载提示 */
export function foregroundCall(calls: readonly AiCall[]): (AiCall & AiDescribe) | null {
  for (const c of calls) {
    const d = describeAi(c.label)
    if (d.scope === 'foreground') return { ...c, ...d }
  }
  return null
}
