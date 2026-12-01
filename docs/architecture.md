# 架构说明

## 1. 目标
- 兼容 PC 与移动端。
- 玩法通过外部 LLM 动态推演。
- 每个玩法模块的内容都由 AI 随机生成。
- 开局动态生成地图。

## 2. 技术栈
- 已用：TypeScript、pnpm workspace、React + Vite、Zod、Vitest、Zustand（前端状态与存档）。
- 计划：
  - Immer（状态）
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
- 加载器在 `packages/engine/src/prompts/`（纯函数，不依赖 Vite）：
  - `parsePrompt(source)`：解析 `---` 包住的 YAML frontmatter（支持行内注释），返回 `{ meta, body }`；没有 frontmatter 时 `meta` 为 `{}`；解析失败或字段类型不对抛中文错误。
  - `extractVars(body)`：提取所有 `{{ 变量名 }}`（两侧可有空格），变量名允许字母、数字、下划线、点和中文，去重并按出现顺序返回。
  - `renderPrompt(body, vars)`：替换已提供的变量；没提供的保持原样并列入 `missing`。
- 前端用 `import.meta.glob` 以 `?raw` 加载 `modules/*/prompts/*.md`（`apps/web/src/prompts/files.ts`），供提示词调试台使用。

## 6. 设计原则
- 代码管规则和数值，LLM 管内容和叙事。
- LLM 输出提议 → 引擎校验（Zod + 业务规则）→ 写入状态 → 记事件日志。
- 随机性由代码注入（用种子随机数抽灵感词塞进提示词），不靠 LLM 自己随机。
- 开局地图由代码生成骨架、LLM 填内容，分层按需生成（开局只生成大陆级 + 出生地细节）。

## 7. 待定事项
- API key 方案：开发期已定为「`.env.local` + Vite 开发代理」，设置页另支持玩家直连自填（见第 9 节）；正式发布给他人、用作者的 key 时，是否加服务端网关（Hono）待定。
- 是否需要原生安装包。

## 8. 界面空壳与面板注册
- 前端 `apps/web`：Tailwind CSS v4，颜色全部是 CSS 变量（`src/index.css`），随 `prefers-color-scheme` 切换深浅色；不加载远程字体。
- 界面组件在 `apps/web/src/shell/`：`GameShell` 组合 `TopBar`、`NarrativeView`（叙事条目：`narration` / `action` / `system`）、`ActionBar`、`PanelSlot`、`MobileTabBar`。示例数据在 `shell/demo.ts`，接入推演后删除。
- 面板注册入口：`apps/web/src/panels/index.ts` 的 `panels` 数组（`PanelDef`：`id`、`title`、`slot: 'left' | 'right'`、`component`）。模块定义好后把它的界面面板加到这里；没有面板时显示虚线空位。
- 响应式：PC（≥1024px）三栏；平板（768–1023px）两栏，左右面板位上下叠放在一个侧栏；手机（<768px）单栏，行动区固定在底部，最下方是标签栏（推演 + 各面板）。
- 路由：不用路由库，监听 `hashchange`；`#/dev` 显示开发页（模块自检），其他地址显示游戏界面。

## 9. LLM 接入与设置
LLM 客户端在 `packages/llm`，接口契约见 [packages/llm/README.md](../packages/llm/README.md)。

- **两种连接方式**（设置页 `#/settings` 单选，存在 localStorage 键 `cg-game:llm-settings`）：
  - **开发代理**（默认）：接口地址固定为 `/api/llm`，不填 key。key 写在 `apps/web/.env.local`（参考 `.env.example`），由 Vite 开发代理在服务端注入，只在 `pnpm dev` 下可用，key 不会进浏览器。
  - **直连**：填接口地址和 API key。key 只保存在本机浏览器；部分服务商不允许浏览器跨域访问，连不上时改用开发代理。
