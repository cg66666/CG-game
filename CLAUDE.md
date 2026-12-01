# CG-game

PC + 移动端的文字修仙游戏，用外部 LLM API 动态推演。

## 目录
- `packages/engine`：纯 TS 引擎，不依赖界面，不构建，直接以源码导出。
- `apps/web`：Vite + React 前端。

## 常用命令
`pnpm install` / `pnpm dev` / `pnpm test` / `pnpm typecheck` / `pnpm build`

## 模块
模块放在 `packages/engine/src/modules/<id>/`，在 `modules/index.ts` 注册，从 `_template` 复制。
模块的界面面板在 `apps/web/src/panels/index.ts` 注册；开发自检页在 `#/dev`。

**约定：模块清单由项目作者逐个定义，不要自行新增玩法模块；提示词正文由作者提供，不要自行编写。**

## 原则
代码管规则和数值，LLM 管内容和叙事；LLM 只输出「提议」，引擎校验后才写入状态。详见 `docs/architecture.md`。
