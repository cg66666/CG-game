# 模块总览（维护用）

3D 版本见游戏内 `#/modules`，数据在 `apps/web/src/modules-map/data.ts`，两处同步维护。

最后更新：2026-12-23。新增、拆分、改名模块或改变完成状态时，同步更新本文件（链图和下面三张表）。详细规则见 `docs/architecture.md`。

状态说明：**已实现** = 代码可玩；**规格已定** = 作者已定规则、还没写代码；**占位** = 触发后只显示「尚未接入」，玩法待作者定义。

## 链图

```mermaid
flowchart TD
  T["游历 · 赶路<br/>地图模块，每次 96% 遇事"]:::done --> E{{"游历事件<br/>两层概率表"}}:::done

  E --> F["机缘（奇遇）<br/>每次游历约 5%"]:::done
  E --> A["历险（奇遇）<br/>寻宝 / 探险 / 天灾，约 19%"]:::todo
  E --> Q["任务<br/>约 33.6%"]:::todo
  E --> S["宗门<br/>约 9.6%"]:::todo
  E --> TR["交易一期<br/>行商 / 劫匪 / 神秘商人，约 14.4%"]:::done
  E --> C["战斗<br/>约 4.8%"]:::done
  E --> SO["交际<br/>相遇 / 熟人往来 / 仇人 / 同行，约 9.6%"]:::done
  SO --> AQ["熟人买卖<br/>买卖与置换"]:::done
  TR --> TR2["交易二期<br/>市集 / 败敌赎命 / 拍卖 / 截杀"]:::done
  TR2 --> MK["市集<br/>每片最低一级区域 1–2 处，可讨价"]:::done
  MK --> AU["拍卖会<br/>逛市集时 10% 遇上"]:::done
  AU --> AM["截杀<br/>拍得东西后可能遭遇"]:::done
  C --> RA["败敌赎命<br/>战斗得胜后修士 20% 买命"]:::done

  subgraph base["基础层"]
    R["境界 · 属性<br/>修为、战力、运、寿元"]:::done
    TM["时间<br/>纪年、年龄"]:::done
    I["物品<br/>带小境界品级"]:::done
    K["功法<br/>参悟、挂载、修炼"]:::done
    M["货币<br/>钱包、定价"]:::done
  end

  subgraph support["支撑层"]
    AI["AI 层<br/>LLM、提示词、去重缓存、地域关联"]
    SV["存档<br/>localStorage + 本地文件"]
    UI["界面 · 开发<br/>面板、事件卡、开发模式、#/dev"]
  end

  T --> TM
  T --> R
  T --> K
  F --> R
  F --> I
  F --> K
  C --> R
  C --> I
  C --> TM
  C --> M
  I --> M
  TR --> M
  TR --> I
  TR --> C
  SO --> C
  SO --> I
  SO --> R
  TR --> AQ
  TR --> SO
  AQ --> I
  AQ --> M
  T --> MK
  AM --> C
  R --> TM
  I --> R
  K --> R

  classDef done fill:#E1F5EE,stroke:#0F6E56,color:#085041
  classDef spec fill:#FAECE7,stroke:#993C1D,color:#712B13
  classDef todo fill:#F1EFE8,stroke:#5F5E5A,color:#444441
```

实线 = 已有的调用 / 结算关系；虚线 = 规格里定了、还没实现的关系（目前没有）。败敌赎命与交际（成仇人）的关系未画出：交际已有「战斗」的连线，再连回交际会成环，链图要求无环。百分比是每次游历（或赶路）的换算概率，来源 `packages/engine/src/modules/events/data.ts` 的 `EVENT_TABLE` 与 `map/data.ts` 的 `WANDER`。

## 模块清单