- 两档模型名（强 / 快）；开发代理模式下默认取 `VITE_LLM_MODEL_STRONG` / `VITE_LLM_MODEL_FAST`。可勾选「服务商支持 json_schema 结构化输出」（默认不勾，DeepSeek 等不支持）。
- 设置页的「测试连接」用当前表单的值新建客户端，用快模型调 `generateText`，显示耗时和回复。
- 前端共用层在 `apps/web/src/llm/`：`getLlmClient()` 按当前设置创建客户端（设置变了会重建）；日志仓库是模块级单例、懒创建，创建失败（接入层未就绪）时调试台显示「LLM 接入层尚未就绪」而不是崩溃；`useLlmLogs()` 用 `useSyncExternalStore` 订阅日志。
- **开发页 `#/dev`** 有三个标签：
  - 模块自检：已注册模块按依赖排序。
  - 提示词调试：按模块目录列出提示词，显示 frontmatter 与正文，按 `{{变量}}` 生成输入框，实时渲染并高亮缺失变量；「运行」按 `meta.model`（缺省 fast）和 `meta.temperature` 流式输出，目录名等于已注册模块 id 且 `meta.output` 有值且模块有 `schema` 时改用 `generateObject` 校验，失败显示 `LlmValidationError` 的 `issues`；可取消，显示耗时与 token。
  - 调用日志：最近调用的时间、label、档位与模型、种类、耗时、成败、token，点开看完整 messages 与 output，可清空。

## 10. 游戏状态、时间与存档
- **种子随机数**：`packages/engine/src/random.ts`，`hashSeed(seed)` 把字符串变成 32 位整数，`nextRandom(state)` 是 mulberry32，返回 `[值, 新状态]`，值在 [0, 1)。纯函数，引擎里不用 `Math.random`；随机数状态存在存档的 `rng` 里，同一个种子、同样的操作顺序，结果可复现。
- **时间模块** `modules/time`（作者要求新增）：状态 `{ year, birthYear }`，`year` 是游戏纪年（开局第 0 年），年龄 = `year - birthYear`；开局 `birthYear = -16`（16 岁）。导出 `ageOf`、`advanceYears`（年数必须是非负整数）。
- **游戏状态** `packages/engine/src/game/`（纯函数，不依赖界面）：`GameState = { version: 1, seed, rng, time, realm, daoStepStartYear?, status: 'alive' | 'dead', deathReason? }`。动作都返回 `{ game, events }`，不修改入参，事件 `GameEvent = { kind: 'narration' | 'system', text }` 由界面追加成叙事条目：
  - `newGame(seed)`：炼体一境、修为 0、第 0 年 16 岁。
  - `meditateYears(game, years)`：实际打坐年数 = `min(years, 寿元 - 年龄)`，寿元耗尽即 `dead`（`寿元耗尽，坐化`，年龄停在寿元）；临破或打坐速度为 0 时只过时间；道境里打坐年数超过这一步剩余时限时，只走到时限那一年，处理身死回档（神境初期）。
  - `breakthrough(game, { pillBonus?, roll? })`：用 `nextRandom` 取随机数（`roll` 仅供测试注入），不花时间；进入道境的步数暂时固定为 9（TODO：以后由「道」模块决定），并记 `daoStepStartYear`。
  - `gainExternalExperience(game, amount, source)`：外部经验，战斗、奇遇接入前由境界面板的调试区使用；道境里步数变了就重置 `daoStepStartYear`。
  - 死亡后调用任何动作都抛错。
- **前端状态** `apps/web/src/game/store.ts`（Zustand + `persist`）：保存 `game` 和叙事条目 `entries`（最多 500 条），动作 `meditate`、`breakthrough`、`gainExp`、`sendAction`、`newGame` 调引擎函数并把事件追加成 `system` 条目。
- **存档**：自动存 localStorage，键 `cg-game:save`，带 `version`（目前 1）；localStorage 不可用或存档结构不对时退化为不存档、直接开新游戏，不报错。新游戏种子 = 时间戳 + 随机数，只在开局生成一次。顶栏菜单的「新游戏」先确认再开；「存档」仅显示「已自动保存」，不可点。
- **界面**：顶栏状态栏位显示境界状态、年龄 / 寿元、纪年（手机只显示境界状态）；`RealmPanel`（`panels/index.ts` 注册为左侧面板位，手机在底部「境界」标签）有修为条与临破线、打坐、突破、调试经验；坐化遮罩 `DeathOverlay` 挂在 `GameShell` 上，盖住整个界面，只能「重新开始」。
