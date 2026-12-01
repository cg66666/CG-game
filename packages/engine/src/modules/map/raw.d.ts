// 测试里用 `?raw` 读提示词文件（Vite / Vitest 支持）；引擎本身不带 vite 类型，在这里声明。
declare module '*.md?raw' {
  const source: string
  export default source
}
