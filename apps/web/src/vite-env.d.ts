/// <reference types="vite/client" />

// 只放可以公开到浏览器的变量（VITE_ 前缀）；API key 等密钥不加 VITE_ 前缀，只给开发代理用
interface ImportMetaEnv {
  /** 开发代理模式下强模型的默认模型名 */
  readonly VITE_LLM_MODEL_STRONG?: string
  /** 开发代理模式下快模型的默认模型名 */
  readonly VITE_LLM_MODEL_FAST?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
