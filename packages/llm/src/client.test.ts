import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createLlmClientWithFetch } from './client'
import { LlmError, LlmValidationError } from './errors'
import { createLogStore } from './log'
import type { LlmConfig } from './types'

const config: LlmConfig = {
  baseURL: '/api/llm',
  models: { strong: 'm-strong', fast: 'm-fast' },
}

function completion(content: string) {
  return {
    id: 'cmpl-1',
    object: 'chat.completion',
    created: 1,
    model: 'm',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

/** 依次返回给定的响应；记录每次请求 */
function mockFetch(responses: Array<Response | Error>) {
  const calls: Array<{ url: string; headers: Headers; body: any }> = []
  let i = 0
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    })
    const r = responses[Math.min(i++, responses.length - 1)]!
    if (r instanceof Error) throw r
    return r.clone()
  })
  return { fn: fn as unknown as typeof fetch, calls }
}

const schema = z.object({ name: z.string(), level: z.number() })
const userMsg = [{ role: 'user' as const, content: '来一个角色' }]

describe('generateText', () => {
  it('正常返回并写日志；apiKey 为空时不发 Authorization', async () => {
    const { fn, calls } = mockFetch([jsonResponse(completion('你好，道友'))])
    const log = createLogStore()
    const client = createLlmClientWithFetch(config, log, fn)
    const res = await client.generateText({ tier: 'fast', messages: userMsg, temperature: 0.7, label: 't1' })

    expect(res.text).toBe('你好，道友')
    expect(res.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 })
    expect(calls[0]!.url).toMatch(/\/api\/llm\/chat\/completions$/)
    expect(calls[0]!.headers.get('authorization')).toBeNull()
    expect(calls[0]!.body.model).toBe('m-fast')
    expect(calls[0]!.body.temperature).toBe(0.7)

    const [entry] = log.list()
    expect(entry).toMatchObject({
      label: 't1',
      tier: 'fast',
      model: 'm-fast',
      kind: 'text',
      ok: true,
      output: '你好，道友',
      messages: userMsg,
    })
    expect(entry!.usage?.totalTokens).toBe(15)
  })

  it('有 apiKey 时发送 Bearer 头', async () => {
    const { fn, calls } = mockFetch([jsonResponse(completion('ok'))])
    const client = createLlmClientWithFetch({ ...config, apiKey: 'sk-test' }, undefined, fn)
    await client.generateText({ tier: 'strong', messages: userMsg })
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer sk-test')
    expect(calls[0]!.body.model).toBe('m-strong')
  })
})

describe('generateObject（兜底模式：提示词 + json_object）', () => {
  it('第一次就通过：追加 schema system 消息，使用 json_object', async () => {
    const { fn, calls } = mockFetch([jsonResponse(completion('{"name":"李青","level":3}'))])
    const log = createLogStore()
    const client = createLlmClientWithFetch(config, log, fn)
    const res = await client.generateObject({ tier: 'strong', messages: userMsg, schema })

    expect(res.object).toEqual({ name: '李青', level: 3 })
    expect(res.repairs).toBe(0)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.body.response_format).toEqual({ type: 'json_object' })
    const sys = calls[0]!.body.messages.find((m: any) => m.role === 'system')
    expect(sys.content).toContain('JSON Schema')
    expect(sys.content).toContain('"level"')

    const [entry] = log.list()
    expect(entry!.kind).toBe('object')
    expect(entry!.repairs).toBe(0)
    expect(entry!.messages.some((m) => m.role === 'system')).toBe(true)
  })

  it('去掉 ```json 包裹', async () => {
    const { fn } = mockFetch([jsonResponse(completion('```json\n{"name":"王五","level":1}\n```'))])
    const client = createLlmClientWithFetch(config, undefined, fn)
    const res = await client.generateObject({ tier: 'fast', messages: userMsg, schema })
    expect(res.object).toEqual({ name: '王五', level: 1 })
    expect(res.repairs).toBe(0)
  })

  it('首次输出非法 JSON，修复后成功（repairs=1），修复消息写进日志', async () => {
    const { fn, calls } = mockFetch([
      jsonResponse(completion('这是一个角色：李青')),
      jsonResponse(completion('{"name":"李青","level":2}')),
    ])
    const log = createLogStore()
    const client = createLlmClientWithFetch(config, log, fn)
    const res = await client.generateObject({ tier: 'strong', messages: userMsg, schema })

    expect(res.repairs).toBe(1)
    expect(res.object.level).toBe(2)
    const second = calls[1]!.body.messages
    expect(second.at(-2)).toMatchObject({ role: 'assistant', content: '这是一个角色：李青' })
    expect(second.at(-1).role).toBe('user')
    expect(second.at(-1).content).toContain('上次输出不符合要求')
    expect(second.at(-1).content).toContain('请只输出修正后的完整 JSON')

    const [entry] = log.list()
    expect(entry!.repairs).toBe(1)
    expect(entry!.messages.at(-1)!.content).toContain('上次输出不符合要求')
    expect(entry!.usage?.totalTokens).toBe(30)
  })

  it('首次不符合 schema，修复后成功', async () => {
    const { fn } = mockFetch([
      jsonResponse(completion('{"name":"李青","level":"三"}')),
      jsonResponse(completion('{"name":"李青","level":3}')),
    ])
    const client = createLlmClientWithFetch(config, undefined, fn)
    const res = await client.generateObject({ tier: 'strong', messages: userMsg, schema })
    expect(res.repairs).toBe(1)
    expect(res.object).toEqual({ name: '李青', level: 3 })
  })

  it('超过 maxRepairs 抛 LlmValidationError，带 issues 和 raw，并写失败日志', async () => {
    const { fn, calls } = mockFetch([jsonResponse(completion('{"name":1}'))])
    const log = createLogStore()
    const client = createLlmClientWithFetch({ ...config, maxRepairs: 1 }, log, fn)
    const err = await client.generateObject({ tier: 'fast', messages: userMsg, schema }).catch((e) => e)

    expect(err).toBeInstanceOf(LlmValidationError)
    expect(err.issues.length).toBeGreaterThan(0)
    expect(err.raw).toBe('{"name":1}')
    expect(calls).toHaveLength(2) // 1 次原始 + 1 次修复
    const [entry] = log.list()
    expect(entry).toMatchObject({ ok: false, repairs: 1, output: '{"name":1}' })
  })

  it('Zod 解析后的值会应用 transform / default', async () => {
    const s = z.object({ n: z.string().transform((v) => v.toUpperCase()), k: z.number().default(7) })
    const { fn } = mockFetch([jsonResponse(completion('{"n":"abc"}'))])
    const client = createLlmClientWithFetch(config, undefined, fn)
    const res = await client.generateObject({ tier: 'fast', messages: userMsg, schema: s })
    expect(res.object).toEqual({ n: 'ABC', k: 7 })
  })
})

