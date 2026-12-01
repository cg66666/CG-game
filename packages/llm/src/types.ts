// LLM 接入层的公开契约。设置页、提示词调试台和以后的推演循环都只依赖这里的类型。
// 改动这里的导出签名前先确认所有使用方。
import type { ZodType } from 'zod'

/** 模型档位：strong 强模型（开局生成、重要剧情）/ fast 便宜快模型（日常推演） */
export type ModelTier = 'strong' | 'fast'

export interface LlmConfig {
  /** OpenAI 兼容接口地址，如 https://api.deepseek.com/v1；开发代理模式下为 /api/llm */
  baseURL: string
  /** API key；开发代理模式下留空，由代理注入 */
  apiKey?: string
  /** 两档模型名 */
  models: Record<ModelTier, string>
  /** 服务商是否支持 json_schema 结构化输出；不支持时把 JSON Schema 写进提示词并用 json_object 模式。默认 false */
  supportsJsonSchema?: boolean
  /** 结构化输出校验失败后的最大修复重试次数，默认 2 */
  maxRepairs?: number
  /** 额外请求参数，原样合并进请求体；如通义千问关闭思考用 { enable_thinking: false } */
  extraBody?: Record<string, unknown>
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface Usage {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
}

export interface CallOptions {
  tier: ModelTier
  messages: ChatMessage[]
  temperature?: number
  /** 调用标签，写进日志，如 "dev:template/example" */
  label?: string
  signal?: AbortSignal
}

export interface TextResult {
  text: string
  usage?: Usage
  durationMs: number
}

export interface ObjectResult<T> {
  object: T
  /** 最后一次模型原始输出 */
  raw: string
  /** 实际修复重试了几次 */
  repairs: number
  usage?: Usage
  durationMs: number
}

export interface LlmClient {
  /** 纯文本生成 */
  generateText(opts: CallOptions): Promise<TextResult>
  /** 流式文本：每收到一段文字调用一次 onDelta，结束后返回完整结果 */
  streamText(opts: CallOptions & { onDelta: (delta: string) => void }): Promise<TextResult>
  /** 结构化输出：按 schema 生成并用 Zod 校验，失败时把错误发回模型修复，超过次数抛 LlmValidationError */
  generateObject<T>(opts: CallOptions & { schema: ZodType<T> }): Promise<ObjectResult<T>>
}

/** 一次调用的日志 */
export interface LlmCallLog {
  id: string
  label?: string
  tier: ModelTier
  model: string
  kind: 'text' | 'stream' | 'object'
  startedAt: number
  durationMs: number
  ok: boolean
  error?: string
  messages: ChatMessage[]
  output?: string
  repairs?: number
  usage?: Usage
}

export interface LlmLogStore {
  /** 最近的在前 */
  list(): LlmCallLog[]
  add(entry: LlmCallLog): void
  /** 日志变化时回调，返回取消订阅函数 */
  subscribe(fn: () => void): () => void
  clear(): void
}
