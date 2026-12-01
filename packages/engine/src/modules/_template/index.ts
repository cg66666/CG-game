import { z } from 'zod'
import { defineModule } from '../../module'

export const stateSchema = z.object({
  // 在这里写本模块状态字段
})

export type TemplateState = z.infer<typeof stateSchema>

export const templateModule = defineModule<TemplateState>({
  id: 'template',
  name: '模板模块',
  description: '复制本目录新建模块，改 id 和 name 后到 modules/index.ts 注册',
  deps: [],
  schema: stateSchema,
  prompts: { example: 'example.md' },
  async init(_ctx) {
    return {}
  },
})