describe('generateObject（supportsJsonSchema = true）', () => {
  it('请求使用 json_schema，不追加 system 消息', async () => {
    const { fn, calls } = mockFetch([jsonResponse(completion('{"name":"李青","level":3}'))])
    const client = createLlmClientWithFetch({ ...config, supportsJsonSchema: true }, undefined, fn)
    const res = await client.generateObject({ tier: 'strong', messages: userMsg, schema })

    expect(res.object).toEqual({ name: '李青', level: 3 })
    expect(calls[0]!.body.response_format.type).toBe('json_schema')
    expect(calls[0]!.body.response_format.json_schema.schema.properties.level).toBeDefined()
    expect(calls[0]!.body.messages.filter((m: any) => m.role === 'system')).toHaveLength(0)
  })

  it('原生模式下输出不合法同样会修复重试', async () => {
    const { fn } = mockFetch([jsonResponse(completion('{"name":"李青"}')), jsonResponse(completion('{"name":"李青","level":5}'))])
    const client = createLlmClientWithFetch({ ...config, supportsJsonSchema: true }, undefined, fn)
    const res = await client.generateObject({ tier: 'strong', messages: userMsg, schema })
    expect(res.repairs).toBe(1)
    expect(res.object.level).toBe(5)
  })
})

describe('错误转换', () => {
  const cases: Array<[number, string]> = [
    [401, '鉴权失败，请检查 API key'],
    [403, '鉴权失败，请检查 API key'],
    [404, '接口地址或模型名不对'],
    [429, '请求太频繁或额度不足'],
  ]
  it.each(cases)('HTTP %i → 中文 LlmError，并写失败日志', async (status, msg) => {
    const { fn } = mockFetch([jsonResponse({ error: { message: 'bad' } }, status)])
    const log = createLogStore()
    const client = createLlmClientWithFetch(config, log, fn)
    const err = await client.generateText({ tier: 'fast', messages: userMsg }).catch((e) => e)
    expect(err).toBeInstanceOf(LlmError)
    expect(err.message).toBe(msg)
    expect(log.list()[0]).toMatchObject({ ok: false, error: msg })
  })

  it('其他错误保留服务商原始信息', async () => {
    const { fn } = mockFetch([jsonResponse({ error: { message: 'server exploded' } }, 500)])
    const client = createLlmClientWithFetch(config, undefined, fn)
    const err = await client.generateText({ tier: 'fast', messages: userMsg }).catch((e) => e)
    expect(err).toBeInstanceOf(LlmError)
    expect(err.message).toContain('server exploded')
  })

  it('开发代理未配置时的 503：错误信息里带有服务端给出的中文提示', async () => {
    const tip = '未配置开发代理：请在 apps/web/.env.local 填写 LLM_BASE_URL 和 LLM_API_KEY（参考 .env.example），然后重启 pnpm dev'
    const { fn } = mockFetch([jsonResponse({ error: { message: tip } }, 503)])
    const client = createLlmClientWithFetch(config, undefined, fn)
    const err = await client.generateText({ tier: 'fast', messages: userMsg }).catch((e) => e)
    expect(err).toBeInstanceOf(LlmError)
    expect(err.message).toContain(tip)
  })

  it('fetch 抛 TypeError → 跨域/网络提示', async () => {
    const { fn } = mockFetch([new TypeError('Failed to fetch')])
    const client = createLlmClientWithFetch(config, undefined, fn)
    const err = await client.generateText({ tier: 'fast', messages: userMsg }).catch((e) => e)
    expect(err).toBeInstanceOf(LlmError)
    expect(err.message).toBe('请求失败，可能是网络不通或服务商不允许浏览器跨域访问，开发时请用开发代理模式')
  })

  it('401 也适用于 generateObject', async () => {
    const { fn } = mockFetch([jsonResponse({ error: { message: 'no' } }, 401)])
    const client = createLlmClientWithFetch(config, undefined, fn)
    const err = await client.generateObject({ tier: 'fast', messages: userMsg, schema }).catch((e) => e)
    expect(err.message).toBe('鉴权失败，请检查 API key')
  })

  it('用户取消直接抛原始 AbortError，不包装', async () => {
    const ac = new AbortController()
    const fn = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      await new Promise<never>((_, reject) => {
        const sig = init!.signal!
        if (sig.aborted) return reject(sig.reason)
        sig.addEventListener('abort', () => reject(sig.reason))
      })
      throw new Error('unreachable')
    }) as unknown as typeof fetch
    const log = createLogStore()
    const client = createLlmClientWithFetch(config, log, fn)
    const p = client.generateText({ tier: 'fast', messages: userMsg, signal: ac.signal })
    ac.abort()
    const err = await p.catch((e) => e)
    expect(err).not.toBeInstanceOf(LlmError)
    expect(err.name).toBe('AbortError')
    expect(log.list()[0]!.ok).toBe(false)
  })
})

