/** LLM 调用失败（网络、跨域、鉴权、服务商报错等），message 用中文并尽量给出排查提示 */
export class LlmError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'LlmError'
  }
}

/** 结构化输出修复重试后仍未通过校验 */
export class LlmValidationError extends LlmError {
  constructor(
    message: string,
    /** 最后一次校验的错误列表（中文或 Zod 原文） */
    readonly issues: string[],
    /** 最后一次模型原始输出 */
    readonly raw: string,
  ) {
    super(message)
    this.name = 'LlmValidationError'
  }
}
