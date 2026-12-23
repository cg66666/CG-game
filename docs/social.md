# 交际模块

规则由作者定；标【草稿】的数值由 Claude 拟定，作者可改，集中放在 `packages/engine/src/modules/social/data.ts` 的 `SOCIAL`。
代码管概率、好感、境界、生死和胜负；AI 只写姓名、身份、性格、外貌、场景和台词，不出数值。

## 范围

一期（2026-12-22 完成）：人脉存档、生人相遇四档、叙旧、死讯、人脉面板、开发模式支持。
三期（2026-12-23）：好感按修为差加成、只推演被刷出的人、低两个大境界的人遇不到但可以花时间寻访。
二期（2026-12-22 完成）：论道、赠与、熟人买卖与置换、熟人正与人交战、仇人挑衅与偷袭、邀人同行、被抢后放走的行商成仇人。

## 规则

### 好感与修为差（作者 2026-12-23 定，标【草稿】的除外）
存档里的 `Person.favor` 是相处攒下的**本来的好感**；判断一律用**有效好感**（`effectiveFavor`），按主角和对方当时的境界现算、不写回存档，对所有人都适用，包括仇人：
- 主角修为比对方高：每高一个小境界 +5，最多 +40；同一个小境界里只是修为更多，也算 +5【草稿：幅度与上限】。
- 主角比对方高至少一个大境界（过渡境界不算一个，同「人物骨架」）：在上面的加成之外，有效好感至少是 60。
- 修为不比对方高就没有加成。对方以后追上来，加成随之消失，回到本来的好感【草稿】：被压下去的仇人追上来后还会寻仇。

下文的「好感」凡是用来判断的（相遇概率、内容门槛、分档、同行、买卖价格、态度描述）都指有效好感；「好感 +N / −N」改的是本来的好感。
本来的好感是负数、有效好感不是负数时，给 AI 的态度写成「有旧怨，慑于你的修为才收起敌意」。

### 遇到谁
1. 活着、绑定地域包含事发地点的熟人各掷一次：`5% + |好感| × 0.25%`，最多 20%。这一步只看存档里现有的数据，**不推演任何人**（作者 2026-12-23 定：人多了不能每次都算）。正在同行的人不参与；比主角低两个大境界及以上的人也不参与，遇不到了，只能「寻访」。
2. 掷中多人时取 |好感| 最大的作为目标，**只把目标推演到今年**（见「推演」），再按推演后的境界算好感，按「熟人相遇」定内容。目标推演后发现已经去世的，换掷中的下一个。
3. 都没掷中（或掷中的都已去世）就是生人，按内容表抽四档（作者 2026-12-22 定）：策略选择 `choice` 10%、擦肩而过 `pass` 40%、点头之交 `nod` 40%、正与人交战 `fight` 10%。

除仇人偷袭外都先出事件卡，可以绕道；绕道不扣运、不留记录，只有绕开仇人挑衅要扣运。整个交际不花时间（战斗按战斗规则结算）。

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

### 熟人相遇（作者 2026-12-03 定，标【草稿】的除外）
按顺序判定，前面的中了就不看后面的：

| 顺序 | 内容 id | 条件与概率 | 结果 |
| --- | --- | --- | --- |
| 1 | `clash` 正与人交战 | 任何熟人，10% | 见下 |
| 2 | `provoke` 挑衅 / `ambush` 偷袭 | 好感 ≤ −60 必为其一；60% 挑衅、40% 偷袭【草稿】 | 见下 |
| 3 | `discuss` 论道 | 好感 ≥ 80，5% | 得到当前小境界所需修为的 30%（外部修为） |
| 4 | `gift` 赠与 | 好感 ≥ 40，3% + (好感 − 40) × 0.2%，最多 10% | 得到一件物品，品级是对方当前大境界，走现有物品生成 |
| 5 | `trade` 买卖与置换 | 好感 ≥ 20，25% | 见「熟人买卖」 |
| 6 | `reunion` 叙旧 | 其余（含好感在 −60 到 0 之间的） | 好感 +1 |

- 除叙旧外，论道、赠与、买卖本身不改好感。
- 每次相遇都更新「最后一次见到」的年份和境界，并记一条往来。

**正与人交战**：交手的另一方和旁观的胜负与生人的规则相同。好感按好友（≥ 20）/ 一般 / 仇人（≤ −60）变化：
- 相助：+10 / +15 / +40，不论打没打赢【草稿：没打赢也加】。
- 旁观：−5 / 0 / 0；他输了时有 30% 当场身亡（主角亲眼所见，直接标已故）。
- 落井下石：他的战力按 70%，不带战利品。打赢可斩杀（直接标已故）或放走；放走、没打赢都是 −60 / −30 / −10。

