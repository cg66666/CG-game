import { parse } from 'yaml'

export interface PromptMeta {
  description?: string
  /** 模型档位：strong 强模型 / fast 便宜快模型 */
  model?: 'strong' | 'fast'
  temperature?: number
  /** 约束输出的 schema 名 */
  output?: string
  [key: string]: unknown
}

export interface ParsedPrompt {
  meta: PromptMeta
  body: string
}

const FRONTMATTER = /^﻿?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/

/** 去掉首尾的空行（保留正文内部缩进） */
function trimBlankLines(s: string): string {
  return s.replace(/^(?:[ \t]*\r?\n)+/, '').replace(/(?:\r?\n[ \t]*)+$/, '')
}

function checkMeta(meta: Record<string, unknown>): void {
  const { description, model, temperature, output } = meta
  if (description !== undefined && typeof description !== 'string') {
    throw new Error('提示词 frontmatter 字段 description 必须是字符串')
  }
  if (model !== undefined && model !== 'strong' && model !== 'fast') {
    throw new Error('提示词 frontmatter 字段 model 只能是 strong 或 fast')
  }
  if (temperature !== undefined && (typeof temperature !== 'number' || !Number.isFinite(temperature))) {
    throw new Error('提示词 frontmatter 字段 temperature 必须是数字')
  }
  if (output !== undefined && typeof output !== 'string') {
    throw new Error('提示词 frontmatter 字段 output 必须是字符串')
  }
}

/** 解析提示词文件：`---` 包住的 YAML frontmatter + 正文 */
export function parsePrompt(source: string): ParsedPrompt {
  const m = FRONTMATTER.exec(source)
  if (!m) return { meta: {}, body: trimBlankLines(source) }

  let data: unknown
  try {
    data = parse(m[1] ?? '')
  } catch (e) {
    throw new Error(`提示词 frontmatter 解析失败：${e instanceof Error ? e.message : String(e)}`)
  }
  if (data === null || data === undefined) data = {}
  if (typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('提示词 frontmatter 必须是键值对')
  }
  const meta = data as Record<string, unknown>
  checkMeta(meta)
  return { meta: meta as PromptMeta, body: trimBlankLines(source.slice(m[0].length)) }
}

const VAR_SOURCE = '\\{\\{\\s*([A-Za-z0-9_.\\u4e00-\\u9fff]+)\\s*\\}\\}'

/** 提取正文里所有 `{{变量名}}`，去重，按出现顺序返回 */
export function extractVars(body: string): string[] {
  const seen = new Set<string>()
  for (const m of body.matchAll(new RegExp(VAR_SOURCE, 'g'))) seen.add(m[1]!)
  return [...seen]
}

/** 替换已提供的变量；没提供的保持原样并列进 missing */
export function renderPrompt(
  body: string,
  vars: Record<string, string>,
): { text: string; missing: string[] } {
  const missing = new Set<string>()
  const text = body.replace(new RegExp(VAR_SOURCE, 'g'), (whole, name: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, name)) return vars[name]!
    missing.add(name)
    return whole
  })
  return { text, missing: [...missing] }
}
