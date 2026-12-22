// 本项目没有安装 @types/node：这里只声明存档接口用到的少数 node 模块 API，够类型检查通过即可。
// 如果以后装了 @types/node，删掉这个文件。
declare module 'node:fs' {
  export function existsSync(path: string): boolean
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function writeFileSync(path: string, data: string, encoding?: 'utf8'): void
  export function renameSync(oldPath: string, newPath: string): void
  export function copyFileSync(src: string, dest: string): void
  export function readdirSync(path: string): string[]
  export function unlinkSync(path: string): void
}
declare module 'node:path' {
  export function join(...parts: string[]): string
  export function resolve(...parts: string[]): string
  export function dirname(path: string): string
}
declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}
