// 模块链图（#/modules）的数据：节点、连线、概率换算。
// ★ 模块变动（新增、拆分、改名、完成状态变化）时，同步更新本文件和 docs/modules.md，两处必须一致。
// 概率不写死：有 path / incident 的节点，每次游历概率由引擎的 EVENT_TABLE、INCIDENT_RESULTS 与 travelEventChance() 实时算出，改了概率表链图自动更新。
import { EVENT_TABLE, EVENT_TYPES, INCIDENT_RESULTS, travelEventChance } from '@cg-game/engine'
import type { EventContentDef, EventType, IncidentResult } from '@cg-game/engine'

/** 层：决定节点大小与分组 */
export type Layer = 'entry' | 'event' | 'base' | 'support' | 'sub'
/** 状态：决定节点颜色 */
export type Status = 'done' | 'spec' | 'placeholder' | 'support'
/** 连线类型：flow 流程（入口 → 事件表 → 各事件 → 子项）、effect 影响（调用 / 结算关系）、planned 规划中（规格已定、还没实现的关系） */
export type LinkKind = 'flow' | 'effect' | 'planned'

export const LAYER_LABEL: Record<Layer, string> = {
  entry: '入口',
  event: '游历事件',
  base: '基础层',
  support: '支撑层',
  sub: '子项',
}

export const STATUS_LABEL: Record<Status, string> = {
  done: '已实现',
  spec: '规格已定',
  placeholder: '占位',
  support: '支撑',
}

export const LINK_LABEL: Record<LinkKind, string> = {
  flow: '流程',
  effect: '影响',
  planned: '规划中',
}

export interface ModuleNode {
  id: string
  name: string
  layer: Layer
  status: Status
  /** 一两句说明 */
  desc: string
  /** 引擎位置（packages/engine/src/ 下），没有写 '—' */
  engine: string
  /** 前端位置（apps/web/src/ 下），没有写 '—' */
  web: string
  /** 事件表路径 [模块, 内容, 子内容…]，如 ['encounter', 'fortune']；只写模块是整个模块的概率。用来算每次游历概率 */
  path?: string[]
  /** 机缘内部的结果种类（INCIDENT_RESULTS 的键）：概率 = 机缘的概率 × 这些结果的占比之和 */
  incident?: IncidentResult[]
  /** 标明这个节点显示「遇事概率」（travelEventChance()） */
  meet?: true
  /** 球半径的倍率，默认 1 */
  scale?: number
}

export interface ModuleLink {
  source: string
  target: string
  kind: LinkKind
  /** 关系说明（详情面板显示） */
  note: string
}

