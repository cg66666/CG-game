# CG-game

PC + 移动端的文字修仙游戏，用外部 LLM API 动态推演。

## 目录
- `packages/engine`：纯 TS 引擎，不依赖界面，不构建，直接以源码导出。
- `packages/llm`：LLM 接入层（OpenAI 兼容协议、结构化输出校验与修复重试、流式、调用日志），公开契约在 `src/types.ts`，改导出签名前先查使用方。
- `apps/web`：Vite + React 前端。设置页 `#/settings`，开发页 `#/dev`（模块自检、提示词调试、调用日志），模块链图 `#/modules`（3D，数据在 `src/modules-map/data.ts`，与 `docs/modules.md` 同步维护）。

## LLM 配置
开发时 key 写在 `apps/web/.env.local`（参考 `.env.example`，不提交），经 Vite 开发代理 `/api/llm` 注入，不进浏览器；设置页也支持直连自填 key。详见 `packages/llm/README.md`。

## 常用命令
`pnpm install` / `pnpm dev` / `pnpm test` / `pnpm typecheck` / `pnpm build`

## 模块
模块放在 `packages/engine/src/modules/<id>/`，在 `modules/index.ts` 注册，从 `_template` 复制。
模块的界面面板在 `apps/web/src/panels/index.ts` 注册；开发自检页在 `#/dev`。

**约定：模块清单由项目作者逐个定义，不要自行新增玩法模块；提示词正文由作者提供，不要自行编写。**

## 原则
代码管规则和数值，LLM 管内容和叙事；LLM 只输出「提议」，引擎校验后才写入状态。详见 `docs/architecture.md`。