| 层 | 模块 | 引擎位置 | 前端位置 | 状态 |
| --- | --- | --- | --- | --- |
| 入口 | 地图 · 游历 · 赶路 | `modules/map/`（`wander.ts`、`events.ts`、`origin.ts`） | `map/`、`panels/MapPanel.tsx` | 已实现 |
| 事件框架 | 游历事件两层概率表 | `modules/events/`（`data.ts`、`index.ts`） | `events/index.ts`（`EVENT_RUNNERS`） | 已实现 |
| 游历事件 | 机缘（奇遇） | `modules/events/incident.ts`、`encounter.ts` | `events/incident.ts`、`events/encounter.ts` | 已实现 |
| 游历事件 | 历险（奇遇：寻宝 / 探险 / 天灾） | `EVENT_TABLE.encounter` 的内容表 | `events/encounter.ts`、`events/placeholder.ts` | 占位 |
| 游历事件 | 任务 | `EVENT_TABLE.quest` | `events/quest.ts` | 占位 |
| 游历事件 | 宗门 | `EVENT_TABLE.sect` | `events/sect.ts` | 占位 |
| 游历事件 | 交际 | `modules/social/`（规则见 `docs/social.md`） | `social/`、`panels/PeoplePanel.tsx`、`events/social.ts` | 已实现（一至三期） |
| 游历事件 | 交易一期 | `modules/trade/` | `trade/`、`events/trade.ts` | 已实现 |
| 游历事件 | 熟人买卖 | `modules/trade/acquaintance.ts`（从交际进入） | `trade/`、`social/` | 已实现 |
| 游历事件 | 市集（规则见 `docs/trade.md`） | `modules/trade/market.ts`、`market-state.ts` | `trade/flow.ts`、`trade/TradePanel.tsx` | 已实现 |
| 游历事件 | 拍卖会与截杀（规则见 `docs/trade.md`） | `modules/trade/auction.ts` | `trade/auctionFlow.ts`、`trade/AuctionPanel.tsx` | 已实现 |
| 游历事件 | 败敌赎命（规则见 `docs/trade.md`） | `modules/trade/ransom.ts` | `trade/ransomFlow.ts`、`events/combat.ts` | 已实现 |
| 游历事件 | 战斗 | `modules/combat/`、`modules/events/combat.ts` | `combat/`、`events/combat.ts` | 已实现 |
| 基础层 | 境界 · 属性 | `modules/realm/`（`numbers.ts`、`attributes.ts`） | `panels/RealmPanel.tsx` | 已实现 |
| 基础层 | 时间 | `modules/time/` | 顶栏状态 | 已实现 |
| 基础层 | 物品 | `game/item.ts`、`items.ts`、`loot.ts` | `panels/InventoryPanel.tsx` | 已实现 |
| 基础层 | 功法 | `game/techniques.ts` | `panels/TechniquePanel.tsx` | 已实现 |
| 基础层 | 货币 | `modules/trade/money.ts` | 交易面板、开发面板 | 已实现 |
| 支撑层 | AI 层 | `packages/llm/`、`modules/*/prompts/`、`game/recent.ts`、`map/origin.ts` | `llm/`、`prompts/files.ts`、`shell/AiLoading.tsx` | 已实现 |
| 支撑层 | 存档 | `game/index.ts`（`upgradeSavedGame`） | `game/store.ts`、`game/fileSave.ts`、`apps/web/server/` | 已实现 |
| 支撑层 | 界面 · 开发（含行动区的自由行动） | `modules/events/act.ts` | `shell/`、`act/`、`panels/`、`devmode/`、`dev/`、`settings/` | 已实现 |

注册入口：引擎模块在 `packages/engine/src/modules/index.ts`（现有 time、realm、combat、map、trade、social；events 是事件框架，不单独注册）；界面面板在 `apps/web/src/panels/index.ts`（境界 · 属性、功法、开发 · 调试、地图、行囊、人脉）。

## 模块之间的影响

| 模块 | 会改动 / 依赖 |
| --- | --- |
| 游历 · 赶路 | 花时间（时间）、保底修为（境界）、修炼挂载的功法（功法）、掷游历事件（事件表）；上限按寿元 2%（境界） |
| 机缘 | 修为、突破加成、战力（境界）；拾得物品（物品）；功法感悟（功法）；扣运，「转运」结果运 +10（境界 · 属性） |
| 战斗 | 战力定胜率、修为奖惩（境界）；战利品（物品）；从修士身上搜得钱财（货币）；法宝和被动功法触发；养伤花时间（时间）；逃跑扣运 |
| 交易一期 | 钱包（货币）；买卖与估值（物品）；抢夺、劫匪走战斗 |
| 交易二期 | 钱包（货币）；买卖与寄拍（物品）；截杀走战斗（战斗）；赎命成仇人（交际）；市集位置（地图） |
| 交际 | 相助 / 落井下石 / 挑衅 / 偷袭走战斗，同行者并肩作战（战斗）；结识靠被动功法与实物提档（物品、功法）；论道得修为、绕开挑衅扣运（境界）；赠与、赠礼（物品）；买卖与置换（交易、货币）；只在遇到、寻访或同行时按年补算（境界、时间）；修为高过对方时好感加成（境界）；寻访花时间（时间）；绑定地域（地图）。反向：被抢后放走的行商成仇人（交易） |
| 境界 | 寿元（时间）；眼界决定可见地图层级（地图）；修为晋升加运（小境界 +3、突破大境界 +10，草稿） |
| 物品 / 功法 | 属性加成计入战力（境界）；实物和功法典籍可拆成钱财（货币） |
| 身家（境界 wealth） | 物品估值、行商身家、抢夺所得、熟人买卖都按它现算，改了联动；初始钱包只在创建时写入一次 |
| 所有 AI 内容 | AI 层（提示词、去重缓存、按境界关联地域） |

## 待定事项

- 交际：标【草稿】的数值和四份提示词（`modules/social/prompts/`）待作者确认，见 `docs/social.md`。「更易结交」的实物和功法掉落权重仍为 0，是否开放掉落待定。
- 交易二期：标【草稿】的数值和三份提示词（`packages/engine/src/modules/trade/prompts/` 下的 `market.md`、`auction.md`、`ransom.md`）待作者确认，见 `docs/trade.md`；败敌赎命只在游历战斗得胜后触发，实际出现很少。
- 任务、宗门、历险：玩法待作者定义。
- 运的来源现有修为晋升和机缘「转运」（数值草稿）；任务完成加运待任务模块做好后接（`game/luck.ts` 的 `gainLuck`）。
- 机缘「耽搁」固定 1 年，是否按游历上限或寿元比例。
- 远途赶路只掷一次事件，是否按游历节奏沿途多次掷。
