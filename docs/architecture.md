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

## 11. 战斗（外出历练）
作者定的规则：战斗前没有敌人信息，开打时才由 AI 即时生成；一场战斗以 AI 写的叙事为主，中途随机插入「抉择」（可能限时，限时的一定有正确答案，超时视为选了错误答案）；胜负由主角战力与敌人战力的比值决定（见下面的属性与战力）：抉择全对时，敌人战力不高于主角一定胜利，高于主角则胜利或成功逃遁；有选错（含超时）时战斗继续，全部抉择结束后按「战力胜率 + 选对次数 × correctBonus − 选错次数 × wrongPenalty」（限制在 minWinChance 到 0.95）掷骰，赢了胜利，输了落败；落败损失一部分修为并养伤（花年头，可能把寿元耗尽而坐化），不会死于战斗本身；胜利后有一定概率得到战利品：物品的品级就是境界，只会得到品级不低于主角当前大境界的物品；是否带战利品及品级在生成敌人前就掷好（`plan.lootGrade`，`rollLootGrade` 按 `COMBAT.lootGradeChances` 从最高一档往下累加判定，合计约 29.1%），遭遇提示不透露。

- **引擎** `packages/engine/src/modules/combat/`（`combatModule`，id `combat`，依赖 `realm`、`time`；没有自己的持久状态，战斗只改 `GameState`）：
  - `data.ts`：词库（`ENEMY_KINDS`、`TERRAINS`、`ELEMENTS`）与草稿数值 `COMBAT`（抉择次数权重、限时概率与秒数、敌人小境界偏移权重 `offsetWeights`（-1 到 +3）、更强对手全对时的胜率、奖励与惩罚比例、养伤年数、每场花几年），作者可改。
  - `schemas.ts`：`enemySchema`（名字、称号、外貌、1–3 项能力）、`choiceSchema`（2–4 个选项，至少一个错误选项）、`choiceSchemaFor(timed)`（限时版再要求至少一个正确选项）、`timeoutAnswer(choice)`（超时视为选了第一个错误选项）。名字与提示词 frontmatter 的 `output` 一致，LLM 客户端按它校验并修复重试。
  - 规则（纯函数，随机数全走 `game.rng`）：`enemyRealmFor(player, offset)`（按小境界偏移逐个上下移动，可跨进相邻大境界，到顶或到底停住，道境沿用主角步数）、`planBattle(game)`（定偏移和强弱档 `tier`、敌人境界、敌人战力 `enemyPower`、灵感词、抉择次数及各次限时与否）、`resolveBattle(plan, answers, game)`（`win` / `escape` / `defeat`；answers 数量必须等于抉择数，有选错时按 `winChanceWithAnswers` 掷骰）、`applyBattleResult(game, plan, outcome)`（先过 `yearsPerBattle` 年；胜利按当前小境界所需修为的比例给外部经验；落败扣修为不掉小境界，再养伤；逃遁无奖惩；过程中坐化就不再结算）。
- **属性与战力**（作者定的规则，数值草稿都在 `game/attributes.ts` 顶部，作者可改）：
  - 四项属性：攻击、防御、身法、神识。境界基础值 `basePower(位置) = 100 × 4^(大境界序号 − 1) × 2^(小境界下标 / (小境界数 − 1))`（小境界数为 1 时第二项取 1，道境用 `daoSteps`）：同一大境界里从第一个小境界到最后一个翻一倍，每进一个大境界，第一个小境界是上一个大境界第一个小境界的 4 倍，大境界之间有断层。基础属性四项都等于当前位置的基础值。
  - **属性实物**：效果 `attrAtk` / `attrDef` / `attrAgi` / `attrSpi`，归属模块 `passive`（常驻，不需要触发，也不掷骰），加成 = 物品品级大境界第一个小境界的基础值 × `attrItemRatio`（0.15）。品级高 1 个大境界约 +60%、高 2 个约 +240%、高 3 个约 +960%（相对主角当前大境界第一个小境界）；低于主角大境界的失效。`playerAttributes(game)` 返回 `{ base, bonus, total }`。
  - **战力** `combatPower` = 攻击 × 0.35 + 防御 × 0.25 + 身法 × 0.2 + 神识 × 0.2（神识以后也会用于抉择和交友）。**敌人战力** `enemyPower(位置, rng)` = 敌人位置的基础值 × 随机(0.9–1.1)，敌人没有宝物，开打前就掷好放进 `plan.enemyPower`。
  - **胜率** `winChanceByPower(r) = clamp(1 / (1 + (1 / (r × 1.15))^4), minWinChance, 0.95)`，`r` = 主角战力 / 敌人战力，取代原来按强弱查表的 `winChanceNoChoice`。抉择的修正（选对加、选错减）和 `combatWin` 实物加成加在这个胜率上，仍受上下限约束。「更强」按战力判定：敌人战力高于主角才算。
  - **越阶**：敌人可能比主角高 1 到 3 个小境界，高得越多出现得越少（`offsetWeights`）。属性够高就能越阶，大多是越小境界；跨大境界作战，只有高出好几个大境界的属性实物才撑得起来。`narrate-to-choice.md` 和 `narrate-ending.md` 的 `power` 变量由 `battlePowerText(game, plan)` 填一句实力对比（敌人境界高于主角且有属性实物加成时补「（你有宝物加持）」）。
  - 界面：境界面板有属性区（四项总值、加成单独标出，以及战力）；行囊里属性实物显示「常驻：攻击 +N」。
