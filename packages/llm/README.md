# @cg-game/llm

浏览器端的 LLM 客户端，基于 AI SDK 7 的 OpenAI 兼容 provider，适配 DeepSeek、通义、Kimi、智谱、OpenAI、Ollama 等。提供文本、流式文本、带校验与自动修复的结构化输出，以及调用日志。

## 两种连接方式

1. **开发代理（推荐开发期用）**：把 key 写进 `apps/web/.env.local`（参考 `apps/web/.env.example`）：

   ```
   LLM_BASE_URL=https://api.deepseek.com/v1
   LLM_API_KEY=sk-xxx
   VITE_LLM_MODEL_STRONG=...
   VITE_LLM_MODEL_FAST=...
   ```

   Vite 开发服务器会把 `/api/llm/*` 转发到 `LLM_BASE_URL`，并在服务端注入 `Authorization`，key 不进浏览器。此时客户端配置 `baseURL: '/api/llm'`，`apiKey` 留空。
2. **直连**：在设置页填写服务商地址和自己的 key，浏览器直接请求服务商。服务商不允许跨域时会报错（错误信息会提示改用开发代理）。

## 用法

```ts
import { createLlmClient, createLogStore } from '@cg-game/llm'
import { z } from 'zod'

const log = createLogStore() // 可选；默认保留最近 200 条
const client = createLlmClient(
  {
    baseURL: '/api/llm',
    models: { strong: 'deepseek-chat', fast: 'deepseek-chat' },
    // supportsJsonSchema: true, // 服务商支持原生 json_schema 时打开
    // maxRepairs: 2,            // 结构化输出最多修复重试次数
  },
  log,
)

// 文本
const { text } = await client.generateText({ tier: 'fast', messages: [{ role: 'user', content: '你好' }] })

// 流式
await client.streamText({ tier: 'fast', messages, onDelta: (d) => append(d), signal })

// 结构化输出
const { object, repairs } = await client.generateObject({
  tier: 'strong',
  label: '开局生成',
  messages,
  schema: z.object({ name: z.string(), level: z.number() }),
})
```

`tier` 选 `strong` / `fast` 两档模型；`signal` 用于取消，取消时直接抛原始的 `AbortError`。其余失败都会转成中文的 `LlmError`（鉴权失败、接口地址或模型名不对、请求太频繁、网络或跨域问题等）。调用不会自动重试网络请求。

## 结构化输出与修复重试

- `supportsJsonSchema: true`：用原生 `json_schema` 结构化输出（`Output.object`）。
- 默认（`false`，多数服务商）：用 `z.toJSONSchema` 生成 JSON Schema，作为中文 system 消息插在开头的 system 消息之后，要求只输出 JSON，请求用 `json_object` 模式（`Output.json`）。
- 两种模式都由本包自己解析：去掉可能的 ```` ```json ```` 包裹 → `JSON.parse` → `schema.safeParse`。返回的 `object` 是 Zod 解析后的值。
- 解析或校验失败时，把模型上次的输出（assistant）和错误列表（user，「上次输出不符合要求：…… 请只输出修正后的完整 JSON」）追加进消息再请求，最多 `maxRepairs` 次（默认 2）。仍失败则抛 `LlmValidationError`，带 `issues` 和最后一次原始输出 `raw`。成功时 `repairs` 为实际修复次数。

## 调用日志

传入 `createLogStore()` 后，每次调用（包括失败的）写一条 `LlmCallLog`：标签、档位、模型、耗时、成功与否、错误、实际发出的消息（含追加的 schema 提示和修复消息）、原始输出、修复次数、token 用量。`log.list()` 最新的在前；`log.subscribe(fn)` 在新增或清空时通知，返回取消订阅函数；`log.clear()` 清空。调试台直接读它即可。

## 测试

```
pnpm --filter @cg-game/llm test
```

单测使用 mock 的 fetch，不会发真实网络请求。
