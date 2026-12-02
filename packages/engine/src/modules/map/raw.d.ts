// 测试里用 `?raw` 读提示词文件（Vite / Vitest 支持）；引擎本身不带 vite 类型，在这里声明。
declare module '*.md?raw' {
  const source: string
  export default source
}

// 同样用来在测试里检查前端的事件入口文件是否齐全
declare module '*.ts?raw' {
  const source: string
  export default source
}
