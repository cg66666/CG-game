// 交际模块：人脉、生人相遇四档、熟人相遇七种内容、同行、修为差好感、寻访、死讯。规则与接口约定见 docs/social.md。
import { defineModule } from '../../module'

export type * from './types'
export * from './data'
export * from './state'
export * from './people'
export * from './companions'
export * from './favor'
export * from './seek'
export * from './present'
export * from './events'
export * from './meeting'
export * from './texts'
export * from './sync'

export const socialModule = defineModule<undefined>({
  id: 'social',
  name: '交际',
  description: '游历中结识人物：生人相遇、熟人重逢（叙旧、论道、赠与、买卖、交战、寻仇）、结伴同行、听闻死讯；数值和生死由代码定，文字由 AI 写',
  deps: ['realm', 'combat', 'map'],
  prompts: {
    stranger: 'stranger.md',
    reunion: 'reunion.md',
    clash: 'clash.md',
    feud: 'feud.md',
  },
})