- **物品与行囊**（作者定的规则，数值草稿都在 `game/items.ts` 顶部，作者可改）：
  - **数据结构**：`game/item.ts` 的 `itemSchema` 是 AI 输出（只有 `name`、`kind` 两到四字、`description`）；`Item` 再加 `id`、`category`（`consumable` 消耗品 / `artifact` 实物）、`effect`（`null` 表示没有效果，旧物品才会这样）、`grade`（品级即境界 id）、`obtainedYear`，后四项由代码在放进行囊时填入。`GameState.inventory: Item[]`，`GameState.buffs = { breakthroughBonus, healCharges }`（消耗品留下的效果，新游戏为 0）。
  - **掉落**：`planBattle` 掷出 `lootGrade` 后，再按 `ITEMS` 的权重掷 `lootCategory` 和 `lootEffect`（交友效果权重为 0，模块接入前不掉）；`lootPromptText(plan)` 生成 `enemy.md` 的 `loot` 变量，如「有，品级：星辰境，类别：实物，效果：战斗中有几率提高胜率」，没有战利品是「无」。`enemySchemaFor(hasLoot)` 在带战利品时要求 `loot` 必填；`applyBattleResult` 只有胜利且有战利品才放进行囊。
  - **消耗品**：`useItem(game, itemId)` 用一次就从行囊移除。`exp` 走外部经验（可越过临破，数值 = 当前小境界所需修为 × 0.15 × 品级倍率）；`breakthrough` 把成功率加成记进 `buffs.breakthroughBonus`（可叠加），`breakthrough()` 把它和传入的 `pillBonus` 相加，不论成败都清零，最终仍受 `maxRate` 限制；`heal` 使 `healCharges + 1`，战斗落败时消耗一次，免掉养伤年数。品级倍率：同境界 1，每高一个大境界 +1，低于主角每低一个大境界减半（`gradePower`）。实物和没有效果的物品调用 `useItem` 报错。
  - **实物**：被动生效，不需要装备，各自独立掷骰。`artifactTriggerChance(item, realmId)`：品级低于主角大境界为 0（失效），否则 `min(0.2 + 0.1 × 高出的大境界数, 0.8)`；`rollArtifacts(game, 'combat' | 'meditation' | 'social')` 只掷当前模块里有效的实物，返回触发的实物和更新了 rng 的 `game`。失效的实物以后可分解、买卖、送人，等相关模块再做，界面只写「待实现」。
    - 战斗：`combatWin` 触发的件数给这一战所有胜负掷骰的胜率 +0.15（叠加）；`combatExp` 在胜利时让经验 ×(1 + 0.5 × 件数)；`combatGuard` 在落败时不扣修为。`resolveBattle` 和 `applyBattleResult` 都接收 `triggered`；`artifactsPromptText(triggered, outcome)` 生成 `narrate-ending.md` 的 `artifacts` 变量（每行「名字：作用」，没有就是「（无）」）。
    - 打坐：`meditateYears` 在这次打坐真的会涨修为时才掷骰，`meditationExp` 触发后速度 ×(1 + 0.5 × 件数)，仍然最多到临破线，出关年数按提高后的速度算。
  - **界面与存档**：右侧「行囊」面板按「消耗品」「实物」分组：消耗品显示效果和按当前境界算出的数值及「使用」按钮；实物显示挂在哪个模块、效果和当前触发概率，失效的灰显并写「已失效（低于你的境界）· 分解 / 买卖 / 送人（待实现）」。境界面板的突破成功率算上破境丹加成并单独标出，有疗伤次数时显示「疗伤 ×N」。存档版本升到 4，`upgradeSavedGame` 给旧存档补空行囊、物品品级（炼体）、`buffs`，并把旧物品中种类是「丹药」的改成消耗品（加修为），其余改成实物、没有效果。
