import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { generateText as aiGenerateText, NoObjectGeneratedError, Output, streamText as aiStreamText } from 'ai'
import { z } from 'zod'
import type { ZodType } from 'zod'
import { LlmError, LlmValidationError } from './errors'
import type {
  CallOptions,
  ChatMessage,
  LlmCallLog,
  LlmClient,
  LlmConfig,
  LlmLogStore,
  ObjectResult,
  TextResult,
  Usage,
} from './types'

type FetchFn = typeof globalThis.fetch

/** 对外入口：使用全局 fetch */
export function createLlmClient(config: LlmConfig, log?: LlmLogStore): LlmClient {
  return createLlmClientWithFetch(config, log)
}

let idCounter = 0
function newId(): string {
  idCounter += 1
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${idCounter}`
}

/** 单测用：可注入 fetch；index.ts 不导出 */
export function createLlmClientWithFetch(
  config: LlmConfig,
  log?: LlmLogStore,
  fetchImpl?: FetchFn,
): LlmClient {
  const supportsJsonSchema = config.supportsJsonSchema === true
  const maxRepairs = config.maxRepairs ?? 2
  const provider = createOpenAICompatible({
    name: 'openai-compatible',
    baseURL: absoluteBaseURL(config.baseURL),
    // 空字符串当作未配置：不发 Authorization 头
    apiKey: config.apiKey ? config.apiKey : undefined,
    includeUsage: true,
    supportsStructuredOutputs: supportsJsonSchema,
    ...(config.extraBody ? { transformRequestBody: (args: Record<string, unknown>) => ({ ...args, ...config.extraBody }) } : {}),
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  })

  const modelFor = (opts: CallOptions) => {
    const id = config.models[opts.tier]
    return { id, model: provider.chatModel(id) }
  }

  /** 调用结束（成功或失败）统一写日志 */
  function writeLog(
    opts: CallOptions,
    modelId: string,
    kind: LlmCallLog['kind'],
    startedAt: number,
    data: { ok: boolean; error?: string; messages: ChatMessage[]; output?: string; repairs?: number; usage?: Usage },
  ) {
    log?.add({
      id: newId(),
      label: opts.label,
      tier: opts.tier,
      model: modelId,
      kind,
      startedAt,
      durationMs: Date.now() - startedAt,
      ...data,
    })
  }

  const generateText: LlmClient['generateText'] = async (opts) => {
    const startedAt = Date.now()
    const { id, model } = modelFor(opts)
    try {
      const res = await aiGenerateText({
        model,
        messages: opts.messages,
        temperature: opts.temperature,
        abortSignal: opts.signal,
        maxRetries: 0,
        allowSystemInMessages: true,
      })
      const usage = mapUsage(res.totalUsage ?? res.usage)
      writeLog(opts, id, 'text', startedAt, { ok: true, messages: opts.messages, output: res.text, usage })
      return { text: res.text, usage, durationMs: Date.now() - startedAt } satisfies TextResult
    } catch (err) {
      const converted = convertError(err, opts.signal)
      writeLog(opts, id, 'text', startedAt, {
        ok: false,
        error: errorMessage(converted),
        messages: opts.messages,
      })
      throw converted
    }
  }

  const streamText: LlmClient['streamText'] = async (opts) => {
    const startedAt = Date.now()
    const { id, model } = modelFor(opts)
    let acc = ''
    try {
      const res = aiStreamText({
        model,
        messages: opts.messages,
        temperature: opts.temperature,
        abortSignal: opts.signal,
        maxRetries: 0,
        allowSystemInMessages: true,
        onError: () => {
          // 错误会作为 error 片段出现在 fullStream 中，在下面统一抛出
        },
      })
      for await (const part of res.fullStream) {
        if (part.type === 'text-delta') {
          if (part.text) {
            acc += part.text
            opts.onDelta(part.text)
          }
        } else if (part.type === 'error') {
          throw part.error
        }
      }
      if (opts.signal?.aborted) throw abortReason(opts.signal)
      const usage = mapUsage(await res.totalUsage)
      writeLog(opts, id, 'stream', startedAt, { ok: true, messages: opts.messages, output: acc, usage })
      return { text: acc, usage, durationMs: Date.now() - startedAt }
    } catch (err) {
      const converted = convertError(err, opts.signal)
      writeLog(opts, id, 'stream', startedAt, {
        ok: false,
        error: errorMessage(converted),
        messages: opts.messages,
        output: acc || undefined,
      })
      throw converted
    }
  }

  const generateObject: LlmClient['generateObject'] = async <T>(
    opts: CallOptions & { schema: ZodType<T> },
  ): Promise<ObjectResult<T>> => {
    const startedAt = Date.now()
    const { id, model } = modelFor(opts)
    const schema = opts.schema

    // 实际发给模型的消息；修复时在末尾继续追加
    let messages: ChatMessage[] = []
    let raw = ''
    let repairs = 0
    let issues: string[] = []
    let usage: Usage | undefined

    try {
      messages = supportsJsonSchema ? [...opts.messages] : withSchemaPrompt(opts.messages, schema)
      for (let attempt = 0; ; attempt++) {
        try {
          const res = await aiGenerateText({
            model,
            messages,
            temperature: opts.temperature,
            abortSignal: opts.signal,
            maxRetries: 0,
        allowSystemInMessages: true,
            // 原生模式：json_schema；兜底模式：json_object（provider 在没有 schema 时降级为 json_object）
            output: supportsJsonSchema ? Output.object({ schema }) : Output.json(),
          })
          raw = res.text
          usage = addUsage(usage, mapUsage(res.totalUsage ?? res.usage))
        } catch (err) {
          // 模型有输出但 SDK 内部解析失败：拿到原文，交给下面自己的校验与修复
          if (NoObjectGeneratedError.isInstance(err)) {
            raw = err.text ?? ''
            usage = addUsage(usage, mapUsage(err.usage))
          } else {
            throw err
          }
        }

        const parsed = parseAndValidate(raw, schema)
        if (parsed.ok) {
          writeLog(opts, id, 'object', startedAt, { ok: true, messages, output: raw, repairs, usage })
          return { object: parsed.value, raw, repairs, usage, durationMs: Date.now() - startedAt }
        }

        issues = parsed.issues
        if (attempt >= maxRepairs) break
        repairs += 1
        messages = [
          ...messages,
          { role: 'assistant', content: raw },
          { role: 'user', content: `上次输出不符合要求：${issues.join('；')}。请只输出修正后的完整 JSON` },
        ]
      }
    } catch (err) {
      const converted = convertError(err, opts.signal)
      writeLog(opts, id, 'object', startedAt, {
        ok: false,
        error: errorMessage(converted),
        messages,
        output: raw || undefined,
        repairs,
        usage,
      })
      throw converted
    }

    const error = new LlmValidationError(
      `模型输出经 ${repairs} 次修复后仍不符合要求：${issues.join('；')}`,
      issues,
      raw,
    )
    writeLog(opts, id, 'object', startedAt, {
      ok: false,
      error: error.message,
      messages,
      output: raw,
      repairs,
      usage,
    })
    throw error
  }

  return { generateText, streamText, generateObject }
}

/** provider 内部用 new URL() 拼地址，相对路径（如 /api/llm）要先补成同源绝对地址；非浏览器环境用 localhost 占位 */
function absoluteBaseURL(baseURL: string): string {
  if (!baseURL.startsWith('/')) return baseURL
  const origin = globalThis.location?.origin
  return (origin && origin !== 'null' ? origin : 'http://localhost') + baseURL
}

// ---------- 结构化输出辅助 ----------

/** 把 JSON Schema 写成中文 system 消息，插在开头连续的 system 消息之后（兼容不接受中途 system 消息的服务商） */
function withSchemaPrompt(messages: ChatMessage[], schema: ZodType): ChatMessage[] {
  const jsonSchema = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })
  const prompt: ChatMessage = {
    role: 'system',
    content:
      '请只输出一个符合下面 JSON Schema 的 JSON 对象。不要使用 Markdown 代码块，不要输出任何多余文字。\n' +
      `JSON Schema：\n${JSON.stringify(jsonSchema)}`,
  }
  let i = 0
  while (i < messages.length && messages[i]!.role === 'system') i++
  return [...messages.slice(0, i), prompt, ...messages.slice(i)]
}

/** 去掉可能的 ```json 代码块包裹 */
export function stripCodeFence(text: string): string {
  const t = text.trim()
  const m = /^```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)\n?\s*```$/.exec(t)
  return (m ? m[1]! : t).trim()
}

function parseAndValidate<T>(
  raw: string,
  schema: ZodType<T>,
): { ok: true; value: T } | { ok: false; issues: string[] } {
  let json: unknown
  try {
    json = JSON.parse(stripCodeFence(raw))
  } catch (e) {
    return { ok: false, issues: [`不是合法的 JSON（${e instanceof Error ? e.message : String(e)}）`] }
  }
  const res = schema.safeParse(json)
  if (res.success) return { ok: true, value: res.data }
  return {
    ok: false,
    issues: res.error.issues.map((i) => `${i.path.length ? i.path.join('.') : '(根)'}：${i.message}`),
  }
}

// ---------- 用量与错误 ----------

type RawUsage = { inputTokens?: number | undefined; outputTokens?: number | undefined; totalTokens?: number | undefined }

function mapUsage(u: RawUsage | undefined): Usage | undefined {
  if (!u) return undefined
  const out: Usage = {}
  if (u.inputTokens !== undefined) out.inputTokens = u.inputTokens
  if (u.outputTokens !== undefined) out.outputTokens = u.outputTokens
  if (u.totalTokens !== undefined) out.totalTokens = u.totalTokens
  return Object.keys(out).length ? out : undefined
}

function addUsage(a: Usage | undefined, b: Usage | undefined): Usage | undefined {
  if (!a) return b
  if (!b) return a
  const sum = (x?: number, y?: number) => (x === undefined && y === undefined ? undefined : (x ?? 0) + (y ?? 0))
  const out: Usage = {}
  const i = sum(a.inputTokens, b.inputTokens)
  const o = sum(a.outputTokens, b.outputTokens)
  const t = sum(a.totalTokens, b.totalTokens)
  if (i !== undefined) out.inputTokens = i
  if (o !== undefined) out.outputTokens = o
  if (t !== undefined) out.totalTokens = t
  return out
}

function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: string }).name === 'AbortError'
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('This operation was aborted', 'AbortError')
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 沿 cause 链查找 */
function findInChain<T>(err: unknown, pick: (e: unknown) => T | undefined): T | undefined {
  const seen = new Set<unknown>()
  let cur: unknown = err
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    const hit = pick(cur)
    if (hit !== undefined) return hit
    cur = (cur as { cause?: unknown }).cause
  }
  return undefined
}

/** 转成中文 LlmError；用户取消时返回原始的取消错误（调用方直接 throw，不包装） */
function convertError(err: unknown, signal?: AbortSignal): unknown {
  if (err instanceof LlmError) return err
  if (isAbortError(err)) return err
  if (signal?.aborted) return abortReason(signal)

  const status = findInChain(err, (e) => {
    const s = (e as { statusCode?: unknown }).statusCode
    return typeof s === 'number' ? s : undefined
  })
  if (status === 401 || status === 403) return new LlmError('鉴权失败，请检查 API key', { cause: err })
  if (status === 404) return new LlmError('接口地址或模型名不对', { cause: err })
  if (status === 429) return new LlmError('请求太频繁或额度不足', { cause: err })

  const isNetwork = status === undefined && findInChain(err, (e) => (e instanceof TypeError ? true : undefined))
  if (isNetwork) {
    return new LlmError('请求失败，可能是网络不通或服务商不允许浏览器跨域访问，开发时请用开发代理模式', {
      cause: err,
    })
  }

  const raw = errorMessage(err)
  return new LlmError(status !== undefined ? `服务商返回错误（HTTP ${status}）：${raw}` : raw, { cause: err })
}
