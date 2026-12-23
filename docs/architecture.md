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
- 界面组件在 `apps/web/src/shell/`：`GameShell` 组合 `TopBar`、`NarrativeView`（叙事条目：`narration` / `action` / `system`）、`ActionBar`、`PanelSlot`、`MobileTabBar`。行动区 `ActionBar` 只有「游历本地」、站在市集时的「逛市集」两个按钮和一个自由输入框（见第 17 节）。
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
- **打坐速度**（`modules/realm/numbers.ts` 的 `meditationPerYear`，用户 2026-12-09 定，数值草稿）：「一辈子都在打坐能攒到本境界总修为的比例」随寿元递减，按 log10(寿元) 线性从炼体 30% 降到苍穹 5%；速度 = 比例 × 本境界总修为 ÷ 寿元，取最接近的偶数（使游历保底经验 = 速度 × 0.5 为整数）。每年修为：炼体 24、星辰 44、日月 92、天人 160、融天 186、化天 204、通天 188、踏天 170、苍穹 120（原来 50 / 80 / 200 / 350 / 500 / 650 / 800 / 1000 / 1200，各境界都约 50%）；炼体寿元 2026-12-10 由 100 改为 150，速度按 30% 重算（原 34 → 24），其余境界不变；轮回及以上仍为 0。游历与赶路的保底经验仍是打坐速度的一半，跟着一起降。
  - `breakthrough(game, { pillBonus?, roll? })`：用 `nextRandom` 取随机数（`roll` 仅供测试注入），不花时间；进入道境的步数暂时固定为 9（TODO：以后由「道」模块决定），并记 `daoStepStartYear`。
  - `gainExternalExperience(game, amount, source)`：外部经验，战斗、奇遇接入前由境界面板的调试区使用；道境里步数变了就重置 `daoStepStartYear`。
  - 死亡后调用任何动作都抛错。
- **前端状态** `apps/web/src/game/store.ts`（Zustand + `persist`）：保存 `game` 和叙事条目 `entries`（最多 500 条），动作 `meditate`、`breakthrough`、`gainExp`、`newGame` 调引擎函数并把事件追加成 `system` 条目。
- **市集存档**：`GameState.market` 只留最近一次逛的市集（买走的、讨过价的都记着），是可选字段，没逛过没有，旧存档不用迁移（`upgradeSavedGame` 校验后原样保留）。
- **存档**：自动存 localStorage，键 `cg-game:save`，带 `version`（目前 1）；localStorage 不可用或存档结构不对时退化为不存档、直接开新游戏，不报错。新游戏种子 = 时间戳 + 随机数，只在开局生成一次。顶栏菜单的「新游戏」先确认再开；「存档」仅显示「已自动保存」，不可点。
- **界面**：顶栏状态栏位显示境界状态、年龄 / 寿元、纪年（手机只显示境界状态）；`RealmPanel`（`panels/index.ts` 注册为左侧面板位，手机在底部「境界」标签）有修为条与临破线、打坐、突破、调试经验；坐化遮罩 `DeathOverlay` 挂在 `GameShell` 上，盖住整个界面，只能「重新开始」。

## 11. 战斗
作者定的规则：战斗前没有敌人信息，开打时才由 AI 即时生成；一场战斗以 AI 写的叙事为主，中途随机插入「抉择」（可能限时；选项和前文对应、能推理，每次抉择有 3–4 个选项，评级 1–4（上策、中策、下策、败招）可以重复，但至少有一个能提高胜率、一个会降低胜率，超时视为选了评级最低的选项）；胜负由主角战力与敌人战力的比值决定（见下面的属性与战力）：**没有「全对必胜」**：战斗结果有胜利、成功逃遁、落败三种。战力对比胜率 ≥ 1 的碾压局也照常安排抉择，但结果必胜（不会输，也就没有自动逃脱）；其余每次抉择（含超时）都只是在胜率上加评级加成（选到这次最高评级的选项也一样，只在复盘里显示「最佳」），全部抉择结束后按「战力胜率 + 各次评级加成之和（`COMBAT.ratingBonus`：上策 +0.15、中策 +0.05、下策 −0.10、败招 −0.25，草稿）」（限制在 minWinChance 到 1）掷骰，赢了胜利，输了再按自动逃脱几率掷一次，成功就是「成功逃遁」，否则落败。**逃跑**（数值是 `COMBAT.escape`，草稿）：一是玩家每次抉择时可以点代码固定加在 AI 选项下面的「设法脱身（逃跑）」（不是 AI 选项，没有评级，不参与打乱顺序），用游戏随机数掷主动成功率 `activeEscapeChance(运) = clamp(0.4 + 运 / 250, 0.2, 0.9)`（运 50 时 60%）：成功战斗立刻结束，后面的抉择不再出现；失败这次抉择按选了评级最低的选项处理，战斗继续；限时抉择超时仍视为选了最差的 AI 选项，不算逃跑；二是输了以后自动逃掉，几率 `autoEscapeChance(运) = clamp(运 / 200, 0, 0.5)`（运 50 时 25%）。逃跑成功（不论主动还是自动）没有修为、没有战利品、不扣修为、不养伤，只扣运 5（最低到 0），和胜利、落败一样不推进时间，事件写「成功脱身，运 −5」；落败损失一部分修为并养伤（花年头，可能把寿元耗尽而坐化），不会死于战斗本身；胜利后有一定概率得到战利品：物品的品级就是境界，只会得到品级不低于主角当前大境界的物品；是否带战利品及品级在生成敌人前就掷好（`plan.lootGrade`，`rollLootGrade` 按 `COMBAT.lootGradeChances` 从最高一档往下累加判定，合计约 29.1%），遭遇提示不透露。

- **引擎** `packages/engine/src/modules/combat/`（`combatModule`，id `combat`，依赖 `realm`、`time`；没有自己的持久状态，战斗只改 `GameState`）：
  - `data.ts`：词库（`TERRAINS`、`ELEMENTS`）与草稿数值 `COMBAT`（敌人是修士的概率 `humanChance`、抉择次数权重、限时概率与秒数、敌人小境界偏移权重 `offsetWeights`（-1 到 +3）、奖励与惩罚比例、养伤年数、战斗本身花几年 `yearsPerBattle`（草稿，现在是 0）），作者可改。
  - `schemas.ts`：`enemySchema`（名字、称号、外貌、1–3 项能力）、`choiceSchema`（`prompt`、`clue` 前文里的关键线索、3–4 个选项 `{ text, rating: 1–4, reason }`，rating 可重复，但至少一个 ≥ 3、至少一个 ≤ 2；4 上策、3 中策、2 下策、1 败招）、`choiceSchemaFor(timed)`（限时与否同一个规则）、`bestOption(choice)`（评级最高的选项，并列取第一个）、`timeoutAnswer(choice)`（超时视为选了评级最低的选项，并列取第一个）。`resolveBattle` 的 `answers` 是 `ChoiceAnswer[]`：数字表示所选评级（视为最高评级 4），对象 `{ rating, best }` 多带这次抉择的最高评级。评级名在 `data.ts` 的 `RATING_LABELS`。名字与提示词 frontmatter 的 `output` 一致，LLM 客户端按它校验并修复重试。
  - 规则（纯函数，随机数全走 `game.rng`）：`enemyRealmFor(player, offset)`（按小境界偏移逐个上下移动，可跨进相邻大境界，到顶或到底停住，道境沿用主角步数）、`planBattle(game)`（定偏移和强弱档 `tier`、敌人境界、敌人战力 `enemyPower`、修士还是异类 `human`（具体种类不设固定表，由 AI 按敌人境界描述与地图层级自由发挥）、地形与属性灵感词、抉择次数及各次限时与否）、`rollActiveEscape(game)`（玩家选了「设法脱身」时掷主动逃跑，只推进随机数，不改运）、`resolveBattle(plan, answers, game)`（`win` / `escape` / `defeat`；answers 数量必须等于抉择数；`plan.autoWin` 或战力对比胜率 ≥ 1 直接胜利，否则按 `winChanceWithAnswers` 掷一次骰，输了再按 `autoEscapeChance(运)` 掷一次决定逃遁还是落败）、`applyBattleResult(game, plan, outcome)`（**战斗基本不耗时**：`yearsPerBattle = 0`（草稿，作者以后可能调），胜利、逃遁、落败都不因为战斗本身推进时间，为 0 时 `applyBattleResult` 不调用 `spendTime`，战利品的获得年份就是战斗时的年份；落败的养伤年数是落败的惩罚，照旧另算；胜利按当前小境界所需修为的比例给外部经验；落败扣修为不掉小境界，再养伤；逃遁只扣运 `COMBAT.escape.luckCost`、最低到 0，无奖惩；过程中坐化就不再结算）。
