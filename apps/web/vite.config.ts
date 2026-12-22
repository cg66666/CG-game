import { defineConfig, loadEnv } from 'vite'
import type { Plugin, ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { saveFilesPlugin } from './server/saveFiles'

// 本项目没有安装 @types/node，这里只声明用到的 process.cwd
declare const process: { cwd(): string }

/** 没配代理时拦截 /api/llm：返回 OpenAI 风格的 503，避免 Vite 的 404 被客户端误报成「接口地址或模型名不对」 */
function llmNotConfiguredPlugin(): Plugin {
  const body = JSON.stringify({
    error: {
      message:
        '未配置开发代理：请在 apps/web/.env.local 填写 LLM_BASE_URL 和 LLM_API_KEY（参考 .env.example），然后重启 pnpm dev',
    },
  })
  const handler = (req: { url?: string }, res: any, next: () => void) => {
    if (!req.url?.startsWith('/api/llm')) return next()
    res.statusCode = 503
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(body)
  }
  return {
    name: 'llm-not-configured',
    configureServer(server) {
      server.middlewares.use(handler)
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler)
    },
  }
}

/**
 * LLM 开发代理：浏览器请求 /api/llm/xxx → 转发到 LLM_BASE_URL/xxx，并在服务端注入 API key。
 * LLM_BASE_URL / LLM_API_KEY 不带 VITE_ 前缀，不会被打进浏览器代码。
 */
function createLlmProxy(env: Record<string, string>): Record<string, ProxyOptions> | undefined {
  const baseURL = env.LLM_BASE_URL?.trim()
  if (!baseURL) {
    console.log('[llm] 未配置 LLM_BASE_URL，未启用 LLM 开发代理（可在 apps/web/.env.local 中配置，参考 .env.example）')
    return undefined
  }
  const target = new URL(baseURL)
  const basePath = target.pathname.replace(/\/+$/, '')
  const apiKey = env.LLM_API_KEY?.trim()

  return {
    '/api/llm': {
      target: target.origin,
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/api\/llm/, basePath),
      // 在服务端给转发请求加上鉴权头，key 不经过浏览器
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
    },
  }
}

/** 存档目录：仓库根目录的 saves/（本文件在 apps/web/ 下），已在 .gitignore 里忽略 */
const SAVES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../saves')

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const proxy = createLlmProxy(env)
  return {
    plugins: [react(), tailwindcss(), saveFilesPlugin(SAVES_DIR), ...(proxy ? [] : [llmNotConfiguredPlugin()])],
    // 固定 5391 端口：5173–5175 被作者的其他项目占用，端口被占时直接报错，不自动漂移
    server: { proxy, port: 5391, strictPort: true },
    preview: { proxy, port: 5391, strictPort: true },
  }
})