**挑衅与偷袭**：对手就是此人，战力不打折，不带战利品【草稿】，修为奖惩照常。
- 挑衅出事件卡，可以绕道，绕道扣运 5【草稿】，卡上写明；偷袭不可避，直接开打。
- 打赢可斩杀（直接标已故）或放过（好感 +20）；落败、脱身不改好感【草稿】。

### 熟人买卖（作者 2026-12-10 定，数值在 `trade/acquaintance.ts`）
- 对方拿出 2–3 件货【草稿】，品级是对方当前大境界。
- 每场随机一种结算方式：「钱或物」（付钱、置换都行，也收你的东西）或「只能物」（只能置换，不买你的东西）。
- 买价、卖价、置换判定用现成的公式；每件货最多提议置换 3 次【草稿】，一次最多拿 3 件去换。
- 33% 的场次可以讨价；讨价选到败招时好感 −3。讨价的倍数同样作用于置换的要价。
- 不能抢夺。

### 同行
- 好感 ≥ 60 可邀，最多 2 人。熟人相遇收场时（对方还活着、没动手为敌、名额未满）出「邀其同行」和「就此别过」【草稿：在这里邀】；对方必定答应。
- 主角的每一场战斗，己方战力都加上 0.7 × 同行者战力之和，境界压制取己方最有利的一人；与「相助」可以叠加。
- 每次游历 / 赶路结束时，每人按 20% × (1 − 好感/100) 自行离开，最低 2%。
- 人脉面板里标「同行」，可以「道别」。同行者照常推演修为和寿元，途中身故直接告知并标已故。
- 同行者不会再作为熟人被遇到。

### 赠礼（主角送人）【草稿】
和熟人相遇里的「赠与」（熟人送主角一件东西，不改好感）是两回事。代码在 `social/present.ts`，不耗时、不调 AI。
- 送什么：行囊里任意一件（消耗品、实物、功法典籍，失效的也行），送出后从行囊移除。
- 入口：
  1. 熟人相遇且没动手为敌的内容收场时，收场画面上的「赠礼」，每次相遇最多一件；
  2. 人脉面板上正在同行者卡片的「赠礼」，随时可送。
- 每人每年最多一件（两个入口合计）。不另存字段：看此人往来记录里有没有本年且以「你赠了」（`PRESENT_DEED_PREFIX`）开头的一条。
- 好感：比值 = 物品估值（`itemValue`）÷ 对方当前大境界的平均身家；好感 += clamp(1 + round(比值 × `presentFavorRatio` 20), `presentFavorMin` 1, `presentFavorMax` 15)。改的是本来的好感 `Person.favor`，仇人同样有效。
- 好感不显示，只从对方反应看分量：按增量分三档文字（分档点 `presentReactionTiers` = 5、10）。
- 送完仍停在收场画面，邀请资格按新好感重算。

### 寻访（作者 2026-12-23 定，标【草稿】的除外）
- 比主角低两个大境界及以上的人（过渡境界不算一个）不会再偶遇，人脉面板里他的卡片上出现「寻访」，写明要花的年数。其他人没有这个按钮。
- 花的时间：主角当前境界寿元的 1%，至少 1 年；寿元不限的境界按假神境的寿元算【草稿】。路上和赶路一样：按打坐一半的效率得保底经验，挂载的功法照常修炼，照样检查寿元耗尽和道境步时【草稿】。主角的位置不变，途中不掷事件【草稿】。
- 时间过完后把他推演到那一年。还在世就必定找到，不出事件卡，直接按「熟人相遇」定内容；他若已经去世，当场得知并标「已故」。
- 同行者也一并推演到那一年，免得寿尽的人还在帮忙打架。
- 他这些年要是追了上来，好感加成会变少甚至消失，找到的可能是来寻仇的人。
- 寻访结束和游历结束一样收尾（同行者离开、死讯）。

### 被抢的行商
抢夺行商得胜后放走，或抢夺时没打赢而脱身，对方记入人脉，好感 −80，姓名用当时的称呼。斩杀、落败、黑吃黑不记入。