describe('streamText', () => {
  function sse(chunks: string[]) {
    const enc = new TextEncoder()
    const lines = chunks.map((c) =>
      `data: ${JSON.stringify({
        id: 'c',
        object: 'chat.completion.chunk',
        created: 1,
        model: 'm',
        choices: [{ index: 0, delta: { content: c }, finish_reason: null }],
      })}\n\n`,
    )
    lines.push(
      `data: ${JSON.stringify({
        id: 'c',
        object: 'chat.completion.chunk',
        created: 1,
        model: 'm',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
      })}\n\n`,
      'data: [DONE]\n\n',
    )
    const stream = new ReadableStream({
      start(c) {
        for (const l of lines) c.enqueue(enc.encode(l))
        c.close()
      },
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }

  it('分段回调 onDelta，返回完整文本并写日志', async () => {
    const { fn } = mockFetch([sse(['天', '地', '玄黄'])])
    const log = createLogStore()
    const client = createLlmClientWithFetch(config, log, fn)
    const deltas: string[] = []
    const res = await client.streamText({
      tier: 'fast',
      messages: userMsg,
      onDelta: (d) => deltas.push(d),
    })
    expect(deltas).toEqual(['天', '地', '玄黄'])
    expect(res.text).toBe('天地玄黄')
    expect(res.usage?.totalTokens).toBe(7)
    expect(log.list()[0]).toMatchObject({ kind: 'stream', ok: true, output: '天地玄黄' })
  })

  it('流式请求遇到 401 → 中文错误', async () => {
    const { fn } = mockFetch([jsonResponse({ error: { message: 'no' } }, 401)])
    const client = createLlmClientWithFetch(config, undefined, fn)
    const err = await client
      .streamText({ tier: 'fast', messages: userMsg, onDelta: () => {} })
      .catch((e) => e)
    expect(err).toBeInstanceOf(LlmError)
    expect(err.message).toBe('鉴权失败，请检查 API key')
  })
})

describe('createLogStore', () => {
  const mk = (n: number) => ({
    id: String(n),
    tier: 'fast' as const,
    model: 'm',
    kind: 'text' as const,
    startedAt: n,
    durationMs: 1,
    ok: true,
    messages: [],
  })

  it('超过上限丢弃最旧的，list 最新在前', () => {
    const store = createLogStore(3)
    for (let i = 1; i <= 5; i++) store.add(mk(i))
    expect(store.list().map((e) => e.id)).toEqual(['5', '4', '3'])
  })

  it('add / clear 通知订阅者，取消订阅后不再通知', () => {
    const store = createLogStore()
    const fn = vi.fn()
    const off = store.subscribe(fn)
    store.add(mk(1))
    expect(fn).toHaveBeenCalledTimes(1)
    store.clear()
    expect(fn).toHaveBeenCalledTimes(2)
    expect(store.list()).toEqual([])
    off()
    store.add(mk(2))
    expect(fn).toHaveBeenCalledTimes(2)
  })
})
