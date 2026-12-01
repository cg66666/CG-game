# 架构说明

## 1. 目标
- 兼容 PC 与移动端。
- 玩法通过外部 LLM 动态推演。
- 每个玩法模块的内容都由 AI 随机生成。
- 开局动态生成地图。

## 2. 技术栈
- 已用：TypeScript、pnpm workspace、React + Vite、Zod、Vitest。
- 计划：
  - Zustand + Immer（状态）
  - Vercel AI SDK + OpenAI 兼容协议（LLM，可接 DeepSeek / 通义 / Kimi / 智谱 / OpenAI / Claude / Ollama）
  - Hono（LLM 网关：不暴露 key、绕过跨域、统一日志）
  - Dexie / IndexedDB（存档）
  - 种子随机数 + d3-delaunay + simplex-noise（地图骨架）
  - SVG（地图显示）
  - 先做 PWA，需要安装包时用 Tauri 2

## 3. 目录结构
```
apps/
  web/             Vite + React 前端
  server/          （计划）Hono LLM 网关
packages/
  engine/          纯 TS 引擎：模块接口、注册表、各玩法模块
    src/modules/   模块注册入口与各模块目录
  llm/             （计划）LLM 调用封装
  worldgen/        （计划）程序化地图生成
docs/
```

## 4. 模块机制
`GameModule` 字段：

| 字段 | 说明 |
| --- | --- |
| `id` | 唯一标识：小写字母开头，只含小写字母、数字、短横线 |
| `name` | 中文名，界面显示用 |
| `description` | 可选，模块说明 |
| `deps` | 依赖的其他模块 id；初始化和推演按依赖顺序执行 |
| `schema` | 本模块状态的 Zod 结构，也用来约束 LLM 结构化输出 |
| `prompts` | 键 → 本模块 `prompts/` 目录下的文件名 |
| `init(ctx)` | 开局生成本模块初始状态 |
| `onTick(ctx, state)` | 推演时调用，返回新状态；不返回表示不变 |

- 注册入口：`packages/engine/src/modules/index.ts`。
- 执行顺序：`ModuleRegistry.resolveOrder()` 按 `deps` 拓扑排序，被依赖者在前，无依赖关系的保持注册顺序。
- 新增模块：复制 `_template` 为 `<id>/` → 改 id、name、schema → 在 `prompts/` 放提示词 → 到 `modules/index.ts` 注册 → 跑 `pnpm test`。

## 5. 提示词约定
- 放在模块目录 `prompts/*.md`。
- frontmatter 字段：`description`、`model`（档位：strong / fast）、`temperature`、`output`（约束输出的 schema 名）。
- 正文用 `{{变量}}` 引用上下文。
- 内容由项目作者编写。

## 6. 设计原则
- 代码管规则和数值，LLM 管内容和叙事。
- LLM 输出提议 → 引擎校验（Zod + 业务规则）→ 写入状态 → 记事件日志。
- 随机性由代码注入（用种子随机数抽灵感词塞进提示词），不靠 LLM 自己随机。
- 开局地图由代码生成骨架、LLM 填内容，分层按需生成（开局只生成大陆级 + 出生地细节）。

## 7. 待定事项
- API key 方案：纯前端由玩家自填 / 走服务端网关。
- 是否需要原生安装包。

## 8. 界面空壳与面板注册
- 前端 `apps/web`：Tailwind CSS v4，颜色全部是 CSS 变量（`src/index.css`），随 `prefers-color-scheme` 切换深浅色；不加载远程字体。
- 界面组件在 `apps/web/src/shell/`：`GameShell` 组合 `TopBar`、`NarrativeView`（叙事条目：`narration` / `action` / `system`）、`ActionBar`、`PanelSlot`、`MobileTabBar`。示例数据在 `shell/demo.ts`，接入推演后删除。
- 面板注册入口：`apps/web/src/panels/index.ts` 的 `panels` 数组（`PanelDef`：`id`、`title`、`slot: 'left' | 'right'`、`component`）。模块定义好后把它的界面面板加到这里；没有面板时显示虚线空位。
- 响应式：PC（≥1024px）三栏；平板（768–1023px）两栏，左右面板位上下叠放在一个侧栏；手机（<768px）单栏，行动区固定在底部，最下方是标签栏（推演 + 各面板）。
- 路由：不用路由库，监听 `hashchange`；`#/dev` 显示开发页（模块自检），其他地址显示游戏界面。
