# 交际模块

规则由作者定；标【草稿】的数值由 Claude 拟定，作者可改，集中放在 `packages/engine/src/modules/social/data.ts` 的 `SOCIAL`。
代码管概率、好感、境界、生死和胜负；AI 只写姓名、身份、性格、外貌、场景和台词，不出数值。

## 一期范围

人脉存档、生人相遇四档、熟人重逢只做「叙旧」、死讯、人脉面板、开发模式支持。
**一期不做**（二期）：论道、赠与、置换和买卖、仇人挑衅与偷袭、熟人与人交战、邀人同行、被抢后放走的行商进人脉。不要顺手实现。

## 规则

### 遇到谁
1. 游历或赶路掷到「交际」时，先把人脉里所有活人推演到今年（见「推演」）。
2. 活着、绑定地域包含事发地点的熟人各掷一次：`5% + |好感| × 0.25%`，最多 20%。掷中多人时取 |好感| 最大的，进入「叙旧」。
3. 都没掷中就是生人，按内容表抽四档（作者 2026-12-22 定）：策略选择 `choice` 10%、擦肩而过 `pass` 40%、点头之交 `nod` 40%、正与人交战 `fight` 10%。

所有档都先出事件卡，可以绕道，绕道不扣运、不留记录。整个交际不花时间、不扣运（战斗按战斗规则结算）。

### 人物骨架【草稿】
- 境界：同大境界 70%；低一个大境界 15%；高一个大境界 15%。高、低都跳过过渡境界；没有更低 / 更高的就取同境界。小境界在该大境界里均匀随机，修为取该小境界所需的 0–90%。
- 男女各半。天资 4 档，倍数 0.5 / 1 / 1.5 / 3，权重 0.3 / 0.45 / 0.2 / 0.05。
- 年龄 = 本境界寿元 × U(0.15, 0.6)，至少 16；寿元不限的境界按假神境的寿元算。

### 四档结果
| 档 | 处理 | 结果 |
| --- | --- | --- |
| `choice` | 一次抉择，3–4 个带评级选项，外加固定的「拱手别过」 | 上策 20，中策 10–15，下策 0–5，记入人脉；败招不结识，无惩罚；「拱手别过」不结识 |
| `pass` | 只有一段叙事 | 不记入 |
| `nod` | 只有一段叙事 | 好感 0–10，记入人脉 |
| `fight` | 相助 / 旁观 / 落井下石 | 见下 |

- `choice` 中对方比主角高至少一个大境界时，下策也不结识。
- 「更易结交」的实物和功法（`socialFavor`）在 `choice` 结算前用 `rollPassives(game, 'social')` 掷一次，有触发就把评级提高一档（最高 4），并追加发动事件。

### 正与人交战【草稿】
- 交手的另一方：85% 与此人同境界位置（上下浮动至多一个小境界），15% 比此人高一个大境界。
- 相助：对手是另一方，由现有战斗的 AI 生成；己方战力 = 主角战力 + 0.7 × 此人战力，境界压制按主角和此人里境界高的一方算。打赢好感 25；没打赢（落败或脱身）好感 10；都记入人脉。战利品照常。
- 旁观：代码按战斗胜率公式掷胜负，只写叙事，不结识。
- 落井下石：对手就是此人，战力按 70%，不带战利品。打赢可「斩杀」（不记入）或「放走」（好感 −20，记入）；没打赢则好感 −20，记入。
- 战斗没打起来或被取消：各自散去，不记入。

### 叙旧
好感 +1，更新「最后一次见到」的年份和境界，记一条往来（对方这些年的变化）。

### 推演（惰性补算）【草稿】
只在需要时把一个人从 `updatedYear` 推到今年：
- 修为：每年 `本境界总修为 ÷（寿元 × 0.6）× 天资倍数`；小境界自动晋升，大境界圆满后按 `breakthroughRate` 尝试突破，失败按 `failDrop` 掉小境界、修为清零重来。道境及以上不再推演修为，神境圆满后也不突破。
- 意外身死：每年概率 = `0.3% × 炼体寿元 ÷ 本境界寿元`（按寿元折算；否则高境界一次游历几百年，熟人很快死光）。
- 寿尽：年龄到本境界寿元即死。寿元不限的境界，修炼速度和意外概率都按假神境寿元折算，不会寿尽。
- 必须按段跳着算（一段 = 到下一个小境界 / 突破 / 寿尽为止），不能逐年循环：高境界一次就是几十万年。

