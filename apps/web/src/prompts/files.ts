export interface PromptFile {
  /** 模块目录名，如 _template */
  moduleDir: string
  /** 文件名，如 example.md */
  name: string
  path: string
  source: string
}

const raw = import.meta.glob<string>('../../../../packages/engine/src/modules/*/prompts/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

export const promptFiles: PromptFile[] = Object.entries(raw)
  .map(([path, source]) => {
    const m = /modules\/([^/]+)\/prompts\/([^/]+)$/.exec(path)
    return { moduleDir: m?.[1] ?? '', name: m?.[2] ?? path, path, source }
  })
  .sort((a, b) => a.moduleDir.localeCompare(b.moduleDir) || a.name.localeCompare(b.name))
