// 交际模块：人脉、生人相遇四档、熟人叙旧、死讯。规则与接口约定见 docs/social.md。
import { defineModule } from '../../module'

export type * from './types'
export * from './data'
export * from './state'
export * from './people'
export * from './events'
export * from './meeting'
export * from './texts'
export * from './sync'

export const socialModule = defineModule<undefined>({
  id: 'social',
  name: '交际',
  description: '游历中结识人物：生人相遇、熟人叙旧、听闻死讯；数值和生死由代码定，文字由 AI 写',
  deps: ['realm', 'combat', 'map'],
  prompts: {
    stranger: 'stranger.md',
    reunion: 'reunion.md',
  },
})
