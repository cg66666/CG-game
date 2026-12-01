import type { LlmConfig } from '@cg-game/llm'

export type ConnectionMode = 'proxy' | 'direct'

export interface LlmSettings {
  mode: ConnectionMode
  /** 直连模式的接口地址 */
  baseURL: string
  /** 直连模式的 API key（只存在本机浏览器） */
  apiKey: string
  modelStrong: string
  modelFast: string
  supportsJsonSchema: boolean
  /** 关闭模型思考（发送 enable_thinking: false），通义千问等支持，能大幅提速、省 token */
  disableThinking: boolean
}

export const STORAGE_KEY = 'cg-game:llm-settings'
/** 开发代理的固定地址 */
export const PROXY_BASE_URL = '/api/llm'

export function defaultSettings(): LlmSettings {
  return {
    mode: 'proxy',
    baseURL: '',
    apiKey: '',
    modelStrong: import.meta.env.VITE_LLM_MODEL_STRONG ?? '',
    modelFast: import.meta.env.VITE_LLM_MODEL_FAST ?? '',
    supportsJsonSchema: false,
    disableThinking: true,
  }
}

/** 读取设置；读不到或格式不对的字段用默认值 */
export function loadSettings(): LlmSettings {
  const d = defaultSettings()
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return d
    const o = JSON.parse(raw) as Record<string, unknown>
    const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback)
    return {
      mode: o.mode === 'direct' ? 'direct' : 'proxy',
      baseURL: str(o.baseURL, d.baseURL),
      apiKey: str(o.apiKey, d.apiKey),
      modelStrong: str(o.modelStrong, d.modelStrong),
      modelFast: str(o.modelFast, d.modelFast),
      supportsJsonSchema: o.supportsJsonSchema === true,
      disableThinking: o.disableThinking !== false,
    }
  } catch {
    return d
  }
}

/** 保存设置；返回是否成功（隐私模式等情况可能写入失败） */
export function saveSettings(s: LlmSettings): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
    return true
  } catch {
    return false
  }
}

export function toLlmConfig(s: LlmSettings): LlmConfig {
  const proxy = s.mode === 'proxy'
  const env = defaultSettings()
  return {
    baseURL: proxy ? PROXY_BASE_URL : s.baseURL.trim(),
    apiKey: proxy ? undefined : s.apiKey.trim() || undefined,
    models: {
      strong: s.modelStrong.trim() || (proxy ? env.modelStrong : ''),
      fast: s.modelFast.trim() || (proxy ? env.modelFast : ''),
    },
    supportsJsonSchema: s.supportsJsonSchema,
    ...(s.disableThinking ? { extraBody: { enable_thinking: false } } : {}),
  }
}