- **属性与战力**（作者定的规则，数值草稿都在 `modules/realm/attributes.ts` 顶部，作者可改；人物属性和境界挂钩，并在境界模块里管理，见下面「人物属性并入境界模块」）：
  - 属性只有战力和运两项（作者要求：除了运，原来的攻击、防御、身法、神识全部合并成「战力」）。战力 = 境界基础值 `basePower(位置)` + 各来源加成（属性实物、属性型功法、机缘）。境界基础值 `basePower(位置) = 100 × 4^(大境界序号 − 1) × 2^(小境界下标 / (小境界数 − 1))`（小境界数为 1 时第二项取 1，道境用 `daoSteps`）：同一大境界里从第一个小境界到最后一个翻一倍，每进一个大境界，第一个小境界是上一个大境界第一个小境界的 4 倍，大境界之间有断层。
  - **属性实物**：效果 `attrPower`（常驻提升战力，原来的 `attrAtk` / `attrDef` / `attrAgi` / `attrSpi` 合并成它），归属模块 `passive`（常驻，不需要触发，也不掷骰），加成 = 物品品级位置（大境界 + 小境界）的基础值 `gradeBasePower(grade, stage)` = `basePower({ realmId: grade, stage })` × `attrItemRatio`（0.0375 = 原来 0.15 × 平均权重 0.25；同大境界圆满段是初期的 2 倍，缺 stage 按初期，见下面的「小境界」）。同品级约 +3.75%、高 1 个大境界约 +15%、高 2 个约 +60%、高 3 个约 +240%（相对主角当前大境界第一个小境界）；低于主角大境界的失效。`playerAttributes(game)` 返回 `{ base, bonus, total, luck, entries }`（都是数，`total` 就是战力）。
  - **战力** `playerPower(game)` = `playerAttributes(game).total`（不再有四项加权，旧的 `combatPower` 已删）。**敌人战力** `enemyPower(位置, rng)` = 敌人位置的基础值 × 随机(0.9–1.1)，敌人没有宝物，开打前就掷好放进 `plan.enemyPower`。
  - **胜率**（草稿，数值在 `ATTRIBUTE_NUMBERS`）：基础胜率 `baseWinChance(r) = 0.5 × r^k`，`r` = 主角战力 / 敌人战力，`k = winCurveK = 1`（线性，战力相同正好 50%，战力是对方 2 倍正好 100%，**不封顶、可以超过 100%**）。大境界差 `d = realmGap(主角, 敌人)` = 主角大境界序号 − 敌人大境界序号（同一大境界 `d = 0`，没有任何压制；道境按大境界序号算），除数 `realmSuppression = 3`：`d = 0` → `p = base`；`d < 0`（对方高 \|d\| 个大境界）→ `p = base / 3^|d|`；`d > 0`（你高 d 个大境界）→ `base < 1` 时 `p = 1 − (1 − base) / 3^d`，`base ≥ 1` 时 `p = base`（不变）。这两步合成 `winChanceByPower(r, d)`（不截断），就是「战力对比胜率」`p`。**p ≥ 1 直接胜利**：`planBattle` 标记 `plan.autoWin = true`，抉择照常安排（用户 2026-12-04 定：每场战斗都要有抉择，`choiceCountWeights` 为 `[0, 0.7, 0.3]`，即 1 次 70%、2 次 30%，没有 0 次），`resolveBattle` 直接返回胜利、不掷骰（不消耗胜负随机数），抉择只影响叙事和复盘，不影响胜负；前端和普通战斗一样先叙述到抉择、玩家选完再按胜利写结局。**p < 1 时的最终胜率** = `p` + 正向评级加成之和（上策 +0.15、中策 +0.05，**仅在对方大境界更高即 `d < 0` 时除以 `3^|d|`**）+ 负向评级加成之和（下策 −0.10、败招 −0.25，不除）+ `combatWin` 实物 / 功法加成（+0.15 每件，不除），最后截断到 `[minWinChance, maxWinChance]` = `[0.05, 1]`（`winChanceWithAnswers(base, ratings, bonus, gap)`）。全对也不保证必胜：每次抉择都选上策只是加 +0.15 × 次数（对方高大境界时再除以 3^|d|），最后统一按最终胜率掷一次骰。敌人战力还有 ×0.9–1.1 的随机，所以恰在边界上的对比有时 p 略小于 1。典型 p：战力相同同大境界 50%；同一大境界里（五段小境界，每段战力 ×2^(1/4)）对方高 1 / 2 / 3 个小境界 42% / 35% / 30%，低 1 / 2 / 3 个 59% / 71% / 84%，**低 4 个（初期对圆满）正好 100%，开始直接胜利**（炼体九段则要低 8 个）；战力相同、对方高 1 / 2 个大境界 16.7% / 5.6%，你高 1 / 2 个大境界 83.3% / 94.4%；炼体一境带一件高 3 个大境界的属性实物（战力 340）打星辰境初期（400）：基础 42.5%，除以 3 约 14.2%；带两件（战力 580）：基础 72.5%，除以 3 约 24.2%；没有宝物（战力 100，r = 0.25）基础 12.5%，除以 3 约 4.2%，截断到 5%。你高一个大境界且战力不低于对方时必胜（`p ≥ 1`）。
  - **越阶**：敌人可能比主角高 1 到 3 个小境界，高得越多出现得越少（`offsetWeights`）。属性够高就能越阶，大多是越小境界；跨大境界作战有境界压制，战力要比对方高出一大截才有胜算（同战力对方高一个大境界只有 16.7%）。`narrate-to-choice.md` 和 `narrate-ending.md` 的 `power` 变量由 `battlePowerText(game, plan)` 填一句实力对比（敌人境界高于主角且有属性实物加成时补「（你有宝物加持）」）。
  - 界面：境界面板（标题「境界 · 属性」）里的属性区只显示「战力 N」和「运 N」两项：战力总值和加成部分，点开或悬停看来源明细（如「境界 100 · 机缘 +1 · 实物 +4 · 功法 +4」），运旁边保留说明（并标「不计战力」）；行囊里属性实物显示「常驻：战力 +N」，功法面板里属性型功法显示「常驻战力 +N」。
- **人物属性并入境界模块**（`packages/engine/src/modules/realm/attributes.ts`，由 `realm/index.ts` 统一导出；模块仍然只有一个 `realmModule`，id 保持 `realm`，名字改为「境界与属性」，不新增 `attributes` 模块）：
  - 统一属性表 `ATTRIBUTES`：每项写明 `id`、`name`、`inPower`（是否计入战力）、`desc`（说明），现在只有两项：战力（`power`，计入）和运（`{ id: 'luck', name: '运', inPower: false, desc: '遇机缘消耗，晋升、转运可增' }`，不计入）。以后新增属性只在这里加一项，再在 `playerAttributes` 里算它。数值表（基础值 100、境界系数 4、实物比例 0.0375、敌人战力范围、胜率曲线）叫 `ATTRIBUTE_NUMBERS`；运的范围和初始值是同一文件里的 `LUCK`（0–100，新游戏 40–60，旧存档补成 50）。
  - 集中在这里的还有 `basePower`、`realmFloorPower`、`itemPowerBonus`、`playerAttributes`、`playerPower`、`enemyPower`、`winChanceByPower`、`powerComparisonText`。`playerAttributes(game)` 按属性表的顺序返回 `entries`：每项属性一条，带 `total`、`bonus` 和 `sources`（战力的来源是境界基础、机缘、属性实物、功法；运是「本身」），`attributeSourceText(entry)` 把来源拼成「境界 100 · 机缘 +1 · 实物 +4 · 功法 +4」。
  - **四项属性合并成战力的迁移**（存档版本 10，`upgradeSavedGame`）：旧物品、旧功法物品（`techniqueEffect`）和已参悟功法里的 `attrAtk` / `attrDef` / `attrAgi` / `attrSpi` 都改成 `attrPower`；旧的 `attrBonus` 折算成 `powerBonus`。掉落权重：实物里四种属性效果原来各 0.085，合并成 `attrPower: 0.34`；属性型功法的效果权重合并成一项。效果说明文字改为「常驻提升战力」。
  - 旧路径兼容：`game/attributes.ts` 只剩一行转导出（`export * from '../modules/realm/attributes'`），`game/index.ts` 仍然 `export *` 它，旧的 import 路径照样能用，没有改引用。属性单测迁到 `modules/realm/attributes.test.ts`，旧位置的 `game/attributes.test.ts` 只检查转导出；另有一条检查 `ATTRIBUTES` 里每一项都能在 `playerAttributes` 的结果里找到。
- **物品与行囊**（作者定的规则，数值草稿都在 `game/items.ts` 顶部，作者可改）：
  - **数据结构**：`game/item.ts` 的 `itemSchema` 是 AI 输出（只有 `name`、`kind` 两到四字、`description`）；`Item` 再加 `id`、`category`（`consumable` 消耗品 / `artifact` 实物）、`effect`（`null` 表示没有效果，旧物品才会这样）、`grade`（品级即境界 id）、`obtainedYear`，后四项由代码在放进行囊时填入。`GameState.inventory: Item[]`，`GameState.buffs = { breakthroughBonus, healCharges }`（消耗品留下的效果，新游戏为 0）。
  - **掉落**：`planBattle` 掷出 `lootGrade` 后，再按 `ITEMS` 的权重掷 `lootCategory` 和 `lootEffect`（交际效果权重为 0，暂不掉落，是否开放待作者定）；作者定炼体境没有实物和功法：品级在 `ITEMS.consumableOnlyGrades`（炼体）里的物品掷到实物时改成消耗品（`rollLootTraits(rng, grade)`，战斗掉落和机缘拾得共用）；作者定苍穹境以上（轮回境起）没有功法、以后由其他模块替代：品级高于 `ITEMS.techniqueMaxGrade`（苍穹）的实物掷效果时功法权重为 0；`lootPromptText(plan)` 生成 `enemy.md` 的 `loot` 变量，如「有，品级：星辰境，类别：实物，效果：战斗中有几率提高胜率」，没有战利品是「无」。`enemySchemaFor(hasLoot)` 在带战利品时要求 `loot` 必填；`applyBattleResult` 只有胜利且有战利品才放进行囊。
  - **消耗品**：`useItem(game, itemId)` 用一次就从行囊移除。`exp` 走外部经验（可越过临破，数值 = 当前小境界所需修为 × 0.15 × 品级倍率）；`breakthrough` 把成功率加成记进 `buffs.breakthroughBonus`（可叠加），`breakthrough()` 把它和传入的 `pillBonus` 相加，不论成败都清零，最终仍受 `maxRate` 限制；`heal` 使 `healCharges + 1`，战斗落败时消耗一次，免掉养伤年数。品级倍率：同境界 1，每高一个大境界 +1，低于主角每低一个大境界减半（`gradePower`）。实物和没有效果的物品调用 `useItem` 报错。
  - **实物**：被动生效，不需要装备，各自独立掷骰。`artifactTriggerChance(item, realmId)`：品级低于主角大境界为 0（失效），否则 `min(0.2 + 0.1 × 高出的大境界数, 0.8)`；`rollArtifacts(game, 'combat' | 'meditation' | 'social')` 只掷当前模块里有效的实物，返回触发的实物和更新了 rng 的 `game`。失效的实物以后可分解、买卖、送人，等相关模块再做，界面只写「待实现」。
  - **小境界**（用户 2026-12-08 定；数值草稿，作者可改，在 `ITEMS.stageWeight` / `ITEMS.stageOffsetWeights` 和交易的 `stageValueFactor`）：除消耗品外的实物（触发型、属性实物、无效果的实物）和功法都带小境界 `Item.stage?: number` / `Technique.stage?: number`（下标 0 起；消耗品不写；缺的按 0，数值和加小境界之前完全一样），用来区分同一大境界内的强弱。
    - 强度位置：`stageFraction(grade, stage)` = stage /（该大境界小境界数 − 1），小境界数为 1（含道境）取 0；有效品级差 `effectiveDelta(grade, stage, playerRealmId)` = `gradeDelta` + `stageWeight`（0.5）× `stageFraction`，只看物品自己的小境界、不看主角的。0.5 与 `basePower`「同大境界翻一倍、跨大境界 ×4」一致：最高小境界相当于高半个大境界。
    - 效果：属性实物、属性型功法的加成按 `gradeBasePower(grade, stage)`（初期 → 圆满 ×2）；触发型实物、被动型功法的触发概率里「高出的大境界数」换成 `max(0, effectiveDelta)`，上限 0.8 不变；功法成功率 = 适合度 × 0.5^max(0, effectiveDelta)，升层经验 = 基础 × 2^effectiveDelta（可为负，至少 1）。实物失效（大境界低于主角）、被动型功法失效（差 ≥ 2）、属性型功法永不失效，这些判断都仍只看大境界。
    - 掉落：`rollItemStage(rng, grade, ref)`（固定消耗 1 个随机数）。基准：品级与 ref 同大境界取 ref 的小境界，更高取 0，更低取最高小境界；再按偏移权重 −1: 0.2、0: 0.5、+1: 0.2、+2: 0.08、+3: 0.02 掷，截断到 [0, 小境界数 − 1]。ref：战利品用敌人的位置 `plan.enemyRealm`（存进 `plan.lootStage`），机缘拾得、交易货物（含神秘商人）用主角当前境界；消耗品不掷。`rollLootTraits(rng, grade, ref?)` / `rollItemTraits(game, grade, ref = game.realm)` / `rollGoodsItem(rng, grade, ref?)` 在效果之后掷（交易在估值之前），不给 ref 时不掷。
    - 价格：非消耗品估值 × 2^stageFraction（`stageValueFactor`，圆满约是初期的 2 倍）。
    - 展示：`gradeLabel(grade, stage?)` 有 stage 时写小境界全名（「星辰境中期」「炼体三境」「月境」），没有时写大境界名；行囊、功法面板、交易货单（经 `describePendingItem` / `itemMetaText`）、开发面板、提示词的品级变量（`describePendingItem`、`lootPromptText`）、「获得战利品」「途中拾得」汇总都用它，消耗品只写大境界。提示词正文不变。
    - 存档：版本 13，`upgradeSavedGame` 给缺 stage 的实物和功法补 0（越界的截断），消耗品去掉 stage。开发面板添加非消耗品时可选小境界。
    - 战斗：`combatWin` 触发的件数给这一战所有胜负掷骰的胜率 +0.15（叠加）；`combatExp` 在胜利时让经验 ×(1 + 0.5 × 件数)；`combatGuard` 在落败时不扣修为。`resolveBattle` 和 `applyBattleResult` 都接收 `triggered`；`artifactsPromptText(triggered, outcome)` 生成 `narrate-ending.md` 的 `artifacts` 变量（每行「名字：作用」，没有就是「（无）」）。
    - 打坐：`meditateYears` 在这次打坐真的会涨修为时才掷骰，`meditationExp` 触发后速度 ×(1 + 0.5 × 件数)，仍然最多到临破线，出关年数按提高后的速度算。
  - **界面与存档**：右侧「行囊」面板按「消耗品」「实物」分组：消耗品显示效果和按当前境界算出的数值及「使用」按钮；实物显示挂在哪个模块、效果和当前触发概率，失效的灰显并写「已失效（低于你的境界），可拆解、卖给商人或赠给熟人」。实物和功法典籍都有「拆解」按钮（确认后得钱，见 `docs/trade.md` 第 5 节），赠给熟人见 `docs/social.md`「赠礼」。境界面板的突破成功率算上破境丹加成并单独标出，有疗伤次数时显示「疗伤 ×N」。存档版本升到 4，`upgradeSavedGame` 给旧存档补空行囊、物品品级（炼体）、`buffs`，并把旧物品中种类是「丹药」的改成消耗品（加修为），其余改成实物、没有效果。