### 绑定地域
级别 = `mapTierOf(此人大境界序号) + 2`。从 `home.regionIds` 里找一个当前地图树上还在的区域，往上走到该级别（超出树顶取树顶，低于树的最低一级取最低一级），事发地点在这个区域里就算包含。`regionIds` 一个都找不到时按不包含处理。

### 死讯
死后玩家不会立刻知道，面板照常显示。每次游历 / 赶路结束时，对每个已死未知、绑定地域包含当前地点的人掷 30%，掷中就追加一条系统消息并标记已知。

### 面板
显示姓名、身份、性格、外貌、最后一次见到时的境界与年份、相遇地、往来记录，已知死讯的标「已故」。
**不显示**好感数值、好友 / 仇人之类的标签、天资、推演后的真实境界。开发模式的面板可以看和改这些。

## 接口约定

类型在 `social/types.ts`。引擎从 `social/index.ts` 导出，并在 `packages/engine/src/index.ts` 里导出。

```ts
// state.ts（只依赖类型和很少的运行时代码，game/index.ts 会引用，避免循环依赖）
emptySocial(): SocialState
upgradeSocial(raw: unknown): SocialState            // 旧存档没有或格式不对的补空，坏的单条丢弃

// people.ts
personAge(p: Person, year: number): number
catchUpPerson(p: Person, year: number, rng: number): [Person, number]
personInReach(game: GameState, p: Person): boolean  // 绑定地域是否包含主角当前地点
hearDeaths(game: GameState): ActionResult           // 游历 / 赶路后调用：推演所有人并掷死讯
removePerson(game: GameState, id: string): GameState
patchPerson(game: GameState, id: string, patch: Partial<Person>): GameState  // 开发模式用

// events.ts：交际的引擎侧入口，接到 ENGINE_EVENT_HANDLERS.social
// SocialEvent = TravelEventBase & { type: 'social'; omen: string; personId?: string }
// path 是 ['stranger', StrangerKind] 或 ['acquaintance']（此时 personId 必有）

// meeting.ts
createMeeting(game: GameState, event: SocialEvent): { game: GameState; meeting: Meeting }  // 文字先用离线文案
rememberMeeting(game: GameState, m: Meeting): GameState                                     // 场景、人名写进去重缓存
settleNod(game, m): ActionResult
settleReunion(game, m): ActionResult
settleChoice(game, m, rating: MeetRating): ActionResult & { rating: MeetRating; joined: boolean }  // rating 是提档后的
fightPreview(game, m): { help: string; betray: string }          // 两个按钮旁的实力对比，一句话
planHelp(game, m): { game: GameState; plan: BattlePlan }
planBetray(game, m): { game: GameState; plan: BattlePlan }
betrayOpponent(m): { name; title; appearance; abilities; scene?; mood? }   // 就是前端 KnownOpponent 的形状
settleHelp(game, m, outcome: BattleOutcome): ActionResult
settleBetray(game, m, outcome: BattleOutcome, fate?: 'kill' | 'spare'): ActionResult   // 打赢必须给 fate

// texts.ts
offlineMeetingText(m: Omit<Meeting, 'text' | 'source'>, rng: number): { person: Person; text: MeetingText; rng: number }  // 生人连姓名、身份等一起填
meetingPromptFile(m: Meeting): 'stranger.md' | 'reunion.md'
meetingPromptVars(game: GameState, m: Meeting): Record<string, string>
meetingSchemaFor(game: GameState, m: Meeting): ZodType        // 按 kind 决定哪些字段必填
applyMeetingText(m: Meeting, output: unknown): Meeting        // source 变成 'ai'
attitudeText(favor: number): string                           // 只给提示词用的态度描述，不含数字
```

前端：流程在 `apps/web/src/social/flow.ts`，面板在 `apps/web/src/social/SocialPanel.tsx`（行动区）和 `apps/web/src/panels/PeoplePanel.tsx`（人脉），写法对照 `trade/`。

## 与境界、地图数据的关联

提示词用变量引用境界描述和地图层级，但正文里的写法仍可能随它们过时。所以 `social/prompts/*.md` 的 frontmatter 写 `depends: [realms, mapScales]` 和 `synced: <指纹>`，指纹由 `social/sync.ts` 按 `REALMS`（id、order、name、description、flags）与 `MAP_SCALES`（name、span、naming）算出。
改了境界或地图层级后单测会失败，提示重读并按需改写哪些提示词，再把 `synced` 更新成新指纹。