export const NODES: ModuleNode[] = [
  // ---- 入口 ----
  {
    id: 'travel',
    name: '游历 · 赶路',
    layer: 'entry',
    status: 'done',
    desc: '地图模块的入口：游历、前往某地都会花时间、保底修为、修炼挂载的功法，并掷一次游历事件。游历上限按当前境界寿元的 2%。',
    engine: 'modules/map/（wander.ts、events.ts、origin.ts）',
    web: 'map/、panels/MapPanel.tsx',
    scale: 1,
  },
  {
    id: 'events',
    name: '游历事件表',
    layer: 'entry',
    status: 'done',
    desc: '两层概率表：先按模块概率掷「模块」，再在模块的内容表里逐层按权重抽具体内容；某层没有可用内容时按无事处理。',
    engine: 'modules/events/（data.ts、index.ts）',
    web: 'events/index.ts（EVENT_RUNNERS）',
    meet: true,
    scale: 0.85,
  },

  // ---- 游历事件 ----
  {
    id: 'fortune',
    name: '机缘',
    layer: 'event',
    status: 'done',
    desc: '奇遇里的非交互事件：不出事件卡，直接结算，由 AI 写成一段经历。大部分是好事（修为、转运、突破、疗伤、功法感悟、实物、属性淬炼），少部分小挫折；除「转运」外每次扣运，运为 0 时不可用。',
    engine: 'modules/events/incident.ts、encounter.ts',
    web: 'events/incident.ts、events/encounter.ts',
    path: ['encounter', 'fortune'],
  },
  {
    id: 'adventure',
    name: '历险',
    layer: 'event',
    status: 'placeholder',
    desc: '奇遇里的抉择长剧情，寻宝、探险、天灾合一。现在只出事件卡和预兆，前去一探后显示「尚未接入」，玩法待作者定义。',
    engine: 'EVENT_TABLE.encounter 的内容表',
    web: 'events/encounter.ts、events/placeholder.ts',
    path: ['encounter', 'adventure'],
  },
  {
    id: 'quest',
    name: '任务',
    layer: 'event',
    status: 'placeholder',
    desc: '游历中遇到托人办事的求助。概率最高的事件，目前是占位，玩法待作者定义。',
    engine: 'EVENT_TABLE.quest',
    web: 'events/quest.ts',
    path: ['quest'],
  },
  {
    id: 'sect',
    name: '宗门',
    layer: 'event',
    status: 'placeholder',
    desc: '路遇宗门弟子、山门招收新人。目前是占位，玩法待作者定义。',
    engine: 'EVENT_TABLE.sect',
    web: 'events/sect.ts',
    path: ['sect'],
  },
  {
    id: 'trade1',
    name: '交易一期',
    layer: 'event',
    status: 'done',
    desc: '路遇行商：买卖、讨价还价，来人分普通行商、劫匪假扮、神秘商人三种（事件卡标题不露馅）。用钱包结算，抢夺、劫匪走战斗。',
    engine: 'modules/trade/',
    web: 'trade/、events/trade.ts',
    path: ['trade'],
  },
  {
    id: 'trade2',
    name: '交易二期',
    layer: 'event',
    status: 'done',
    desc: '交易的二期契机：地图市集、拍卖会、截杀、败敌赎命。规则见 docs/trade.md。',
    engine: 'modules/trade/',
    web: 'trade/、events/combat.ts',
  },
  {
    id: 'combat',
    name: '战斗',
    layer: 'event',
    status: 'done',
    desc: '遭遇战：战力定胜率，全对只加胜率，最后按概率定胜负；可主动逃跑（扣运），输了自动逃脱。战斗本身不耗时，养伤才花时间。',
    engine: 'modules/combat/、modules/events/combat.ts',
    web: 'combat/、events/combat.ts',
    path: ['combat'],
  },
  {
    id: 'social',
    name: '交际',
    layer: 'event',
    status: 'done',
    desc: '生人相遇四档（抉择 / 擦肩 / 点头 / 正与人交战）；熟人叙旧、论道、赠与、买卖与置换、交战、仇人挑衅与偷袭；邀人同行、死讯、人脉面板，好感隐藏；修为高过对方时好感加成，遇不到的人可花时间寻访。',
    engine: 'modules/social/',
    web: 'social/、panels/PeoplePanel.tsx、events/social.ts',
    path: ['social'],
  },

  // ---- 子项：机缘 ----
  {
    id: 'enlightenment',
    name: '悟道',
    layer: 'sub',
    status: 'done',
    desc: '机缘里加成高、概率低的好事：修为大进，下次突破成功率再加成，运消耗最大。',
    engine: 'modules/events/data.ts（INCIDENT_RESULTS.enlightenment）',
    web: 'events/incident.ts',
    incident: ['enlightenment'],
  },
  {
    id: 'goodLuck',
    name: '其余好事',
    layer: 'sub',
    status: 'done',
    desc: '修为、转运、功法感悟、疗伤、突破、实物、属性淬炼七种好事，按固定占比抽取。',
    engine: 'modules/events/data.ts（INCIDENT_RESULTS）',
    web: 'events/incident.ts',
    incident: ['exp', 'luck', 'technique', 'heal', 'breakthrough', 'item', 'attr'],
  },
  {
    id: 'turnLuck',
    name: '转运',
    layer: 'sub',
    status: 'done',
    desc: '其余好事里的一种：运 +10、不扣运，运已满时改成修为。运的另一个来源是修为晋升（小境界 +3、大境界 +10）；任务模块做好后任务完成也会加运。',
    engine: 'modules/events/data.ts（INCIDENT_RESULTS.luck）、game/luck.ts',
    web: 'events/incident.ts',
    incident: ['luck'],
  },
  {
    id: 'setback',
    name: '小挫折',
    layer: 'sub',
    status: 'done',
    desc: '机缘里的坏结果：修为稍损、误入歧路耽搁一年（固定 1 年，是否改为按寿元比例待定）。',
    engine: 'modules/events/data.ts（INCIDENT_RESULTS.expLoss、delay）',
    web: 'events/incident.ts',
    incident: ['expLoss', 'delay'],
  },

  // ---- 子项：历险 ----
  {
    id: 'treasure',
    name: '寻宝',
    layer: 'sub',
    status: 'placeholder',
    desc: '历险之一：山石间似有前人遗落之物。占位，玩法待定。',
    engine: 'EVENT_TABLE.encounter.adventure.treasure',
    web: 'events/placeholder.ts',
    path: ['encounter', 'adventure', 'treasure'],
  },
  {
    id: 'explore',
    name: '探险',
    layer: 'sub',
    status: 'placeholder',
    desc: '历险之一：人迹罕至的幽谷，雾气深处有异响。占位，玩法待定。',
    engine: 'EVENT_TABLE.encounter.adventure.explore',
    web: 'events/placeholder.ts',
    path: ['encounter', 'adventure', 'explore'],
  },
  {
    id: 'calamity',
    name: '天灾',
    layer: 'sub',
    status: 'placeholder',
    desc: '历险之一：风险与收益都可能极大，所以概率很低，且不可避开（直接执行，叙事先写预兆）。占位，玩法待定。',
    engine: 'EVENT_TABLE.encounter.adventure.calamity',
    web: 'events/placeholder.ts',
    path: ['encounter', 'adventure', 'calamity'],
  },

  // ---- 子项：交易一期 ----
  {
    id: 'merchant',
    name: '普通行商',
    layer: 'sub',
    status: 'done',
    desc: '交易里最常见的来人，买卖公道，可讨价还价。',
    engine: 'modules/trade/（tradeWhoOfContent）',
    web: 'trade/、events/trade.ts',
    path: ['trade', 'merchant'],
  },
  {
    id: 'bandit',
    name: '劫匪假扮',
    layer: 'sub',
    status: 'done',
    desc: '扮作行商的劫匪，事件卡标题不露馅；识破或撕破脸后走战斗。',
    engine: 'modules/trade/（tradeWhoOfContent）',
    web: 'trade/、events/trade.ts',
    path: ['trade', 'bandit'],
  },
  {
    id: 'mystic',
    name: '神秘商人',
    layer: 'sub',
    status: 'done',
    desc: '行商里的稀有来人，货物与定价和普通行商不同。',
    engine: 'modules/trade/（tradeWhoOfContent）',
    web: 'trade/、events/trade.ts',
    path: ['trade', 'mystic'],
  },

  // ---- 子项：交易二期（不在事件表里，没有概率） ----
  { id: 'market', name: '市集', layer: 'sub', status: 'done', desc: '地图上每片最低一级区域有一两处市集，一处一间铺子，同一年里货不变、跨年刷新，可讨价。', engine: 'modules/trade/market.ts、market-state.ts', web: 'trade/flow.ts、trade/TradePanel.tsx' },
  { id: 'acquaint', name: '熟人买卖', layer: 'sub', status: 'done', desc: '与已结识的人物买卖或置换，从交际的熟人相遇进入：钱或物 / 只能物两种结算，部分场次可讨价，不能抢夺。', engine: 'modules/trade/acquaintance.ts', web: 'trade/' },
  { id: 'ransom', name: '败敌赎命', layer: 'sub', status: 'done', desc: '游历战斗得胜后，修士类对手有 20% 出钱买命；收下放人成仇人，或斩杀；没收赎金时从修士身上搜得钱财。', engine: 'modules/trade/ransom.ts', web: 'trade/ransomFlow.ts、events/combat.ts' },
  { id: 'auction', name: '拍卖会', layer: 'sub', status: 'done', desc: '逛市集时 10% 遇上，每场三件，可寄拍一件，和来客竞价。', engine: 'modules/trade/auction.ts', web: 'trade/auctionFlow.ts、trade/AuctionPanel.tsx' },
  { id: 'ambush', name: '截杀', layer: 'sub', status: 'done', desc: '拍卖散场后，拍得东西的可能被落败的竞拍者拦路抢夺，走战斗或逃跑。', engine: 'modules/trade/auction.ts', web: 'trade/auctionFlow.ts' },

  // ---- 基础层 ----
  {
    id: 'realm',
    name: '境界 · 属性',
    layer: 'base',
    status: 'done',
    desc: '修为、战力、运、寿元。修为晋升加运。境界的眼界决定可见的地图层级（地图 ← 境界）；寿元决定游历上限和时间。',
    engine: 'modules/realm/（numbers.ts、attributes.ts）',
    web: 'panels/RealmPanel.tsx',
  },
  {
    id: 'time',
    name: '时间',
    layer: 'base',
    status: 'done',
    desc: '纪年与年龄，公共的时间推进（检查寿元与道境步时）。',
    engine: 'modules/time/',
    web: '顶栏状态（shell/TopBar.tsx）',
  },
  {
    id: 'item',
    name: '物品',
    layer: 'base',
    status: 'done',
    desc: '带小境界品级的物品：装备、丹药、材料等；属性加成计入战力。',
    engine: 'game/item.ts、items.ts、loot.ts',
    web: 'panels/InventoryPanel.tsx',
  },
  {
    id: 'technique',
    name: '功法',
    layer: 'base',
    status: 'done',
    desc: '参悟、挂载、修炼；属性加成计入战力，被动功法在战斗里触发。',
    engine: 'game/techniques.ts',
    web: 'panels/TechniquePanel.tsx',
  },
  {
    id: 'money',
    name: '货币',
    layer: 'base',
    status: 'done',
    desc: '钱包与定价：按境界分段的多种货币，只能向下兑换；物品估值按身家现算，改身家或估值规则会联动重新定价。',
    engine: 'modules/trade/money.ts',
    web: '交易面板、开发面板',
  },

  // ---- 支撑层 ----
  {
    id: 'ai',
    name: 'AI 层',
    layer: 'support',
    status: 'support',
    desc: 'LLM 接入、提示词、结构化输出校验与修复重试、去重缓存、按境界关联地域。所有 AI 内容都经过这一层。',
    engine: 'packages/llm/、modules/*/prompts/、game/recent.ts、map/origin.ts',
    web: 'llm/、prompts/files.ts、shell/AiLoading.tsx',
  },
  {
    id: 'save',
    name: '存档',
    layer: 'support',
    status: 'support',
    desc: 'localStorage 自动存档 + 本地文件存档；读档时 upgradeSavedGame 补齐旧存档字段。',
    engine: 'game/index.ts（upgradeSavedGame）',
    web: 'game/store.ts、game/fileSave.ts、apps/web/server/',
  },
  {
    id: 'ui',
    name: '界面 · 开发',
    layer: 'support',
    status: 'support',
    desc: '面板、事件卡、行动区的自由行动、开发模式、开发页（#/dev）、设置页、模块链图（#/modules）。',
    engine: 'modules/events/act.ts（自由行动）',
    web: 'shell/、act/、panels/、devmode/、dev/、settings/、modules-map/',
  },
]