- **时间推进公共逻辑**在 `game/index.ts`：`clampYears(game, years)`（按寿元和道境步时限截断）、`elapse(game, years, events)`（前进并检查坐化 / 道境身死回档）、`spendTime(game, years, events)`（两者合一）。打坐和战斗养伤都走它们。
- **提示词**：`modules/combat/prompts/` 下 `enemy.md`、`narrate-to-choice.md`、`choice.md`、`narrate-ending.md`，由作者编写。
- **前端流程** `apps/web/src/combat/flow.ts` 的 `startBattle()`：开打前按各提示词档位 `checkReady`，不通过只加一条系统提示 → `planBattle`（随机数状态立即写回）→ `enemy.md` 生成敌人 → 每次抉择：`narrate-to-choice.md` 流式叙事（追加一条 `narration` 条目，边生成边更新）→ `choice.md` 生成抉择 → 等玩家选（界面上用 `Math.random` 打乱选项顺序并换算回原下标，不动游戏随机数；限时的到点自动按超时处理，视为选了评级最低的选项、不算逃跑；AI 选项下面固定有「设法脱身（逃跑）」按钮，选了就用 `rollActiveEscape` 掷成败：成功直接跳出抉择循环、结果记为成功逃遁，失败按评级最低的选项推入 `answers` 继续，叙事里写「脱身未成」）→ `resolveBattle(plan, answers, game)`（`answers` 每次推入 `{ rating, best }`；主动逃跑成功时不调用，直接取「成功逃遁」）→ `narrate-ending.md` 流式结局（`choices` 变量每次抉择一行：「局面：…；线索：…；你选择了：…（评级：上策；理由：…）」，超时写「超时未选，视为选了：…（败招）」，主动逃跑写「局面：…；你选择了：设法脱身（成功）」或「（未成，视为败招）」）→ 结局之后每次抉择追加一条系统提示复盘（「抉择复盘：你选了「…」——中策（线索：…）；最佳：…（上策）」，超时写「超时未选，视为选了「…」——败招（线索：…）；最佳：…」，主动逃跑写「你选择设法脱身——成功 / 未成」）→ `applyBattleResult` 结算并追加事件。每次调用的 label 是 `combat:enemy` / `combat:narrate` / `combat:choice` / `combat:ending`。任何一步出错（含玩家点「放弃历练」）只追加「推演失败：…，本次历练作废」，不结算、不花时间。
- **界面状态**在 `apps/web/src/game/store.ts` 的 `combat`（阶段、取消用的 `AbortController`、当前抉择及倒计时截止时间），不持久化；战斗期间打坐、突破、调试经验都不响应。`combat/CombatPanel.tsx` 在战斗期间替换行动区：推演中显示状态和「放弃历练」，抉择时显示局面、选项（下面固定一个「设法脱身（逃跑）」）和倒计时条，选完不提示对错，对错由结局叙事交代。战斗只由游历遇到的事件触发（见第 12 节），不再有主动「外出历练」的入口；手机上战斗开始会自动切回「推演」标签。

## 12. 地图与游历
作者定的规则：地图随境界由小向大扩展，一次显示三级，嵌套成一棵树；最高一级里的**每个**格子都细分到最低一级，最低一级的格子就是地点，任何一个都能前往，路上按距离花时间；游历途中随机发生事件（战斗、交易、机缘、交际已接入，任务、宗门、历险待作者定义），大部分事件可以选择参不参加并显示风险与收益推测，少部分避无可避。

- **层级**：区域分 0–16 级；第 0 级是「地点」，第 k 级区域由若干个第 k−1 级区域组成。可见层级按**地图档位** t 算，不再直接用大境界序号：`mapTierOf(大境界序号)` = 序号 ≤ 该值且不是过渡境界（境界数据里 `flags.transitional`，目前是天人境、假神境，不写死序号）的境界个数；`requiredLevels` = [t, t+1, t+2]（`MAX_MAP_LEVEL` 封顶，实际 t 最大 14，刚好三级）。**过渡境界不扩地图**，视野与前一个境界相同；14 个非过渡境界正好用满 0–16 级。树从 R_(t+2) 开始：它的每个格子是一个 R_(t+1)，每个 R_(t+1) 的格子又是一个 R_t，R_t 的格子（第 t−1 级）是可以前往的地点。炼体时（t=1）：州府里的每个郡县都分成若干乡野，每个乡野都分成若干地点（约 7 + 49 + 343 个格子，每个区域 6–8 个）。
  - 层级表（级 名称，括号内为以该级为最低可见级的境界）：0 地点、1 乡野（炼体）、2 郡县（星辰）、3 州府（日月、天人）、4 王朝（融天）、5 大域（化天）、6 洲（通天）、7 一界（踏天，一界 = 一颗星球）、8 天外（苍穹）、9 星域（轮回、假神）、10 星河（神）、11 寰宇（道）、12 上界（道无涯）、13 神域（道主）、14 古界（创世）、15 诸天、16 混沌海。6 级及以上的起名风格都要求「名字简洁，不堆砌辞藻」。
  - 地形灵感词分七组，相邻组级别有重叠：1、2–4、4–7、5–7、8–10、11–13、13–16。
  - 旧存档（按「级别 = 大境界序号」建的树）读档时由 `syncMapLevels` 整体下移（融天下移 1 级、神境下移 2 级等）：去掉多出的最高级（只留主角所在的下级区域），最低级补出占位的下级区域，主角站到新细分里的一个格子上，名字保留。
  - 尺度表、起名风格、地形灵感词、风貌灵感、格子数范围、AI 批次并发上限（`MAP_GEN.concurrency`，4）和游历事件数值都在 `modules/map/data.ts`（草稿，作者可改）。`travelYearsPerHop` 仍按大境界序号查表。
- **存档里的树**（`GameState.map = { root, locationCellId }`，类型在 `modules/map/schemas.ts`）：只存名字。`MapRegion = { level, key, named, cells, name?, terrain?, description? }`，`MapCell = { name, terrain, description, child? }`；只有最高一级区域自己带名字、地形、描述，下级区域的这三项就是它在上级里对应的格子，不重复存。`named: false` 表示这个区域的格子还是占位名（「无名之地·一」），等 AI 命名。**几何不存**：读档时 `hydrateMap(map, seed)`（`modules/map/tree.ts`，按树对象缓存）按「游戏种子 + 区域 `key` + 格子数 + 父格子的形状」自上而下重新算出每个区域的几何、格子 id 和全局坐标。区域 `key` 在树里换位置（向外扩展）时不变，所以 id 不变（几何会随新的父格子重新细分，见下）。格子 id = `r{级别}-{哈希}.{下标}`，位置 `locationCellId` 记最低一级格子的 id。全部命名后序列化约几十 KB（测试保证小于 200 KB，几何和 polygon 一概不存）；旧版平铺结构、位置不是最低一级格子、结构不对的存档在 `upgradeSavedGame` 里被丢掉，进入游戏后重新「天地初开」（存档版本 7）。
- **详细描述（懒加载）与可见规则**（`modules/map/detail.ts`）：`MapCell.description` 是短的「特点」（最低两级里十字以内，批量生成；更高的格子里是 world / region-parent 一并写的一句话描述），`MapCell.detail` 是长的详细描述，懒加载，还没有就不存在。`MapState.visited` 记去过的：走到一个地点时（`travelTo`、开局、突破或回档后重新站位），把这个地点的 id 和它所在的各级区域的 id 都记进去（只留还存在的）。
  - 地点（最低一级的格子）：主角走到哪个地点，才为那一个地点生成详细描述（`locations-detail.md`，count 1）；开局只为起点生成。
  - 乡野（最低一级区域的格子）：主角第一次进入某个更上一级区域（郡县）时，为它下面所有乡野一次生成描述（`regions-detail.md`）；开局为起点所在郡县生成一次，去到别的郡县才生成那里的。
  - `detailTasks(game)` 列出还缺的（去过的地点没有 `detail`、去过的郡县下面有格子没有 `detail`，且区域已命名），`planDetailTask` / `applyDetails` / `detailsSchemaFor` 与命名任务同构；每个只生成一次。
  - 可见规则（只影响界面，数据照存）`cellKnowledge(game, cell)`：最低一级的地点自己去过才显示详细描述，没去过的（包括同一个乡野里的）只显示名字、地形，写「尚未踏足，不知详情」；乡野和更高一级的区域，主角身处其中或到过才显示描述，别的郡县、以及它们下面的乡野都看不到。没去过的格子连「特点」也不显示。
  - 前端 `runDetailTasks()`（`map/flow.ts`）：不阻塞游戏，叙事里加「你向当地人打听此地风物……」，信息卡上显示「正在打听……」，写回后自动出现；失败自动重试：失败记录（次数、时间、原因）存在 `mapDetail.failed`（不存档，刷新页面后从头再试），每次检查（页面加载含从设置页回来、抵达新地点、地图树变化、联网、定时到点）时由纯函数 `scheduleDetailRetries` 调度——距上次失败超过 15 秒才重试，失败满 3 次才停下（数值在 `MAP_DETAIL_RETRY`），之后只能手动重试（信息卡和「当前所在」里的按钮，把次数清零）；叙事由 `detailNotices` 去重：「你向当地人打听此地风物……」每个任务只在第一次开始时加一条（一批一条），自动重试不再重复，失败满 3 次加一条「打听未果（原因），可在地图面板重试」，成功不加；没配置 LLM 不算失败，只提示一次；地图还在生成（遮罩）时先不做。