### 推演（惰性补算）【草稿】
只在需要时把一个人从 `updatedYear` 推到今年。需要的时候只有三种：他被掷中成为这次相遇的目标、主角寻访他、他正与主角同行。其他人不动，隔了多少年都等下次轮到他时一次补上：
- 修为：每年 `本境界总修为 ÷（寿元 × 0.6）× 天资倍数`；小境界自动晋升，大境界圆满后按 `breakthroughRate` 尝试突破，失败按 `failDrop` 掉小境界、修为清零重来。道境及以上不再推演修为，神境圆满后也不突破。
- 意外身死：每年概率 = `0.3% × 炼体寿元 ÷ 本境界寿元`（按寿元折算；否则高境界一次游历几百年，熟人很快死光）。
- 寿尽：年龄到本境界寿元即死。寿元不限的境界，修炼速度和意外概率都按假神境寿元折算，不会寿尽。
- 必须按段跳着算（一段 = 到下一个小境界 / 突破 / 寿尽为止），不能逐年循环：高境界一次就是几十万年。

### 绑定地域
级别 = `mapTierOf(此人大境界序号) + 2`。从 `home.regionIds` 里找一个当前地图树上还在的区域，往上走到该级别（超出树顶取树顶，低于树的最低一级取最低一级），事发地点在这个区域里就算包含。`regionIds` 一个都找不到时按不包含处理。

### 死讯
没轮到推演的人不会死。推演发现去世后玩家不会立刻知道（寻访和同行除外），面板照常显示。每次游历 / 赶路结束时，对每个已死未知、绑定地域包含当前地点的人掷 30%，掷中就追加一条系统消息并标记已知。

### 面板
显示姓名、身份、性格、外貌、最后一次见到时的境界与年份、相遇地、往来记录，已知死讯的标「已故」，同行中的标「同行」并可道别，遇不到的人可以「寻访」。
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
hearDeaths(game: GameState): ActionResult           // 游历 / 赶路后调用：对已死未知的人掷死讯（不推演）
removePerson(game: GameState, id: string): GameState
patchPerson(game: GameState, id: string, patch: Partial<Person>): GameState  // 开发模式用

// events.ts：交际的引擎侧入口，接到 ENGINE_EVENT_HANDLERS.social
// SocialEvent = TravelEventBase & { type: 'social'; omen: string; personId?: string }
// path 是 ['stranger', StrangerKind] 或 ['acquaintance', AcquaintanceKind]（此时 personId 必有）

// meeting.ts
createMeeting(game: GameState, event: SocialEvent): { game: GameState; meeting: Meeting }  // 文字先用离线文案
rememberMeeting(game: GameState, m: Meeting): GameState                                     // 场景、人名写进去重缓存
settleNod(game, m): ActionResult
settleReunion(game, m): ActionResult
settleDiscuss(game, m): ActionResult
settleGift(game, m): ActionResult                                // 物品放进行囊
settleTrade(game, m, traded: boolean): ActionResult              // 买卖结束后调用，只更新见面记录和往来
settleWatch(game, m): ActionResult                               // 旁观；生人什么也不发生，熟人改好感、可能身亡
planFeud(game, m): { game: GameState; plan: BattlePlan }         // 挑衅 / 偷袭；对手用 betrayOpponent(m)
settleFeud(game, m, outcome: BattleOutcome, fate?: 'kill' | 'spare'): ActionResult   // 打赢必须给 fate
settleChoice(game, m, rating: MeetRating): ActionResult & { rating: MeetRating; joined: boolean }  // rating 是提档后的
fightPreview(game, m): { help: string; betray: string }          // 两个按钮旁的实力对比，一句话
planHelp(game, m): { game: GameState; plan: BattlePlan }
planBetray(game, m): { game: GameState; plan: BattlePlan }
betrayOpponent(m): { name; title; appearance; abilities; scene?; mood? }   // 就是前端 KnownOpponent 的形状
settleHelp(game, m, outcome: BattleOutcome): ActionResult
settleBetray(game, m, outcome: BattleOutcome, fate?: 'kill' | 'spare'): ActionResult   // 打赢必须给 fate

// texts.ts
offlineMeetingText(m: Omit<Meeting, 'text' | 'source'>, rng: number): { person: Person; text: MeetingText; rng: number }  // 生人连姓名、身份等一起填
meetingPromptFile(m: Meeting): string   // stranger.md；reunion.md（叙旧、论道、赠与）；clash.md；feud.md（挑衅、偷袭）；trade 不调这里的 AI
meetingPromptVars(game: GameState, m: Meeting): Record<string, string>
meetingSchemaFor(game: GameState, m: Meeting): ZodType        // 按 kind 决定哪些字段必填
applyMeetingText(m: Meeting, output: unknown): Meeting        // source 变成 'ai'
attitudeText(favor: number, baseFavor?: number): string       // 只给提示词用的态度描述，不含数字；favor 是有效好感，baseFavor 是本来的好感
```

二期新增（fightPreview / planHelp / planBetray / settleHelp / settleBetray 对 fight 和 clash 都适用，按 `m.person.id` 是否为空区分生人和熟人）：

```ts
// companions.ts（只依赖 realm、data、types：战斗模块要引用它，不能引用 map / events / combat）
companionsOf(game: GameState): Person[]                // 活着的同行者
companionAllies(game: GameState): BattleAlly[]         // 每人的战力已乘 0.7