export const LINKS: ModuleLink[] = [
  // ---- 流程：入口 → 事件表 → 各事件 → 子项 ----
  { source: 'travel', target: 'events', kind: 'flow', note: '每次游历 / 赶路先掷是否遇事，遇事则掷游历事件' },
  { source: 'events', target: 'fortune', kind: 'flow', note: '奇遇模块 → 机缘' },
  { source: 'events', target: 'adventure', kind: 'flow', note: '奇遇模块 → 历险' },
  { source: 'events', target: 'quest', kind: 'flow', note: '任务模块' },
  { source: 'events', target: 'sect', kind: 'flow', note: '宗门模块' },
  { source: 'events', target: 'trade1', kind: 'flow', note: '交易模块' },
  { source: 'events', target: 'combat', kind: 'flow', note: '战斗模块' },
  { source: 'events', target: 'social', kind: 'flow', note: '交际模块' },
  { source: 'fortune', target: 'enlightenment', kind: 'flow', note: '机缘内部结果' },
  { source: 'fortune', target: 'goodLuck', kind: 'flow', note: '机缘内部结果' },
  { source: 'fortune', target: 'setback', kind: 'flow', note: '机缘内部结果' },
  { source: 'goodLuck', target: 'turnLuck', kind: 'flow', note: '其余好事里的转运' },
  { source: 'adventure', target: 'treasure', kind: 'flow', note: '历险内容表' },
  { source: 'adventure', target: 'explore', kind: 'flow', note: '历险内容表' },
  { source: 'adventure', target: 'calamity', kind: 'flow', note: '历险内容表' },
  { source: 'trade1', target: 'merchant', kind: 'flow', note: '交易来人' },
  { source: 'trade1', target: 'bandit', kind: 'flow', note: '交易来人' },
  { source: 'trade1', target: 'mystic', kind: 'flow', note: '交易来人' },

  // ---- 交易二期的契机 ----
  { source: 'trade1', target: 'trade2', kind: 'flow', note: '交易二期在一期之上扩展契机' },
  { source: 'trade2', target: 'market', kind: 'flow', note: '二期契机' },
  { source: 'travel', target: 'market', kind: 'flow', note: '地图入口：站在市集所在的地点时逛市集，不耗时、不掷事件' },
  { source: 'market', target: 'auction', kind: 'flow', note: '逛市集时 10% 遇上拍卖会' },
  { source: 'auction', target: 'ambush', kind: 'flow', note: '拍卖散场后，拍得东西的可能遭截杀' },
  { source: 'ambush', target: 'combat', kind: 'flow', note: '截杀走战斗或逃跑' },
  { source: 'combat', target: 'ransom', kind: 'flow', note: '游历战斗得胜后，修士类对手 20% 买命' },
  { source: 'trade1', target: 'acquaint', kind: 'flow', note: '熟人买卖' },

  // ---- 影响：按 docs/modules.md「模块之间的影响」 ----
  { source: 'travel', target: 'time', kind: 'effect', note: '游历花时间' },
  { source: 'travel', target: 'realm', kind: 'effect', note: '保底修为；游历上限按寿元 2%' },
  { source: 'travel', target: 'technique', kind: 'effect', note: '修炼挂载的功法' },
  { source: 'fortune', target: 'realm', kind: 'effect', note: '修为、突破加成、战力；扣运，「转运」加运' },
  { source: 'fortune', target: 'item', kind: 'effect', note: '拾得物品' },
  { source: 'fortune', target: 'technique', kind: 'effect', note: '功法感悟' },
  { source: 'social', target: 'combat', kind: 'effect', note: '相助 / 落井下石 / 挑衅 / 偷袭走战斗；同行者并肩作战' },
  { source: 'social', target: 'acquaint', kind: 'effect', note: '熟人相遇进入买卖与置换' },
  { source: 'social', target: 'item', kind: 'effect', note: '熟人赠与；主角赠礼' },
  { source: 'social', target: 'realm', kind: 'effect', note: '论道得修为；绕开挑衅扣运' },
  { source: 'trade1', target: 'social', kind: 'effect', note: '被抢后放走的行商成仇人' },
  { source: 'combat', target: 'realm', kind: 'effect', note: '战力定胜率、修为奖惩；逃跑扣运' },
  { source: 'combat', target: 'item', kind: 'effect', note: '战利品；法宝触发' },
  { source: 'combat', target: 'time', kind: 'effect', note: '养伤花时间' },
  { source: 'combat', target: 'money', kind: 'effect', note: '得胜后从修士身上搜得钱财' },
  { source: 'item', target: 'money', kind: 'effect', note: '拆解得钱' },
  { source: 'trade1', target: 'money', kind: 'effect', note: '钱包结算' },
  { source: 'trade1', target: 'item', kind: 'effect', note: '买卖与估值' },
  { source: 'trade1', target: 'combat', kind: 'effect', note: '抢夺、劫匪走战斗' },
  { source: 'realm', target: 'time', kind: 'effect', note: '寿元' },
  { source: 'item', target: 'realm', kind: 'effect', note: '属性加成计入战力' },
  { source: 'technique', target: 'realm', kind: 'effect', note: '属性加成计入战力' },
  // 支撑层：所有 AI 内容经过 AI 层；事件卡在界面里渲染；存档由界面触发
  { source: 'events', target: 'ai', kind: 'effect', note: '所有事件的 AI 内容（提示词、去重缓存）' },
  { source: 'travel', target: 'ai', kind: 'effect', note: '按境界关联地域、地名与描述' },
  { source: 'events', target: 'ui', kind: 'effect', note: '事件卡在界面渲染' },
  { source: 'ui', target: 'save', kind: 'effect', note: '存档读写入口' },
]