- **几何** `geometry.ts`：整张图只有**一个全局坐标系**，最高一级区域就是 `[0, 1000]²`，每个格子的多边形直接是全局坐标，没有局部坐标系、缩放变换和裁剪。自上而下在父格子里直接细分：对每个要细分的格子（凸多边形 P）——① 在 P 的外接矩形里拒绝采样，只留落在 P 内部（离边有一点距离）的种子点，最小间距按 P 的面积算；② 用 `d3-delaunay` 生成 Voronoi，边界取 P 的外接矩形；③ 每个 Voronoi 格子用 Sutherland–Hodgman 裁剪到 P 里；④ Lloyd 松弛 2 次（用裁剪后格子的质心当新种子，再来一遍）。Voronoi 格子拼满外接矩形、P 在外接矩形里，所以裁剪后的子格子正好拼满 P：不留缝，也不重叠。每个格子保存多边形和质心（凸多边形，一定在里面）；相邻关系按「共用一段正长度的边」算，对称。种子由「游戏种子 + 区域 key」决定（`hashSeed` + `nextRandom`），不动 `game.rng`，所以同一个存档每次算出来都一样，生成地图也不影响战斗等随机序列。几何不取整，保证铺满。
- **形状会随父格子变，节点不变**：整棵树每次读档都从最高一级往下重算。突破后新加最高一级时，原来最高一级的区域成为新区域里的一个格子，形状从正方形变成那个格子的多边形，它下面整棵子树都在新多边形里重新细分；但区域 id（由种子和区域 key 决定）、格子 id（区域 id + 格子下标）、名字、描述、子格子个数和顺序都存在存档里、不依赖几何，所以全都不变，存档版本不用升。路程距离直接用两个地点质心的全局距离，`GeoMap.spacing` 是最低一级相邻格子质心距离的平均。
- **整理与批次**（`tree.ts`）：
  - `createMapSkeleton(game)` 建好整棵树的几何和占位名，随机选一个最低一级格子作为起点。
  - `syncMapLevels(game)` 同步整理（不需要 AI）：突破后去掉比 o 更低的各级（最低一级的格子整体成为上一级的格子，主角站到它所在的格子上），原来的最高一级整体成为新的更大区域里的一个格子（带着整棵子树），其余格子补成占位的子树；道境身死回档后只留主角所在的那个下级区域做新的最高一级，最低一级的每个格子补出占位的下级区域，主角站到新细分里的一个格子上；没有地图或地图损坏时重建。
  - `mapTasks(game)` 返回 `{ game, tasks }`（先整理，再列批次）：最高一级区域还是占位名时第一个是 `name`（`world`：开局，world.md；`parent`：向外扩展后，region-parent.md，原区域所在的格子保持不变），之后每个「下级区域还没命名」的格子一个：下面还有两级用 `subtree`（region-subtree.md，一次细分两级），只差一级用 `children`（region-children.md，如回档后补一级）。`name` 要先做完（其余批次要用它定下的格子名），其余批次彼此独立，并发跑。
  - `planMapTask(game, task)` 给出提示词文件、变量和输出形状（`mapSchemaFor(shape)` 按实际个数校验数组长度，包括 subtree 每个下属区域里的更小区域个数）；`applyTask(game, task, result?)` 把 AI 结果写进树，不给结果（失败）时什么都不变、保持 `named: false`，该批次下次 `mapTasks` 还会列出来，可以单独重试。