- **时间推进公共逻辑**在 `game/index.ts`：`clampYears(game, years)`（按寿元和道境步时限截断）、`elapse(game, years, events)`（前进并检查坐化 / 道境身死回档）、`spendTime(game, years, events)`（两者合一）。打坐和战斗养伤都走它们。
- **提示词**：`modules/combat/prompts/` 下 `enemy.md`、`narrate-to-choice.md`、`choice.md`、`narrate-ending.md`，由作者编写。
- **前端流程** `apps/web/src/combat/flow.ts` 的 `startBattle()`：开打前按各提示词档位 `checkReady`，不通过只加一条系统提示 → `planBattle`（随机数状态立即写回）→ `enemy.md` 生成敌人 → 每次抉择：`narrate-to-choice.md` 流式叙事（追加一条 `narration` 条目，边生成边更新）→ `choice.md` 生成抉择 → 等玩家选（限时的到点自动按超时处理）→ `resolveBattle` → `narrate-ending.md` 流式结局 → `applyBattleResult` 结算并追加事件。每次调用的 label 是 `combat:enemy` / `combat:narrate` / `combat:choice` / `combat:ending`。任何一步出错（含玩家点「放弃历练」）只追加「推演失败：…，本次历练作废」，不结算、不花时间。
- **界面状态**在 `apps/web/src/game/store.ts` 的 `combat`（阶段、取消用的 `AbortController`、当前抉择及倒计时截止时间），不持久化；战斗期间打坐、突破、调试经验都不响应。`combat/CombatPanel.tsx` 在战斗期间替换行动区：推演中显示状态和「放弃历练」，抉择时显示局面、选项和倒计时条，选完不提示对错，对错由结局叙事交代。入口是境界面板的「外出历练」按钮和行动区的「外出历练」选项；手机上战斗开始会自动切回「推演」标签。

## 12. 地图与游历
作者定的规则：地图随境界由小向大扩展，一次显示三级，嵌套成一张图；主角在地图上走动，游历途中随机发生事件（目前只有战斗事件，交易、交友、奇遇等模块以后接入），大部分事件可以选择参不参加并显示风险与收益推测，少部分避无可避。

- **层级**：区域分 0–16 级，级别和大境界序号对应；第 0 级是「地点」（最小单位，可前往），第 k 级区域由若干个第 k−1 级区域组成。主角大境界序号为 o 时，可见 R_o、R_o+1、R_o+2（不超过 16），三者都包含主角，主角站在 R_o 的某个格子里，游历就是在 R_o 的格子之间移动。突破后删掉最低一级（它整体变成上一级里的一个格子，主角站在这个格子上）并向外扩展出新的最大一级；道境身死回到神境初期则删掉多余的最大一级、把当前所在的格子重新细分。尺度表、地形灵感词、风貌灵感、格子数范围（6–8）和游历事件数值都在 `modules/map/data.ts`（草稿，作者可改）。
- **引擎** `packages/engine/src/modules/map/`（`mapModule`，id `map`，依赖 `realm`）：
  - 几何 `geometry.ts`：每个区域用局部坐标系 [0, 1000]²；格子种子点用最小间距的拒绝采样，Lloyd 松弛 2 次，`d3-delaunay` 生成 Voronoi（限定在边界内），保存每个格子的 `center`、`polygon` 和 Delaunay 邻接。几何的随机数全由「种子 + 级别 + 上级格子」派生（`hashSeed` + `nextRandom`），不动 `game.rng`，所以同一个种子总得到同样的地图，且生成地图不影响战斗等随机序列。
  - 数据 `GameState.map?: MapState`（可序列化）：`regions`（只放可见的几级，从小到大）和 `locationCellId`；`MapRegion.parentCellId` 记它在上一级里对应的格子；`named: false` 表示还没拿到 AI 的名字，用占位名（「无名之地·一」）。下级区域的名字、地形、描述取自它在上级里对应的格子（`syncIdentities`）。
  - `createMapSkeleton(game)` 建好可见几级的几何和占位名，随机选起点；`mapTasks(game)` 返回 `{ game, tasks }`：先同步删掉多余的区域（不需要 AI），再列出任务——命名（`name`，从大到小）、缺高一级（`parent`）、缺低一级（`children`）；任务之间有依赖，调用方做完一个重新调用。命名任务带 `mode`：`world`（最大一级，world.md）、`children`（region-children.md）、`parent`（最大一级下面已有有真名的原区域，region-parent.md，原区域所在的格子保持不变）。`planMapTask(game, task)` 给出提示词文件、变量和输出形状，`mapSchemaFor(shape)` 按实际个数校验数组长度；`applyParent` / `applyChildren` / `applyNames` 把几何和 AI 结果写进状态，不给结果（AI 失败）时用占位名并保持 `named: false`，以后可重试。向外扩展时新区域里正好有一个格子代表原区域，其余格子是 siblings。
  - `currentLocation`、`locationChain`、`locationLabel`（「青石乡 · 落霞镇」）、`travelTo(game, cellId)`（只能去 R_o 里的其他格子）。**移动要花时间**：路程年数 = 按 Delaunay 邻接 BFS 的跳数 × 每格年数（`TRAVEL_EVENTS.yearsPerHop` 按大境界序号查表：1–5 序号每格 1 年，6–11 每格 2 年，12–16 每格 3 年），走公共时间推进（路上照样检查寿元耗尽坐化、道境步时超限回档）；同时按打坐 `meditationRatio`（0.5）的效率给保底经验，最多涨到临破线，不触发打坐实物，轮回境及以上打坐速度为 0 就没有保底；`travelEstimate(game, cellId)` 给出预计跳数、年数和保底经验（信息卡「前往」旁显示）。先结算路程再掷途中事件，坐化后不再掷事件。
  - 游历事件 `events.ts`：`rollTravelEvent(game)` 先按 `eventChance`（0.6）判断有没有事件，再按 `typeWeights` 抽类型（目前只有战斗，其余权重 0、代码留 TODO），再按 `unavoidableChance`（0.2）定能否避开；战斗事件用 `planBattle(game, { terrain })` 定好安排，地形取刚到的格子（地名加地形）。风险按双方战力比分档（低 / 中 / 高 / 极高，偏移再定下限），收益按偏移和有无战利品分档（寻常 / 可观 / 丰厚，有战利品加「隐有宝光」），各自有 `estimateErrorChance`（25%）的概率偏一档，所以只是推测。
  - `planBattle` 新增可选参数 `{ terrain }`；不传时照旧随机，两种情况消耗的随机数一样多。