// ---- 概率换算（纯函数，不依赖浏览器；单测在 data.test.ts） ----

/** 某事件表路径的每次游历概率：遇事概率 × 模块概率 × 逐层「权重 / 本层权重合计」。路径不存在返回 null（不看 available，按运大于 0 算） */
export function pathProbability(path: readonly string[]): number | null {
  const [type, ...rest] = path
  if (!(EVENT_TYPES as readonly string[]).includes(type ?? '')) return null
  const mod = EVENT_TABLE[type as EventType]
  let p = travelEventChance() * mod.chance
  let list: readonly EventContentDef[] = mod.contents
  for (const id of rest) {
    const total = list.reduce((s, c) => s + (c.weight > 0 ? c.weight : 0), 0)
    const hit = list.find((c) => c.id === id)
    if (!hit || total <= 0 || hit.weight <= 0) return null
    p *= hit.weight / total
    list = hit.contents ?? []
  }
  return p
}

/** 节点的概率说明：没有概率的节点返回 null */
export function nodeProbability(node: ModuleNode): { value: number; label: string } | null {
  if (node.meet) return { value: travelEventChance(), label: '遇事概率' }
  if (node.incident) {
    const fortune = pathProbability(['encounter', 'fortune'])
    if (fortune === null) return null
    const share = node.incident.reduce((s, k) => s + INCIDENT_RESULTS[k].weight, 0)
    const total = Object.values(INCIDENT_RESULTS).reduce((s, d) => s + d.weight, 0)
    return { value: (fortune * share) / total, label: '每次游历概率' }
  }
  if (node.path) {
    const value = pathProbability(node.path)
    return value === null ? null : { value, label: '每次游历概率' }
  }
  return null
}

/** 概率显示成百分数，保留两位小数，如「14.40%」 */
export const formatPercent = (value: number): string => `${(value * 100).toFixed(2)}%`

export const NODE_BY_ID: ReadonlyMap<string, ModuleNode> = new Map(NODES.map((n) => [n.id, n]))
