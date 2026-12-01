import { describe, expect, it } from 'vitest'
import { extractVars, parsePrompt, renderPrompt } from './index'

describe('parsePrompt', () => {
  it('解析 frontmatter 与正文', () => {
    const r = parsePrompt('---\ndescription: 说明\nmodel: fast\ntemperature: 0.5\noutput: s\n---\n\n正文 {{a}}\n\n')
    expect(r.meta).toEqual({ description: '说明', model: 'fast', temperature: 0.5, output: 's' })
    expect(r.body).toBe('正文 {{a}}')
  })

  it('没有 frontmatter 时 meta 为空', () => {
    const r = parsePrompt('\n只有正文\n')
    expect(r.meta).toEqual({})
    expect(r.body).toBe('只有正文')
  })

  it('支持 YAML 行内注释（模板文件）', () => {
    const r = parsePrompt('---\nmodel: strong        # 模型档位\ntemperature: 0.9\noutput: stateSchema  # 约束\n---\n正文')
    expect(r.meta.model).toBe('strong')
    expect(r.meta.output).toBe('stateSchema')
    expect(r.meta.temperature).toBe(0.9)
  })

  it('字段类型不对时抛中文错误', () => {
    expect(() => parsePrompt('---\ntemperature: 热\n---\nx')).toThrow('temperature 必须是数字')
    expect(() => parsePrompt('---\nmodel: huge\n---\nx')).toThrow('model 只能是')
    expect(() => parsePrompt('---\ndescription: [1]\n---\nx')).toThrow('description 必须是字符串')
  })

  it('YAML 语法错误时抛中文错误', () => {
    expect(() => parsePrompt('---\na: [1\n---\nx')).toThrow('frontmatter 解析失败')
  })
})

describe('extractVars', () => {
  it('提取并去重，按出现顺序，允许空格、点和中文', () => {
    expect(extractVars('{{ a }} {{b.c}} {{世界观}} {{a}} {{ x y }}')).toEqual(['a', 'b.c', '世界观'])
  })
})

describe('renderPrompt', () => {
  it('替换已提供的变量，缺失的保持原样并列出', () => {
    const r = renderPrompt('你好 {{ name }}，{{ place }}，{{name}}', { name: '甲' })
    expect(r.text).toBe('你好 甲，{{ place }}，甲')
    expect(r.missing).toEqual(['place'])
  })

  it('值里含 $ 不被当作替换模式', () => {
    expect(renderPrompt('{{a}}', { a: '$&' }).text).toBe('$&')
  })
})