- **前端**：
  - `apps/web/src/map/flow.ts`：`runMapTasks()` 依次调 AI（label `map:name` / `map:parent` / `map:children`），显示进度遮罩「天地初开……（1/3）」；LLM 没配置或调用失败时缺的区域用占位名建好并停下，地图面板显示「地名未生成，点此重试」。`useMapSync()` 挂在 `GameShell`，没有地图（新游戏、旧存档）或大境界变了（突破、道境身死回档）就触发；向外扩展时叙事里加一条「眼界大开，看到了更广阔的{尺度名}」。`travel(cellId)`：`travelTo` → 叙事「你动身前往 XX」→ `rollTravelEvent`：无事「一路平安，抵达 XX」；可避免事件存进 `pendingEvent`，行动区换成 `TravelEventCard`（风险与收益推测，「前去一探」「绕道而行」）；不可避免事件叙事「途中遭遇伏击，避无可避」直接开战。`startBattle({ plan })` 接受预先定好的安排；不传时（外出历练）在当前所在地现掷，地形取当前格子。战斗中、事件待选、生成地图中都不能前往。
  - `panels/MapPanel.tsx`（右侧面板，行囊之前）：一张 SVG 嵌套画出可见三级——`map/layout.ts` 的 `placeRegions` 把下一级的 [0, 1000]² 等比缩放（取外接矩形短边、居中）进上一级对应格子的外接矩形，再用 `clipPath` 裁成格子形状；描边逐级加粗并换色，地形按地形词里的字映射成低饱和的水墨色块；主角位置是朱砂点。顶部三个按钮（本地·乡野 / 郡县 / 州府……）用 `viewBox` 补间切换，也支持滚轮缩放、拖拽平移和手机双指缩放；点格子弹出信息卡（名字、地形、描述、所属区域，R_o 里的格子有「前往」按钮，当前所在格标「你在这里」）。面板下方另有本地地点的按钮列表，方便键盘与手机操作。顶栏状态栏显示当前位置（手机省略）。
  - 存档版本升到 5：地图跟着存档；`upgradeSavedGame` 校验 `map`，没有或结构不对就去掉，进入游戏后触发「天地初开」。待选的游历事件和地图生成进度不存档。

## 13. 功法
作者定的规则：功法是实物里掉率较低的一种，品级就是境界；拿到后要「参悟」，收进功法列表才能修炼。数值全在 `packages/engine/src/game/techniques.ts` 的 `TECHNIQUES`（草稿，作者可改）。

