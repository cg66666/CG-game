// Vite 插件：在开发服务和预览服务上提供 /api/save，把存档自动写到本地文件（saves/save.json）。
//   GET            → 200 { savedAt, save }；还没有文件 → 204
//   PUT / POST     → 请求体 { savedAt, save }，校验后落盘，返回 200 { ok: true, savedAt }
// 只服务这一个路径，文件名固定，不接受客户端传路径；其余请求交给下一个中间件。
import type { Plugin } from 'vite'
import { MAX_SAVE_BYTES, parseSaveBody, readSaveText, writeSave } from './saveStore'

export const SAVE_API_PATH = '/api/save'

function send(res: any, status: number, body?: unknown) {
  res.statusCode = status
  res.setHeader('Cache-Control', 'no-store')
  if (body === undefined) return res.end()
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}

/** 读请求体，超过上限立刻停止并返回 null（调用方回 413） */
function readBody(req: any): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = []
    let size = 0
    let over = false
    req.on('data', (c: Uint8Array) => {
      if (over) return
      size += c.length
      if (size > MAX_SAVE_BYTES + 1024) {
        over = true
        chunks.length = 0
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (over) return resolve(null)
      const buf = new Uint8Array(size)
      let off = 0
      for (const c of chunks) {
        buf.set(c, off)
        off += c.length
      }
      resolve(new TextDecoder().decode(buf))
    })
    req.on('error', reject)
  })
}

/** @param dir 存档目录（绝对路径），由 vite.config.ts 从仓库根目录推出 */
export function saveFilesPlugin(dir: string): Plugin {
  const handler = (req: any, res: any, next: () => void) => {
    const path = (req.url ?? '').split('?')[0]
    if (path !== SAVE_API_PATH) return next()
    try {
      if (req.method === 'GET') {
        const text = readSaveText(dir)
        return text === null ? send(res, 204) : send(res, 200, text)
      }
      if (req.method === 'PUT' || req.method === 'POST') {
        readBody(req).then(
          (text) => {
            try {
              if (text === null) return send(res, 413, { error: '存档超过 5 MB 上限' })
              const r = parseSaveBody(text)
              if (!r.ok) return send(res, r.status, { error: r.error })
              writeSave(dir, r.envelope)
              send(res, 200, { ok: true, savedAt: r.envelope.savedAt })
            } catch (e) {
              send(res, 500, { error: `写入存档文件失败：${(e as Error).message}` })
            }
          },
          () => send(res, 400, { error: '读取请求体失败' }),
        )
        return
      }
      res.setHeader('Allow', 'GET, PUT, POST')
      send(res, 405, { error: '不支持的方法' })
    } catch (e) {
      send(res, 500, { error: `读取存档文件失败：${(e as Error).message}` })
    }
  }
  return {
    name: 'save-files',
    configureServer(server) {
      server.middlewares.use(handler)
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler)
    },
  }
}
