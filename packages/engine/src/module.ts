import type { ZodType } from 'zod'

/** 模块运行时拿到的上下文。目前只是占位，后续接入 LLM 调用、种子随机数、读取其他模块状态等能力。 */
export interface ModuleContext {
  /** 本局世界种子 */
  readonly seed: string
}

export interface GameModule<S = unknown> {
  /** 唯一标识：小写字母开头，只含小写字母、数字、短横线 */
  id: string
  /** 中文名，界面显示用 */
  name: string
  description?: string
  /** 依赖的其他模块 id；初始化和推演按依赖顺序执行 */
  deps?: string[]
  /** 本模块状态的数据结构，也用来约束 LLM 的结构化输出 */
  schema?: ZodType<S>
  /** 本模块用到的提示词：键 → 本模块 prompts/ 目录下的文件名 */
  prompts?: Record<string, string>
  /** 开局时生成本模块的初始状态 */
  init?(ctx: ModuleContext): Promise<S>
  /** 推演时被调用，返回新状态；不返回表示状态不变 */
  onTick?(ctx: ModuleContext, state: S): Promise<S | void>
}

/** 注册表里存放的模块类型（避免泛型导致具体模块放不进数组） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyGameModule = GameModule<any>

/** 定义模块的辅助函数，只为类型推断 */
export function defineModule<S>(m: GameModule<S>): GameModule<S> {
  return m
}