- **适合度**：每部功法拿到时用种子随机数在 [0.2, 0.9] 里均匀掷定，之后不变，就是同品级时每年修炼的成功率；品级每比主角大境界高一个，成功率 × 0.5。
- **挂载修炼**：打坐和游历时最多挂载 2 部；每过一年，每部挂载的功法按成功率掷骰，成功经验 +1，挂载不影响修为增长。战斗、养伤、突破的时间不修炼。
- **四层**：入门 → 小成 → 大成 → 圆满（`level` 1–4，0 是未入门）。同品级时升层需 10 / 20 / 40 / 80 点经验，品级每高一个大境界 × 2，低于主角每低一个 × 0.5（至少 1）；升层后剩余经验带入下一层，圆满后停止并自动卸下，圆满的不能再挂载。层数越高效果系数越大（0 / 0.5 / 0.7 / 0.85 / 1），入门就开始生效，生效不需要挂载。
- **两种类型**（掉落时各 50%，效果按权重再掷）：
  - 被动型：和实物一样挂在模块上（`combatWin` / `combatExp` / `combatGuard` 在战斗里，`meditationExp` 在打坐里），触发概率 = 实物的触发概率（`artifactTriggerChance` 的算法：同品级 0.2，每高一个大境界 +0.1，上限 0.8）× 层系数；主角大境界序号 − 品级序号 ≥ 2 就失效（差 1 个还有效，按同品级算）。
  - 属性型：常驻加属性（`attrAtk` 等），加成 = 品级大境界第一个小境界的基础值 × 0.3 × 层系数，永不失效，并进 `playerAttributes` 的 `bonus`。
- **掉落与数据结构**：消耗品权重不变；`ITEMS.artifactEffectWeights` 里加了一项 `technique`（0.15，其余按比例缩小，合计 1），大类权重（消耗品 0.6 / 实物 0.4）不变，所以功法约占战利品的 6%。功法物品的 `category` 是 `'artifact'`、`effect` 是 `'technique'`，具体效果存在 `techniqueEffect`（`combatWin` / `attrAtk` 等）、适合度存在 `compatibility`；`planBattle` 掉出功法后用 `rollTechniqueTraits` 掷类型、具体效果和适合度（`lootTechniqueEffect`、`lootCompatibility`）。`lootPromptText` 写成「有，品级：星辰境，类别：实物·功法（被动型），效果：战斗中有几率提高胜率」。功法没参悟时留在行囊里，不触发、不加属性、不算失效（`rollArtifacts`、`attributeBonusOf`、`artifactTriggerChance`、`isArtifactExpired` 都跳过 `effect === 'technique'`）。
- **引擎函数**（`game/techniques.ts`）：`learnTechnique(game, itemId)`、`setTechniqueMounted(game, techId, mounted)`（挂满或圆满时抛错，两者都返回 `ActionResult`）、`techniqueSuccessRate`、`expToNextLevel`、`trainTechniques(game, years)`、`rollPassives(game, module)`（统一掷实物和功法，返回的触发列表用 `source: 'artifact' | 'technique'` 区分；`rollArtifacts` 仍然只掷实物）。事件文字：「《XX》参悟有得，经验 +N」「《XX》修炼至小成」「《XX》运转：提高胜算」；结局叙事的 `artifacts` 变量里功法写成「《XX》：效果说明」。
- **逐年掷骰的做法**：`trainTechniques` 对每部挂载的功法先掷出这段时间的成功次数，再依次灌进各层。年数不超过 `exactYearsCap`（200）时逐年各掷一次骰（精确）；超过时用二项分布 Binomial(年数, 成功率) 的正态近似一次掷出（期望值加随机），避免游历上千年时循环过多。成功率按调用时主角的境界算。
- **接入**：`meditateYears` 按实际打坐的年数训练（包括打坐速度为 0、只过时间的境界；临破线已到不花时间则不训练），打坐时的 `meditationExp` 改用 `rollPassives`；`travelTo` 按路程年数训练；战斗用 `rollPassives(game, 'combat')`。
- **存档**：`GameState.techniques: Technique[]`（新游戏为空，`upgradeSavedGame` 给旧存档补空数组）；persist 版本升到 6。
- **前端**：行囊里功法单独分一组「功法」，显示「功法 · 被动型 / 属性型 · 适合度 65%」和效果说明，按钮「参悟」；新面板「功法」（`panels/TechniquePanel.tsx`，左侧，境界之后）显示每部功法的层、修炼进度条、本次成功率（品级高时写「适合度 65% · 品级压制后 33%」）、当前效果数值、挂载 / 卸下按钮和「已挂载 n/2」，失效的被动功法灰显；境界面板打坐按钮下方显示「修炼中：《XX》《YY》」。