// people.ts
canInvite(game: GameState, id: string): boolean        // 好感、名额、在世、未同行
inviteCompanion(game: GameState, id: string): ActionResult
dismissCompanion(game: GameState, id: string): ActionResult
finishJourney(game: GameState): ActionResult           // 游历 / 赶路 / 寻访收尾：推演同行者 → 同行者身故或离开 → hearDeaths；前端改调它
addFoe(game: GameState, seed: FoeSeed, deed: string): ActionResult   // 被抢的行商等，好感 −80

// events.ts
// SocialEvent 加 avoidLuckCost?: number（只有挑衅有）
avoidSocialEvent(game: GameState, event: SocialEvent): ActionResult  // 绕道时调用：有代价就扣运并给一条系统提示

// combat：BattlePlan.ally 改成 allies?: BattleAlly[]；planBattle 自动并入 companionAllies(game)，options.ally 不变

// trade（TradeWho 加 'friend'，TradeEncounter 加 friend?: FriendDeal）
interface FriendDeal { personId: string; favor: number; payMode: AcquaintancePayMode; swapTries: Record<string, number> }
createFriendEncounter(game: GameState, person: Person, overrides?: { haggle?: boolean | null }): { game: GameState; encounter: TradeEncounter }
friendPromptVars(game: GameState, enc: TradeEncounter, attitude: string): Record<string, string>   // friend.md
checkSwap(game, enc, goodId: string, itemIds: string[]): { ok: true } | { ok: false; reason: string }
swapGood(game, enc, goodId: string, itemIds: string[]): { game: GameState; encounter: TradeEncounter; verdict: SwapVerdict; events: GameEvent[] }
merchantFoe(game: GameState, enc: TradeEncounter): FoeSeed    // 抢夺开打前调用（境界按当时的主角算）

// 前端 trade/flow.ts：熟人买卖的入口，由 social/flow.ts 调用，离开后才返回
runFriendTrade(personId: string): Promise<{ traded: boolean }>
```

三期新增：

```ts
// favor.ts（只依赖 realm、data、types：事件表、交易都要引用它，不能引用 map / events / combat / trade）
majorGap(mine: RealmState, other: RealmState): number          // mine 比 other 高几个大境界（过渡境界不算），不高返回 0
effectiveFavor(game: Pick<GameState, 'realm'>, p: Pick<Person, 'favor' | 'realm'>): number
outOfReach(game: Pick<GameState, 'realm'>, p: Pick<Person, 'realm'>): boolean   // 低两个大境界及以上：遇不到

// Meeting 加 favor: number（这次相遇时的有效好感，生人为 0）、sought?: true（主角寻访来的）；SocialEvent 加 sought?: true

// seek.ts
canSeek(game: GameState, p: Person): boolean                   // 活着的主角；遇不到、不在同行、没听说死讯（已死未知的照样返回 true，不泄露）
seekYears(game: GameState): number                             // 寻访要花的年数（未按寿元截断）
seekPerson(game: GameState, id: string): ActionResult & { event: SocialEvent | null }
// 花掉时间 → 推演 → 定内容。event 为 null：他已去世、主角坐化或道境回档；否则直接执行事件（events 里已写好找到他的那句话）

// map/index.ts：从 travelTo 里抽出，赶路和寻访共用
journey(game: GameState, years: number, events: GameEvent[]): GameState

// 前端 map/flow.ts：人脉面板的「寻访」调用
seek(personId: string): Promise<void>
```

前端：流程在 `apps/web/src/social/flow.ts`，面板在 `apps/web/src/social/SocialPanel.tsx`（行动区）和 `apps/web/src/panels/PeoplePanel.tsx`（人脉），写法对照 `trade/`。

## 与境界、地图数据的关联

提示词用变量引用境界描述和地图层级，但正文里的写法仍可能随它们过时。所以 `social/prompts/*.md` 的 frontmatter 写 `depends: [realms, mapScales]` 和 `synced: <指纹>`，指纹由 `social/sync.ts` 按 `REALMS`（id、order、name、description、flags）与 `MAP_SCALES`（name、span、naming）算出。
改了境界或地图层级后单测会失败，提示重读并按需改写哪些提示词，再把 `synced` 更新成新指纹。