- **移动与时间**：`travelTo(game, cellId)` 可以去任何一个最低一级的地点。路程年数 = `max(1, round(距离 / 平均格间距 × 每格年数))`：距离是两个地点中心的全局坐标直线距离；平均格间距是最低一级所有区域里相邻格子中心距离的平均（`GeoMap.spacing`）；每格年数 `TRAVEL_EVENTS.yearsPerHop` 按大境界序号查表（1–5 序号每格 1 年，6–11 每格 2 年，12–16 每格 3 年）。路程走公共时间推进（路上照样检查寿元耗尽坐化、道境步时超限回档），同时按打坐 `meditationRatio`（0.5）的效率给保底经验，最多涨到临破线，不触发打坐实物，轮回境及以上打坐速度为 0 就没有保底，挂载的功法按路程年数逐年修炼；`travelEstimate(game, cellId)` 给出预计距离、年数和保底经验（信息卡「前往」旁显示）。先结算路程再掷途中事件，坐化后不再掷事件。
- **位置**：`currentLocation`、`locationChain`、`locationLabel` / `cellPathText`（从最高一级到所在地点的完整路径，如「云州 · 临安县 · 清河乡 · 柳家湾」）。
- **游历 `wander(game, regionId)`**（`modules/map/wander.ts`，返回 `{ game, events, event? }`）：在一片最低一级的区域（炼体时是乡野，星辰时是郡县，以此类推）里一直走，直到遇上第一件事为止，处理完这件事，这次游历就结束。数值在 `WANDER`（草稿，用户 2026-12-08 定）：`lifespanRatio` 0.02（上限 = 当前境界寿元 × 2%，`wanderMaxYears(realmId)` = max(1, round(寿元 × 比例))，寿元不限的境界（神境及以上）沿用假神境寿元；按当前境界的寿元算，不是剩余寿命）、`noEventChance` 0.04（走满上限都没遇事的概率，用户 2026-12-08 先定 1% 后提到 4%；`wanderEventChancePerYear(maxYears)` = 1 − 0.04^(1/上限)，即每年遇事概率随上限调整；都没遇事就以「游历多年，未遇奇事」结束）；每步仍是 1 年，时间只精确到年；`wanderMeanYears(realmId)` = (1 − (1−p)^N) / p 是平均耗时（给界面显示）。各境界上限（平均耗时）：炼体 3（约 1.46 年）、星辰 6、日月 20、天人 40、融天 100、化天 300、通天 1000、踏天 3000、苍穹 1 万、轮回 4 万、假神及以上 10 万（约 2.98 万年），每年遇事概率炼体约 65.8%、星辰约 41.5%、融天约 3.2%，高境界平均耗时约为上限的 0.3 倍；赶路等同于游历（每次移动遇事 96%），赶路每格年数不受影响；事件类型和可避免的方式沿用事件表（`rollEventOfKind` 与赶路掷事件共用，事件带 `context: 'travel' | 'wander'`，界面文字不同）。流程：① 校验 `regionId` 是最低一级区域；不在这片区域里先赶路（走到这片区域里离当前位置最近的地点，路程年数、保底经验、功法修炼同「前往」，写「你动身前往 XX，路途约 N 年」）；② 写「你在 XX 一带游历……」，然后游历（为了高境界上限最高十万年也快，不逐年循环：用 1 个随机数按几何分布 k = ⌈ln U / ln(1−p)⌉ 一次抽出「距下一次遇事还有几年」，把这 k 年（不超过剩余上限）的时间推进、保底经验、功法修炼一次做完再掷事件，事件内容不可用时从下一年起重新抽；打坐保底经验是线性累加再封顶临破线，功法修炼本来就按总年数掷成功次数，所以与逐年等价，只是同一次游历里的功法修炼事件按段合并）：走公共时间推进（寿元、道境步时检查），按打坐一半的效率加保底经验（受临破限制，不触发打坐实物），修炼挂载的功法，**一次游历只触发一件事**（用户 2026-12-04 定）：每年按 `wanderEventChancePerYear` 的概率遇事（一次游历只掷一件正式事件），遇到就停；**不再单独掷机缘**——机缘是奇遇的一种内容（见下一条），正式事件掷到奇遇、再从奇遇内容表抽到机缘时才会发生；奇遇里没有可用内容（运为 0）时这一年按无事处理，继续游历；③ 结束时位置设成这片区域里随机的一个地点并记为去过（详细描述照常懒加载），遇事时返回事件（地形取这个地点）；遇事前汇总一条「游历 N 年，修为 +X」（已临破写「游历见闻虽多，修为已至临破」，轮回境及以上没有保底只写年数），功法的修炼事件照旧；④ 坐化或道境身死回档时立即停止，不再掷事件，位置不变。随机数全部走 `game.rng`，同样的状态结果相同。`wanderEstimate(game, regionId)` 给出「就在此地」或预计要赶几年路。「前往」保留，赶路途中掷事件的规则不变。
- **奇遇·机缘与「运」**（`modules/events/incident.ts`，数值在 `events/data.ts` 的 `INCIDENTS`，运的范围和初始值在 `realm/attributes.ts` 的 `LUCK`，草稿，作者可改）：**奇遇按两层表抽内容**（用户 2026-12-08 定，见下面「两层概率表」）：掷到奇遇（`encounter`，0.25）后，在 `EVENT_TABLE.encounter.contents` 里按权重抽：机缘（`fortune`，0.2083，每次游历约 5%，不出事件卡、直接结算，运为 0 时不可用）或历险（`adventure`，0.7917，下分寻宝 / 探险 / 天灾，占位）。机缘的引擎侧入口在 `events/encounter.ts` 的 `ENCOUNTER_HANDLERS.fortune`，历险没有专门入口，生成只带路径和预兆的事件。奇遇事件 `EncounterEvent = { type: 'encounter', path, avoidable, context, omen, incident? }`（原来的 `content` 字段和 `ENCOUNTER_CONTENTS` 表已并进两层表）。**机缘**是不需要主角选择的事，由 AI 自由发挥写成一段经历（提示词 `events/prompts/incident.md`，变量 `playerRealm`、`place`、`terrain`、`placeDescription`（没有可见描述就是空字符串）、`outcome`、`outcomeKind`，输出是流式纯文本），大部分是好事，少部分是小挫折。人物新增属性「运」（`GameState.luck`，0–100，新游戏用种子单独派生的随机数在 40–60 里掷出，不动 `rng`；旧存档补成 50，存档版本升到 8）和它挂钩，**每触发一次降低运，按收获不同扣不同的运**（最低到 0，数值在 `INCIDENT_RESULTS` 的 `luckCost`）。**运的来源**（作者定：任务、奇遇、修为都可以增加）：修为精进（小境界 +3、突破大境界 +10，草稿，`game/luck.ts` 的 `advanceLuck`）、机缘「转运」+10；任务模块做好后接 `gainLuck`。运单独作为 `playerAttributes(game).luck` 返回，**不计入战力**。
  - 频率：**运不再决定频率**（`baseChancePerYear` / `maxChancePerYear` / `incidentChance()` 已删除），机缘占奇遇的 0.10（两层表），运为 0 时机缘不可用（`incidentAvailable` / `hasLuck`），奇遇就全是历险。抽到后按 `INCIDENT_RESULTS` 的 `weight` **一次抽出结果**（用户 2026-12-08 定：`goodRatio` 已去掉，`weight` 就是这种结果在机缘里的绝对占比，合计为 1：悟道 3%、小挫折 5%（各 2.5%），其余 92% 在其他好事之间分，代码里写成 `OTHER_GOOD_SHARE（0.92）× 比例`，消耗一个随机数）；每种结果有 `weight`、`luckCost`、给 AI 的 `outcome` 和汇总文字 `summary`，作者可以直接改这张表：

    | 结果 | 好坏 | 机缘内占比 | 效果 | 扣运 |
    | --- | --- | --- | --- | --- |
    | 转运（luck） | 好事 | 0.92 × 0.08 = 7.36% | 运 +10（`INCIDENTS.luckGain`，草稿），最高 100；运已满时改成修为 | 0 |
    | 经验（exp） | 好事 | 0.92 × 0.25 = 23.00% | 修为 +当前小境界所需修为 × 0.1，算外部经验（可越过临破） | 3 |
    | 功法感悟（technique） | 好事 | 0.92 × 0.12 = 11.04% | 随机一部挂载中、未圆满的功法经验 +2；没有挂载的改成经验 | 3 |
    | 疗伤（heal） | 好事 | 0.92 × 0.08 = 7.36% | 疗伤 +1 | 2 |
    | 心境通透（breakthrough） | 好事 | 0.92 × 0.12 = 11.04% | 下次突破成功率 +3% | 4 |
    | 实物拾得（item） | 好事 | 0.92 × 0.20 = 18.4% | 得到一件物品，进行囊 | 同品级 6，高一个大境界 10 |
    | 属性淬炼（attr） | 好事 | 0.92 × 0.15 = 13.8% | 战力永久 +当前大境界第一个小境界基础值 × 0.01（至少 1） | 8 |
    | 悟道（enlightenment） | 好事 | 3% | 修为 +当前小境界所需修为 × 0.5（外部经验，可越过临破）；下次突破成功率 +10%（`INCIDENTS.enlightenmentExpRatio` / `enlightenmentBreakthroughBonus`）；汇总「悟道：修为 +N，下次突破成功率 +10%（运 −15）」 | 15 |
    | 气机紊乱（expLoss） | 小挫折 | 2.5% | 修为 −当前小境界所需修为 × 0.05，最低到 0，不掉小境界 | 1 |
    | 误入歧路（delay） | 小挫折 | 2.5% | 耽搁 1 年（走公共时间推进，会检查寿元和道境步时，可能坐化） | 1 |
  - 结果由代码立即应用，扣了运时汇总事件末尾带上扣的运，如「途中偶得机缘，修为 +10（运 −3）」「途中拾得：青竹丹（炼体境·丹药）（运 −6）」（运不够扣时写实际扣的）。**实物**：品级同大境界 95%、高一个大境界 5%（`itemHigherGradeChance`，超出创世取创世，扣运按这两档）；类别、效果、功法特质（类型、具体效果、适合度）和战利品走同一套生成逻辑（`game/loot.ts` 的 `rollLootTraits` / `rollItemTraits`，战斗掉落 `planBattle` 也用它，随机数消耗顺序不变）。引擎只定好骨架放进 `incident.pendingItem`（品级、类别、效果、功法特质），**名字和描述留空、也不立即进行囊**；前端先调 `incident-item.md`（结构化输出 `itemSchema`，变量 `place`、`terrain`、`playerRealm`、`grade`、`category`、`effect`，由 `incidentItemVars` 生成）给物品起名（失败用 `fallbackItemData` 的占位名，如「无名丹药」，物品照样进行囊），再调 `finishItemIncident(game, incident, data)`（内部 `grantItem` 把物品补上 id、品级、类别、效果、获得年份放进行囊）补全 `outcome`（「拾得一件「名字」（种类）」）和汇总事件，最后才用 `incident.md` 写经历；一次游历至多一件机缘。**属性淬炼**：战力永久提升，加成存在 `GameState.powerBonus`（新游戏 0；旧存档补 0，旧的四项 `attrBonus` 按原权重 0.35 / 0.25 / 0.2 / 0.2 折算成 `powerBonus`，四舍五入；存档版本升到 10），`playerAttributes` 把它算进战力，来源明细里显示为「机缘」（如「境界 100 · 机缘 +1 · 实物 +15」）；`outcome` 是「筋骨淬炼，战力小有精进」，汇总写「机缘淬炼，战力 +N（永久）（运 −8）」。
  - `rollIncident(game)` 返回 `{ game, incident | null }`（纯函数，随机数全走 `game.rng`），`Incident = { result, kind, outcome, outcomeKind, place, placeCellId, playerRealm, events（汇总事件 + 连带事件）, spentYears, luckCost, pendingItem? }`。**发生地**：游历时 `rollIncident(game, { cells, used })` 用 `game.rng` 在这片乡野的地点里随机挑一个作为这件机缘的发生地（`used` 里的尽量不重复，地点不够再允许重复），地点 id 记在 `placeCellId`，`place` 的名字、地形、描述取自它（描述按可见规则：去过的地点才有，否则是空字符串）；发生地只用于叙事，不改变主角的当前位置，也不计入 `visited`，主角最后的停留位置照旧。`wander` 每年只掷正式事件（遇事即停，一次游历只触发一件事），掷到奇遇抽到机缘时，机缘已经应用并放在返回的 `event.incident`（`WanderResult.incidents` 已删除），耽搁的年数算进游历年数，不写「未遇奇事」；耽搁导致坐化时事件照常返回，记录里带着「寿元耗尽」。**赶路**（`rollTravelEvent`）掷到奇遇时同样走内容表，所以赶路也会出机缘（发生地就是当前所在的地点）。开发模式的 `alwaysEvent` 不再有特殊处理，`forceEvent = encounter` 时就会出机缘（运为 0 除外，那样当这次无事）。
  - 前端：游历（`wanderIn`）和赶路（`travel`）遇上事件都走 `startEvent`：可避免的出事件卡，不可避免的直接执行，奇遇里不出卡的内容（机缘）不写预兆、直接交给 `apps/web/src/events/encounter.ts` 的 `run`——它按 `event.path` 分发，机缘（`['fortune']`）走 `runIncident`：实物先起名放进行囊，再用 `incident.md` 流式写一段 narration（`events/incident.ts`），最后追加汇总事件（提示词变量 `previous` 现在总是「（无）」）；历险（寻宝 / 探险 / 天灾）走占位「（历险·寻宝尚未接入，此事暂且略过）」；LLM 没配置或失败就跳过叙事，只保留汇总，不报错；这期间不能再游历或前往。境界面板属性区显示「运」（说明「遇机缘（奇遇的一种）会消耗」，标「不计战力」），战力旁注「运不计入战力」，游历按钮下写「奇遇里含机缘（少见，直接结算，会扣运；运为 0 时没有机缘）和历险（寻宝、探险、天灾，待补充）」。
- **两层概率表**（`modules/events/data.ts` 的 `EVENT_TABLE`，用户 2026-12-08 定，草稿，作者可改）：游历和前往遇事时先掷「模块」（第一层，概率合计为 1），再在模块的 `contents` 里按权重逐层抽内容（第二层起，同一层权重不必合计为 1）。每项内容 `EventContentDef = { id, name, weight, card?, avoidable?, omen?, available?, secret?, placeholder?, contents? }`：`card`（出不出事件卡，默认 true）、`avoidable`（`'always' | 'never' | 'roll'`，默认 always）、`omen` 没写就继承上一层 / 模块的；`available(game)` 为假或权重为 0 的不参与抽取，某一层只有一项可用时不消耗随机数，一层全都不可用时这次按无事处理；`secret` 的名称不进事件卡标题（交易的来人，免得劫匪露馅）。**作者加内容 = 在这里加一行 + 在 handlers 里加处理入口（需要引擎侧数据时）+ 前端加界面**，没接入界面的内容一律显示占位。

    | 模块（第一层） | 内容（第二层，权重） | 子内容（第三层，权重） | 出卡 / 避开 | 现状 |
    | --- | --- | --- | --- | --- |
    | 奇遇 `encounter` 0.25 | 机缘 `fortune` 0.2083（运为 0 时不可用；每次游历约 5%） | 机缘内部结果表见上一条（悟道 3%、小挫折 5%） | 不出卡，直接结算 | 已实现 |
    |  | 历险 `adventure` 0.7917 | 寻宝 `treasure` 0.475 | 出卡，可避开 | 占位 |
    |  |  | 探险 `explore` 0.475 | 出卡，可避开 | 占位 |
    |  |  | 天灾 `calamity` 0.05 | 不可避开（叙事先写预兆再执行） | 占位 |
    | 任务 `quest` 0.35 | 任务 `quest` 1（待定义） | — | 出卡，可避开 | 占位 |
    | 交易 `trade` 0.15 | 普通行商 `merchant` 0.7916 / 劫匪假扮 `bandit` 0.1042 / 神秘商人 `mystic` 0.1042（后两者每次游历各约 1.5%） | — | 出卡，可避开 | 已实现（取代原 `TRADE.who`） |
    | 交际 `social` 0.10 | 熟人重逢（按人脉单独掷）或生人：策略选择 / 擦肩而过 / 点头之交 / 正与人交战 | — | 出卡，可避开（只有绕开仇人挑衅扣运）；仇人偷袭不出卡、直接开打 | 已实现（`docs/social.md`） |
    | 宗门 `sect` 0.10 | 宗门 `sect` 1（待定义） | — | 出卡，可避开 | 占位 |
    | 战斗 `combat` 0.05 | 遭遇战 `skirmish` 1 | — | 出卡，按 `unavoidableChance`（0.25）掷能否避开 | 已实现 |

  一次游历（运 > 0；上限 = 当前境界寿元 × 2%，每年遇事概率使走满上限都没遇事的概率恰为 4%，遇事即止，遇事概率 96%）各结果的换算概率：任务 33.60%、普通行商 11.40%、交际 9.60%、宗门 9.60%、历险·寻宝 9.03%、历险·探险 9.03%、机缘 5.00%（其中悟道约 0.15%）、战斗 4.80%、劫匪假扮 1.50%、神秘商人 1.50%、历险·天灾 0.95%、未遇奇事 4.00%（用户 2026-12-08 定：机缘约 5%、劫匪假扮与神秘商人各约 1.5%，奇遇与交易的模块概率不变，差额由历险、普通行商吸收）。各境界上限与平均耗时见第 12 节「游历」条目。运为 0 时机缘的份额并入历险（奇遇全是历险）。赶路（前往某地）等同于游历（用户 2026-12-08 定，原来每次移动 60%）：每次移动遇事概率同样是 96%（`travelEventChance()` = 1 − `WANDER.noEventChance`），各结果的换算概率与上面相同。
  - 事件结构：`TravelEvent` 带 `type`（模块）和 `path`（第二层起的内容 id，如奇遇·历险·寻宝是 `type: 'encounter', path: ['adventure', 'treasure']`）。事件卡标题用 `eventTitle(ev)`：「【奇遇·历险·寻宝】」，某一层只有一项内容时不写这一层（「【任务】」），`secret` 的不写（「【交易】」）。占位文字 `placeholderResultText(type, path)`：多层的写「（历险·寻宝尚未接入，此事暂且略过）」，只有一项内容的模块写「（任务模块尚未接入，此事暂且略过）」。
  - 抽取：`rollEventType`（第一层）→ `buildTravelEvent` 里 `rollContentPath`（逐层抽）→ 按内容的 `card` / `avoidable` 定能否避开（`rollAvoidable(mode, rng)`）→ `ENGINE_EVENT_HANDLERS[模块]`；随机数全走 `game.rng`。
  - 交易：来人就是交易的内容，`createEncounter(game, { who })` 不再掷来人（`rollTradeWho` 和 `TRADE.who` 已删），前端 `events/trade.ts` 用 `tradeWhoOfContent(event.path[0])` 换算后交给 `runTradeEncounter(who)`。
  - 开发模式：`EventOverrides.forceContent`（按模块的强制路径，如 `{ encounter: ['adventure', 'calamity'] }`，可以只写前几层）；开发面板「强制事件类型」下面有「强制内容」下拉框，按所选模块列出全部内容（多层列完整路径「历险·天灾」，容器标「子项随机」），存在 `DevSettings.forceContent`（`'encounter/adventure/calamity'` 形式，不认识的值按 null）；旧的「交易：来人」（`tradeWho`）保留，掷事件时映射成 `forceContent.trade`（「强制内容」选了交易的内容时以它为准）。
- **事件类型表与入口**（`modules/events/`）：游历遇事（赶路途中和游历共用）先按事件表 `EVENT_TABLE`（`events/data.ts`，草稿，作者可改）用 `rollEventType` 掷出类型，概率合计为 1。**用户 2026-12-04 定：先由原来的 10 种合并成 5 种，再新增「任务」、战斗降到 5%，共 6 类**（**用户 2026-12-08 改为：奇遇 0.25、任务 0.35、交易 0.15、交际 0.10、宗门 0.10、战斗 0.05**；下面是 12-04 当时的数值和来历）：奇遇 0.399（原寻宝 0.126 + 探险 0.105 + 奇遇 0.063 + 悟道 0.053 + 天灾 0.052）、任务 0.308（原委托 0.095 + 战斗降下来的 0.213，`quest`）、交易 0.105、交际 0.075、宗门 0.063（委托已归入任务）、战斗 0.05（原 0.263）。游历里的非交互小事件叫「小机缘」，不要和这里的正式事件混用「机缘」一词。每种类型有名称、概率、预兆文字（`avoidable` 已移到内容上，见上面「两层概率表」）（事件卡上显示「【交际】前方有人在溪边烹茶，似在等人。」）和占位结果文字（统一为「（{名称}模块尚未接入，此事暂且略过）」）。战斗是 `'roll'`（按 `TRAVEL_EVENTS.unavoidableChance`（0.25，用户 2026-12-04 定）掷骰，事件卡显示风险和收益推测）；其余都是 `'always'`（一定可避免，出现事件卡，选「前去一探」才处理）；合并后的奇遇先一律可避开（包括原来不可避开的天灾那类），作者定义奇遇时，原天灾那类坏事可以改成不可避开（`'never'` / `'roll'` 都支持）。**现在战斗、交易、交际和奇遇（机缘）有实际内容（交际的规则与接口见 `docs/social.md`），任务、宗门是占位模块，触发后暂无内容**：选了「前去一探」（或不可避免）只往叙事里追加一句占位结果，不花时间、不给奖励；作者定义某个模块后再接入。入口各有一份，都可以替换：
  - 引擎侧：`events/index.ts` 的 `ENGINE_EVENT_HANDLERS: Record<EventType, EngineEventHandler | null>`，战斗是 `combatHandler`（定好 `planBattle` 的安排和推测），奇遇是 `encounterHandler`（再抽奇遇内容，见上一条；返回 `event: null` 表示按无事处理，所以 `EngineEventHandler` / `buildTravelEvent` / `rollEventOfKind` 的 `event` 现在可以为 null），其余都是 `null`（注释写「模块待作者定义：在这里接入 XX 模块」），`null` 时 `buildTravelEvent` 给只带路径和预兆的事件 `basicEvent` = `{ type, path, avoidable, context, omen }`。
  - 前端：`apps/web/src/events/`，每种事件一个文件（`combat.ts`、`encounter.ts`、`quest.ts`、`sect.ts`、`trade.ts`、`social.ts`，共 6 个），导出 `run(ctx)` 作为模块入口，文件顶部写「模块入口：作者定义该模块后在这里实现」；战斗的 `run` 转调现有的战斗流程（`startBattle({ plan })`），其余现在只追加占位结果文字；`events/index.ts` 汇总成 `EVENT_RUNNERS: Record<EventType, EventRunner>`，`map/flow.ts` 的 `runEvent` 统一按类型分发（赶路和游历都走它）。`Record<EventType, …>` 保证新增类型漏写入口会编译报错，单测还检查两边的入口表都覆盖了全部类型。
  - 事件卡：可避免的事件显示「【奇遇·历险·寻宝】预兆文字」这类路径标题和「前去一探」「绕道而行」；战斗照旧显示风险与收益推测；不可避免的（战斗伏击、历险·天灾）直接执行，天灾先写一句「【奇遇·历险·天灾】预兆」。
- **游历事件** `map/events.ts`：`rollTravelEvent(game)` 先按 `travelEventChance()`（= 1 − `WANDER.noEventChance` = 0.96，等同于游历）判断有没有事件（每次出行掷一次），再由 `rollEventOfKind` 交给事件表：`rollEventType` 掷类型、`buildTravelEvent` 按类型的 `avoidable` 方式定能否避开（只有 `'roll'` 才多消耗一个随机数）并交给引擎侧入口。战斗事件用 `planBattle(game, { terrain })` 定好安排，地形取事件发生的地点（地名加地形）。风险按「战力对比胜率」p（含大境界除法，不含抉择和宝物加成）分档（无 p ≥ 1 / 低 ≥ 0.6 / 中 ≥ 0.35 / 高 ≥ 0.15 / 极高，偏移不再影响风险档），收益按偏移和有无战利品分档（寻常 / 可观 / 丰厚，有战利品加「隐有宝光」），各自有 `estimateErrorChance`（25%）的概率偏一档，所以只是推测（在 `map/estimate.ts`）。`planBattle` 的 `terrain` 选项不传时照旧随机，两种情况消耗的随机数一样多。
- **前端**：
  - `apps/web/src/map/flow.ts`：`runMapTasks()` 先单独跑最高一级的 `name`（1 次 `world`），再把其余批次交给并发池（上限 `MAP_GEN.concurrency`）一起跑，每批做完立刻写回；label 是 `map:name` / `map:subtree` / `map:children`；遮罩显示「天地初开……（3/9）」。没配置 LLM 时一个都不调；某批失败时那一块保持占位名、其他批次照常，最高一级失败则停下；地图面板的「地名未生成，点此重试」只重试还没命名的批次。`useMapSync()` 挂在 `GameShell`，没有地图（新游戏、旧存档）或大境界变了（突破、道境身死回档）就触发；向外扩展时叙事里加「眼界大开，看到了更广阔的{尺度名}」。`wanderIn(regionId)`：调引擎 `wander`，追加事件；遇到可避免的事件显示事件卡（战斗的文字是「游历途中，前路似有动静……」，其他类型显示「【名称】预兆文字」），不可避免的直接执行（战斗叙事「游历途中遭遇伏击，避无可避」，其他类型写预兆），结束后就停在那里，没遇事（或坐化）就结束；入口是境界面板的「游历本地」按钮（旁边小字按主角当前境界显示「一次游历至多 N 年，平均约 M 年遇一事，遇事即止；任务、宗门、交际暂为占位」，M 小于 10 保留一位小数，其余取整并分隔千位）、行动区的「游历本地」选项、地图上点一个乡野的信息卡里的「在此游历」（显示「就在此地」或预计路程年数）、点地点的信息卡里的「在此地所在的乡野游历」。`travel(cellId)`：`travelTo` → 叙事「你动身前往 XX，路途约 N 年」→ `rollTravelEvent`：无事「一路平安，抵达 XX」；可避免事件存进 `pendingEvent`，行动区换成 `TravelEventCard`（风险与收益推测，「前去一探」「绕道而行」）；不可避免事件叙事「途中遭遇伏击，避无可避」直接开战。`startBattle({ plan })` 接受预先定好的安排；不传时在当前所在地现掷（目前界面里没有这个入口），地形取当前地点。战斗中、事件待选、生成地图中，游历和前往的按钮都不能点。
  - `panels/MapPanel.tsx`（右侧面板，行囊之前）：一张 SVG 直接画整棵树的所有多边形（约 400 个，静态层 `memo`，只依赖地图本身）：最低一级的格子铺底色（正好拼满 `[0, 1000]²`，没有空白），再由低到高叠各级的描边，越高越粗越深、最高一级压在最上面（最低一级只画淡淡的线）。`viewBox` 在最高一级时正好是 `0 0 1000 1000`，缩放到下面各级时取那一级区域的外接矩形（内缩一点点），任何时候不超出 `[0, 1000]`；SVG 宽高跟着面板，保持正方形。**地名只写当前缩放对应的那一级**：取平均边长在屏幕上不小于一个阈值的最低一级，字号固定是屏幕大小，放不下字的格子不写，所以不会互相压住。点地图时把点击位置换成全局坐标，选中当前缩放对应那一级的格子（`pickAt`），要选更细的就放大；地图下方的「当前所在」区块从小到大列出当前地点、所在乡野、所在郡县的名字、地形和描述（按可见规则；没生成时「正在打听……」，失败满次数「打听未果」加重试按钮；每级可折叠，默认展开地点和乡野），信息卡在「所属」路径下面加一行这个地点所在乡野的描述，其余照旧。顶部三个按钮（本地·乡野 / 郡县 / 州府……）沿主角所在的那条路径用 `viewBox` 补间切换，也支持滚轮缩放、拖拽平移和手机双指缩放；选中地点时画一条朱砂虚线从主角位置连过去；主角位置是朱砂点。顶栏状态栏显示当前位置的完整路径（手机省略）。
  - 待选的游历事件和地图生成进度不存档；刷新页面等于绕道而行。

## 13. 功法
作者定的规则：功法是实物里掉率较低的一种，品级就是境界；拿到后要「参悟」，收进功法列表才能修炼。数值全在 `packages/engine/src/game/techniques.ts` 的 `TECHNIQUES`（草稿，作者可改）。

- **适合度**：每部功法拿到时用种子随机数在 [0.2, 0.9] 里均匀掷定，之后不变，就是同品级时每年修炼的成功率；品级每比主角大境界高一个，成功率 × 0.5。
- **挂载修炼**：打坐和游历时最多挂载 2 部；每过一年，每部挂载的功法按成功率掷骰，成功经验 +1，挂载不影响修为增长。战斗、养伤、突破的时间不修炼。
- **四层**：入门 → 小成 → 大成 → 圆满（`level` 1–4，0 是未入门）。同品级时升层需 10 / 20 / 40 / 80 点经验，品级每高一个大境界 × 2，低于主角每低一个 × 0.5（至少 1；含小境界时指数用有效品级差 `effectiveDelta`，见第 11 节「小境界」）；升层后剩余经验带入下一层，圆满后停止并自动卸下，圆满的不能再挂载。层数越高效果系数越大（0 / 0.5 / 0.7 / 0.85 / 1），入门就开始生效，生效不需要挂载。
- **两种类型**（掉落时各 50%，效果按权重再掷）：
  - 被动型：和实物一样挂在模块上（`combatWin` / `combatExp` / `combatGuard` 在战斗里，`meditationExp` 在打坐里），触发概率 = 实物的触发概率（`artifactTriggerChance` 的算法：同品级 0.2，每高一个大境界 +0.1，上限 0.8）× 层系数（高出数用含小境界的 `max(0, effectiveDelta)`）；主角大境界序号 − 品级序号 ≥ 2 就失效（只看大境界；差 1 个还有效，按同品级算）。
  - 属性型：常驻加战力（效果 `attrPower`），加成 = 品级位置（大境界 + 小境界）的基础值 `gradeBasePower` × `attrRatio`（0.075 = 原来 0.3 × 平均权重 0.25）× 层系数，永不失效，并进 `playerAttributes` 的战力。
- **掉落与数据结构**：消耗品权重不变；`ITEMS.artifactEffectWeights` 里加了一项 `technique`（0.15，其余按比例缩小，合计 1），大类权重（消耗品 0.6 / 实物 0.4）不变，所以功法约占战利品的 6%。功法物品的 `category` 是 `'artifact'`、`effect` 是 `'technique'`，具体效果存在 `techniqueEffect`（`combatWin` / `attrPower` 等）、适合度存在 `compatibility`；`planBattle` 掉出功法后用 `rollTechniqueTraits` 掷类型、具体效果和适合度（`lootTechniqueEffect`、`lootCompatibility`）。`lootPromptText` 写成「有，品级：星辰境，类别：实物·功法（被动型），效果：战斗中有几率提高胜率」。功法没参悟时留在行囊里，不触发、不加属性、不算失效（`rollArtifacts`、`attributeBonusOf`、`artifactTriggerChance`、`isArtifactExpired` 都跳过 `effect === 'technique'`）。
- **引擎函数**（`game/techniques.ts`）：`learnTechnique(game, itemId)`、`setTechniqueMounted(game, techId, mounted)`（挂满或圆满时抛错，两者都返回 `ActionResult`）、`techniqueSuccessRate`、`expToNextLevel`、`trainTechniques(game, years)`、`rollPassives(game, module)`（统一掷实物和功法，返回的触发列表用 `source: 'artifact' | 'technique'` 区分；`rollArtifacts` 仍然只掷实物）。事件文字：「《XX》参悟有得，经验 +N」「《XX》修炼至小成」「《XX》运转：提高胜算」；结局叙事的 `artifacts` 变量里功法写成「《XX》：效果说明」。
- **逐年掷骰的做法**：`trainTechniques` 对每部挂载的功法先掷出这段时间的成功次数，再依次灌进各层。年数不超过 `exactYearsCap`（200）时逐年各掷一次骰（精确）；超过时用二项分布 Binomial(年数, 成功率) 的正态近似一次掷出（期望值加随机），避免游历上千年时循环过多。成功率按调用时主角的境界算。
- **接入**：`meditateYears` 按实际打坐的年数训练（包括打坐速度为 0、只过时间的境界；临破线已到不花时间则不训练），打坐时的 `meditationExp` 改用 `rollPassives`；`travelTo` 按路程年数训练；战斗用 `rollPassives(game, 'combat')`。
- **存档**：`GameState.techniques: Technique[]`（新游戏为空，`upgradeSavedGame` 给旧存档补空数组）；persist 版本升到 6。
- **前端**：行囊里功法单独分一组「功法」，显示「功法 · 被动型 / 属性型 · 适合度 65%」和效果说明，按钮「参悟」；新面板「功法」（`panels/TechniquePanel.tsx`，左侧，境界之后）显示每部功法的层、修炼进度条、本次成功率（品级高时写「适合度 65% · 品级压制后 33%」）、当前效果数值、挂载 / 卸下按钮和「已挂载 n/2」，失效的被动功法灰显；境界面板打坐按钮下方显示「修炼中：《XX》《YY》」。

## 14. 交易与货币（第一期：路遇行商）

- **货币**（`modules/realm/data.ts` 的 `CURRENCY_NAMES` 与各境界的 `wealth`，草稿）：银两、灵石、灵晶、星髓、神晶、道晶，相邻 1:10000，高级可拆成低级、低级不能向上兑换。每个大境界有通行货币和平均身家（炼体 银两；星辰–天人 灵石；融天–化天 灵晶；通天–踏天 星髓；苍穹–轮回 神晶；假神及以上 道晶）。
- **钱包**（`GameState.wallet: number[]`，6 个安全整数，低到高；和开发模式面板的接口约定）：运算在 `modules/trade/money.ts` 里一律换成 BigInt「两」，存档只存 6 个计数。付款只收物品品级所在段及更高级的货币，不够时逐级拆开、找零存进低级；收款按金额所属段存入、余数存进低级（`pay` / `receive`）。价格取 3 位有效数字，显示用 `formatPrice`。新游戏给炼体平均身家 × 0.6，旧存档迁移按当前境界平均身家 × 1（persist 版本 11）。
- **物品估值**（用户 2026-12-10 定：按物品数值与境界的货币关系定价；数值草稿，作者可改）：`Item.priceRoll`（初始化时掷定的两个 [0,1) 随机数 `[评分浮动, 价格浮动]`，类型 `PriceRoll`）。**价格不存，现算**（用户 2026-12-10 定：估值要与身家挂钩，身家或估值规则改了全部联动）：**所有物品放进行囊时就带 `priceRoll`，对玩家不可见**：交易货物掷骨架时一并掷定（`rollPriceRoll`，固定消耗两个随机数），战利品和机缘拾得经 `grantItem` 放进行囊时按 id 哈希补（`hashPriceRoll`，不消耗 `game.rng`）；旧存档迁移（`upgradeSavedGame`）删掉遗留的绝对价格 `value`，缺 `priceRoll` 或不是两个 [0,1) 数的按 id 哈希补。公式在 `modules/trade/value.ts`（`game/loot.ts` 要用它，所以不放 `trade/index.ts`，避免循环依赖）：
  - 数值评分 s（0–1，`TRADE.valueScores`）：消耗品 heal 0.2 / exp 0.5 / breakthrough 0.8；实物 socialFavor 0.3 / combatGuard 0.35 / combatExp 0.4 / attrPower 0.5 / meditationExp 0.6 / combatWin 0.7；功法 s = (1 − w) × 具体效果评分 + w × 适合度归一（适合度在 `TECHNIQUES.compatibilityRange` 里的位置，缺省 0.5），w = `techniqueCompatWeight` 0.5；效果缺失 s = 0.5。
  - 比例：q = clamp(s ± `valueScoreNoise` 0.1)，ratio = lo + (hi − lo) × q，区间 `TRADE.valueRatios`（消耗品 2–5%、实物 30–60%、功法 50–100%，未改）。
  - 身家倍数 `worthOf(traits, roll)` = ratio × U(0.8, 1.2) × 小境界倍率（非消耗品 2^stageFraction，`stageValueFactor`），不含任何货币数额；估值 `valueFromRoll(traits, roll)` = 品级所在境界的平均身家（`wealth.average`）× 身家倍数，取 3 位有效数字，折成两。`itemValue(item)` / `itemWorth(item)` 取 `item.priceRoll`（没有按 `hashSeed(id|value)` 补），每次现算、不读存下来的价格，规则不变时同一件物品永远同一个价；`rollItemValue(rng, traits)` 保留，固定消耗两个随机数。卖给商人得估值的 50%；熟人置换比较价值也用这份估值。
  - **联动**：改各境界的平均身家（`realm/data.ts` 的 `wealth`）、`TRADE.valueRatios` / `valueScores` / `valueJitter` / `techniqueCompatWeight` / `valueScoreNoise`、`stageValueFactor` 中任何一项，所有物品（含存档里已有的）都重新定价。初始钱包不联动：钱包是实际钱数，只在新游戏 / 旧存档迁移时按当时身家写入一次。
- **模块**（`modules/trade/`）：`data.ts` 规则数值（草稿，照演示页）；`bands.ts` 离线词池（按境界分档的称呼、台词、货名、讨价脚本，AI 失败时用）；`index.ts` 代码定数值：`createEncounter`（来人 5% 劫匪假扮 / 5% 神秘商人、身家档位、强弱与 80% 准确的风险推测、3–5 件货、能否讨价 33%）、`buyGood` / `sellItem`、`resolveHaggle`（上策 ±20%、中策 ±10%、下策不变、败招一半涨价 / 压价一半不卖 / 不收）、`settleRobWin` / `settleBanditWin` / `settleTradeLoss`。遭遇本身不存档。
- **AI 文字**：`prompts/encounter.md`（每场一次 fast 档：称呼、气派、开场白、手段、每件货的名称与描述、抢夺与黑吃黑各结局台词，结局写明「你赢 / 你输 / 你逃走」的视角）与 `prompts/haggle.md`（每次讨价一次：场景、线索、3–4 个暗藏评级的选项和反应，和战斗抉择同构）。校验不含数字、代词与性别一致、件数一致；超时约 25 秒、报错或校验不过就退回离线词池，界面小字标「离线示例」。提示词引用境界描述和地图层级（`MAP_SCALES`）。
- **战斗接入**：`planBattle(game, { offset, noLoot })` 指定对手的小境界偏移（弱一境 −1 / 同境界 0 / 强一境 +1）、不带战利品；前端 `startBattle({ plan, opponent })` 传入已知对手就不再生成敌人，返回结果（胜 / 逃 / 败，已按战斗规则结算）交给交易流程再结算钱财。两个选项都不传时战斗行为不变。
- **前端**：`events/trade.ts` → `trade/flow.ts`（流程、AI 调用、开发模式的 `activeDev()?.tradeWho / tradeHaggle` 强制项）→ `trade/TradePanel.tsx`（挂在行动区，替换操作栏）。交易期间置 `wanderBusy` 挡住游历和前往；交易不耗时，离开后这次游历结束。行囊面板顶部显示钱包。
- **熟人买卖**（`trade/acquaintance.ts`，数值草稿，用户 2026-12-10 定规则；纯函数，由交际的熟人相遇进入时调用）：好感 20 起能交易，`favorFactor` 把 20–100 折成 0–1，各系数按它线性插值。结算方式由 `rollAcquaintancePayMode` 随机：「只能物」概率 = 0.2 + 0.08 × 对方比主角高的大境界数，夹在 0.1–0.45，所以「钱或物」始终是大头。买价 = 估值 × 1.0→0.8，卖价 = 估值 × 0.6→0.9，保留 3 位有效数字。置换用 `judgeSwap` 比较隐藏估值：对方给你每件物品的估价带 ±15% 误差，要价 = 对方物品估值 × 1.15→0.85；比值 ≥ 1 成交，[0.85, 1) 按比例概率成交（神态犹豫），低于 0.85 拒绝；随机数消耗固定为件数 + 1。
- **第二期已实现**：地图市集、拍卖会、截杀、败敌赎命，规则和接口见 `docs/trade.md`。（抢夺后放走的行商记入人脉、熟人买卖与置换已随交际实现，见 `docs/social.md`。）
- **开发模式强制项（二期）**：开发面板「市集与拍卖」一节（`devmode/MarketSection.tsx`）有三个开关 `auctionAlways`（逛市集必有拍卖会）、`waylayAlways`（拍得东西必遭截杀）、`ransomAlways`（得胜必有赎命），以及「就地逛市集」按钮（调 `visitMarket({ anywhere: true })`，不能游历时置灰）。

## 15. 去重缓存与按境界关联地域（用户 2026-12-08 定）

**去重缓存**（`game/recent.ts`，存档字段 `GameState.recent`，前端存档版本 12）：AI 最近写过的三类短名各留最近 20 条，最近的在最前。
- `scenes` 环境：「具体小场景｜景物意象」，如「五谷庙殿角｜香灰未冷」；`characters` 人物：敌人、行商、神秘商人的称呼；`items` 物品：战利品、货物、机缘拾得的物品名。
- 写入：每次生成后 `rememberRecent`（已有的挪到最前，超过 20 条挤掉最旧的，比较时忽略书名号、引号和空白）。
- 提示词：`recentPromptText(recent, kinds)` 只带相关的一两类，写成一行，如「已出现过，避免重复——人物：甲、乙；物品：丙、丁」，全空时是「（无）」。
- 校验：人物名、物品名和缓存完全相同算校验不通过，由接入层发回模型修复（`enemySchemaFor(hasLoot, avoid)`、`encounterTextSchemaFor(enc, avoid)`、`itemSchemaAvoiding(items)`）；环境只在提示词里提醒，不硬校验。
- 新游戏为空，旧存档在 `upgradeSavedGame` 里补空。

**按境界关联地域**（`map/origin.ts`）：主角可见区域级别 [t, t+1, t+2]（t = `mapTierOf(主角大境界序号)`）。境界（品级）为 R 的物品或人物关联主角祖先链上级别为 `mapTierOf(order(R))` 的区域：同境界 → 最低一级，高一个大境界 → 上一级，以此类推；过渡境界不升级。低于最低一级取最低一级；超出最高一级取最高一级并标 `beyond`，提示词写「比 X 更遥远、主角尚不知晓的地方」。没有地图时用通用说法。`regionForRealm` 返回区域，`originPromptText` 写成一句；环境用 `placePromptText`（地点 + 它所属的最低一级区域）。提示词只告诉 AI「出自哪里」，要求名称、来历、风物能看出地域，但不把地名硬塞进名字。

**接入点**：
- 战斗 `enemy.md`：敌人按敌人境界、战利品按品级关联地域；结构化输出多了 `scene`、`mood`，叙事提示词以 `{{scene}}` 沿用。交易抢夺的已知对手不走 `enemy.md`，场景取交易遭遇里 AI 写的（离线时用所在地点名）。
- 机缘 `incident-item.md`：物品按品级关联地域，名字避开缓存；`incident.md`（流式）要求模型第一行输出「场景：小场景｜意象」，前端用 `parseSceneHeader` 等这一行收齐后取出、从显示文字里去掉（模型没照做就整段当正文）。
- 交易 `encounter.md`：普通行商和假扮的劫匪按主角境界、神秘商人按货物境界、每件货按各自品级关联地域；输出多了 `scene`、`mood`。遭遇写完后 `rememberEncounter` 记下环境、称呼和货物名（AI 失败时离线词池的名字也记）。

## 16. 文件存档（用户 2026-12-08 定）

存档除了浏览器 localStorage（`cg-game:save`），还会自动同步到仓库根目录的 `saves/save.json`（已被 `.gitignore` 忽略），换电脑只需复制这个文件。

- **服务端**：不另起进程。`apps/web/server/saveFiles.ts` 是 Vite 插件，开发服务和预览服务都挂在 `/api/save`：`GET` 有文件返回 `{ savedAt, save }`、没有返回 204；`PUT`/`POST` 写入（校验 JSON 形状、最大 5 MB，先写临时文件再改名）。文件名固定，不接受客户端传路径。读写与备份轮换的纯函数在 `apps/web/server/saveStore.ts`。
- **备份**：覆盖前把旧档复制到 `saves/backups/save-<时间戳>.json`，最多 10 份；为免自动上传几十秒就把备份轮完，只在「还没有备份」「距上一份超过 5 分钟」「开了新游戏（seed 不同）」时才备份。
- **客户端**（`apps/web/src/game/fileSave.ts`）：`main.tsx` 先 `await syncFromFile()` 再动态加载 App 和 store，保证读档先于 store 初始化。启动时比较文件的 `savedAt` 与本机记录（`cg-game:save-synced-at`、未同步改动 `cg-game:save-dirty-at`），谁新用谁；用文件覆盖本机前把本机原存档另存到 `cg-game:save-overwritten`。游戏中 `game` 或 `entries` 变化后防抖 2 秒上传，页面隐藏或关闭时立即上传；上传失败静默、下次再试。接口不可用（没跑服务、静态部署）时静默退回只用 localStorage。两个标签页同时开着以最后写入的为准。`fileSave.ts` 里的存档键名是复制的字面量，`store.ts` 改键名时要同步。
- **开发面板**「存档」一节显示文件存档状态，可「立即存到文件」「从文件重新读取」。
- **换电脑**：把 `saves/save.json` 复制到另一台电脑项目的 `saves/` 目录，运行 `pnpm dev` 打开游戏即自动读入（那台电脑浏览器里原有的存档另留一份在 `cg-game:save-overwritten`）。那台电脑也需要 `apps/web/.env.local` 的 LLM 配置。

## 17. 自由行动

行动区的输入框：玩家写一句想做的事（最长 `ACT_INPUT_MAX` = 100 字），AI 判断它是哪一类（方案由 Claude 定，作者未单独定规则）。代码放在现有的 events 模块里，不新增模块。

- **两种处理**：
  - 听得出是现有功能（在本地游历、打坐 N 年、尝试突破、逛市集）：不直接执行，行动区给一条提议（如「闭关打坐 10 年？」）和「就这么办」「作罢」两个按钮；点了才走现有功能，规则和直接点按钮完全一样。AI 误会了也不会白花寿元。
  - 其余一切：AI 写一段叙事接住这句话，**不花时间、不改任何数值、不给物品、不换地点、不结识新人**。玩家写的是主角想做的事，不是已经发生的事实。
- **引擎** `modules/events/act.ts`（纯函数，不改 `GameState`）：
  - `actSchema`：`intent`（`story` / `wander` / `meditate` / `breakthrough` / `market`）、`years`（只有打坐用，玩家没说不写）、`narration`（`story` 必填，20–300 字，不含阿拉伯数字和花括号）。
  - `actPromptVars(game, text, story)`：境界、所在、地图层级、同行者、有没有市集、能不能突破、刚才的经过、玩家的话。
  - `resolveAct(game, output)`：叙事 / 提议 / 做不了的原因。打坐年数缺省 1，按寿元和道境步时限截断，截成 0 或打不了坐（此境界打坐不涨修为、临破、圆满）就说明原因；突破要求圆满且不是最高境界，提议里写明失败后果；市集要求主角正在市集。
- **提示词** `modules/events/prompts/act.md`（Claude 起草，待作者修改）。
- **前端** `apps/web/src/act/flow.ts`：`submitAct` 在正忙、坐化、战斗 / 交易 / 交际 / 待选事件 / 游历中不响应；先记一条行动，再带上最近的旁白和行动（最多 6 条、800 字）问 AI（label `events:act`，超时 60 秒）。AI 没配置或出错只追加一条系统提示；回来时已开新游戏或坐化就丢弃。`acceptAct` 执行前按当前状态再核一遍；`declineAct`、发新的话、点行动按钮都会作废旧提议。状态在 `store.act`，不存档。
