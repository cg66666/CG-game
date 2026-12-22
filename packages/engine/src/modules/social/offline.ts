// 交际的离线词池（AI 超时或没配置时用）【Claude 起草，作者可改】。只放文字，不放规则和数值。
// 文案里的 {ta} 换成「他 / 她」，{name} 换成对方姓名，{title} 换成对方身份。所有文字不含数字；指代交手的另一方只写「对手」「那人」。
import type { FeudLines, FightLines, MeetRating } from './types'

export const MALE_NAMES = [
  '周大山', '陈守义', '刘三河', '赵长根', '王有田', '李茂生', '张石头', '孙广福', '吴青松', '郑怀安', '冯远舟', '沈默言',
  '韩铁柱', '杨知秋', '朱文渊', '许临风', '何清和', '吕承业', '曹望北', '徐长庚', '高云帆', '林见深', '宋平川', '唐守拙',
] as const

export const FEMALE_NAMES = [
  '周秀英', '陈小满', '刘春杏', '赵阿梨', '王月娥', '李青禾', '张巧云', '孙兰芝', '吴采薇', '郑素心', '冯晚晴', '沈知微',
  '韩秋娘', '杨半夏', '朱玉簪', '许清漪', '何以宁', '吕南烟', '曹望舒', '徐静姝', '高云岫', '林挽舟', '宋听雨', '唐照雪',
] as const

export interface OfflineTier {
  /** 本档最高的大境界序号 */
  maxOrder: number
  titles: readonly string[]
  looks: readonly string[]
  abilities: readonly string[]
  /** [具体小场景, 景物意象] */
  scenes: readonly (readonly [string, string])[]
}

export const OFFLINE_TIERS: readonly OfflineTier[] = [
  {
    // 凡俗人物
    maxOrder: 1,
    titles: ['青石镖局的趟子手', '进山采药的药农', '带着猎犬的猎户', '走村串乡的铁匠', '武馆出来的拳师', '替商队带路的脚夫', '山下庙里的俗家弟子'],
    looks: [
      '{ta}一身粗布短打，裤脚还沾着泥点',
      '{ta}手掌宽厚，虎口结着老茧',
      '{ta}背着一只旧藤箱，走路带风',
      '{ta}晒得黝黑，腰间别着个豁口的水葫芦',
      '{ta}衣裳洗得发白，却收拾得干净利落',
    ],
    abilities: ['扎实的长拳', '使得顺手的朴刀', '一手掷石打鸟的准头', '裹着铁皮的哨棒', '贴身缠斗的摔跤功夫', '山里练出的腿脚'],
    scenes: [
      ['村口老槐树下', '蝉声'],
      ['渡口石阶旁', '夕照'],
      ['山道茶棚里', '热气'],
      ['镇外土地庙前', '纸灰轻扬'],
      ['田埂尽头', '稻浪'],
    ],
  },
  {
    // 初入仙门：星辰、日月、天人
    maxOrder: 4,
    titles: ['云游的散修', '小宗门的外门弟子', '替坊市看场的护法', '采炼灵草的药师', '世家出来历练的子弟', '摆摊画符的符师', '守着灵田的灵农'],
    looks: [
      '{ta}道袍半旧，袖口绣着褪色的云纹',
      '{ta}背负一口长剑，剑穗随风轻摆',
      '{ta}腰间挂着几只鼓囊囊的布袋，药香隐隐',
      '{ta}眉目清朗，足下离地寸许，衣角不沾尘',
      '{ta}指尖还残着朱砂，像是刚画完符',
    ],
    abilities: ['凝霜成刃的寒法', '御风而行的身法', '袖中连发的火符', '一口祭炼多年的飞剑', '遁入地下的土遁术', '缠人手脚的青藤术'],
    scenes: [
      ['坊市牌楼下', '灯影摇曳'],
      ['灵泉石畔', '薄雾'],
      ['崖边古松下', '云起'],
      ['荒废丹房外', '药香残留'],
      ['飞瀑侧的栈道', '水汽如虹'],
    ],
  },
  {
    // 大修士：融天、化天、通天、踏天
    maxOrder: 8,
    titles: ['星舟上的客卿', '大宗门的执事长老', '镇守一方郡府的供奉', '独来独往的老祖', '游历天外的剑修', '掌管灵脉的山主', '为圣地传讯的使者'],
    looks: [
      '{ta}周身气机内敛，立处风声都低了几分',
      '{ta}衣袍上流转着暗纹，细看竟似山河走势',
      '{ta}脚下云气自聚，身后隐有雷光游走',
      '{ta}神色淡然，目光却像能望到千里之外',
      '{ta}负手立于半空，衣袂不动如铁铸',
    ],
    abilities: ['引天地之力压顶的掌法', '化虚为实的剑域', '号令风雷的法印', '重塑血肉的不灭体', '神念凝成的无形锋刃', '搬山填壑的大神通'],
    scenes: [
      ['星舟舷侧', '罡风猎猎'],
      ['天渊断崖上', '雷云低垂'],
      ['悬空古殿前', '钟声悠远'],
      ['云海孤峰顶', '长虹贯日'],
      ['废弃传送阵旁', '残光流转'],
    ],
  },
  {
    // 更高的存在：苍穹及以上
    maxOrder: Number.POSITIVE_INFINITY,
    titles: ['坐镇星域的尊者', '独守古界门户的守墓人', '行走诸界的讲道者', '某方小世界的主人', '自太古沉睡中醒来的老修', '执掌星河古道的道君'],
    looks: [
      '{ta}看着与常人无异，身侧的星光却绕{ta}而行',
      '{ta}眼底似有星辰生灭，一念之间便沉静下去',
      '{ta}赤足踏在虚空，每一步都生出细微的涟漪',
      '{ta}一袭素衣，周遭的岁月仿佛流得格外缓慢',
      '{ta}身后隐现万象虚影，开口前先归于寂静',
    ],
    abilities: ['衍化一方小世界的神通', '拨动因果的指法', '以本源刻纹的无瑕肉身', '倒转光阴的秘术', '一念成阵的道则', '手摘星辰的伟力'],
    scenes: [
      ['星河古道旁', '万星如沙'],
      ['虚空壁垒下', '混光流转'],
      ['古界碑林间', '苍凉'],
      ['陨星堆成的高台', '寒辉'],
      ['诸天裂隙边', '紫气东来'],
    ],
  },
]

export const PERSONALITIES: readonly string[] = [
  '话不多，做事踏实',
  '爽快热心，藏不住话',
  '谨慎多疑，凡事先看三分',
  '面冷心软，嘴上不饶人',
  '随和爱笑，喜欢打听见闻',
  '认死理，重承诺',
  '洒脱散漫，不拘小节',
  '彬彬有礼，心里自有分寸',
]

export const PASS_NARRATIONS: readonly string[] = [
  '迎面走来一位{title}，彼此瞥了一眼，各自赶路，谁也没有开口。',
  '你与一位{title}擦肩而过，{ta}似在想着心事，转眼便走远了。',
  '路旁歇脚的{title}抬头看了看你，又低下头去，你也没有停步。',
  '一位{title}从你身侧匆匆掠过，只留下一阵衣角带起的风。',
]

export const NOD_NARRATIONS: readonly string[] = [
  '你与一位{title}在此歇脚，说了几句路上的见闻，{ta}临别时向你拱手，报了姓名。',
  '一位{title}向你问路，你据实相告，{ta}笑着道谢，说日后有缘再会。',
  '天色忽变，你和一位{title}避在一处，闲谈半晌，雨歇时彼此点头作别。',
  '一位{title}的行囊散了口，你帮着收拾了几样，{ta}连声道谢，记下了你的模样。',
]

export interface OfflineChoice {
  personality: string
  narration: string
  prompt: string
  clue: string
  options: readonly { text: string; rating: MeetRating; reason: string }[]
  reactions: { top: string; mid: string; low: string; bad: string }
}

export const OFFLINE_CHOICES: readonly OfflineChoice[] = [
  {
    personality: '谨慎多疑，凡事先看三分',
    narration: '一位{title}正在路旁打尖，见你走近，不动声色地把行囊挪到了身后。',
    prompt: '{ta}打量着你，手一直没离开随身的家伙。',
    clue: '{ta}选的位置背靠石壁，能同时看见来路和去路，听见脚步声便先停了口。',
    options: [
      { text: '在几步开外坐下，自顾自歇脚，等{ta}开口', rating: 4, reason: '对方处处防备，不逼近才能让{ta}放下心来' },
      { text: '报上来历，说明只是路过', rating: 3, reason: '坦白来意能解些疑虑，只是空口无凭' },
      { text: '热络地上前寒暄', rating: 2, reason: '太过亲近反而惹人起疑' },
      { text: '绕到{ta}身后看看行囊里是什么', rating: 1, reason: '正犯了对方最大的忌讳' },
    ],
    reactions: {
      top: '过了半晌，{ta}往旁边让了让，递来水囊，话匣子慢慢打开了。',
      mid: '{ta}点了点头，戒备稍缓，与你说了几句闲话。',
      low: '{ta}含糊应了两声，收拾行囊，并不想多谈。',
      bad: '{ta}霍然起身，冷冷盯了你一眼，头也不回地走了。',
    },
  },
  {
    personality: '爽快热心，藏不住话',
    narration: '一位{title}正对着摔坏的担子发愁，见了你便高声招呼。',
    prompt: '{ta}拍着大腿抱怨路难走，眼睛直往你这边瞟。',
    clue: '不等人问，{ta}已把从哪里来、要往哪里去说了个遍，还硬塞给路边孩童半块干粮。',
    options: [
      { text: '挽起袖子帮{ta}收拾担子', rating: 4, reason: '热心人最看重肯搭把手的' },
      { text: '陪{ta}坐下，听{ta}把话说完', rating: 3, reason: '爱说的人喜欢有人听' },
      { text: '指点一条好走的路，随即告辞', rating: 2, reason: '帮了忙却显得疏远' },
      { text: '劝{ta}少说两句，出门在外当心祸从口出', rating: 1, reason: '当面泼冷水，扫了对方的兴' },
    ],
    reactions: {
      top: '{ta}哈哈大笑，非要与你结伴走上一程，连姓名家世都说了。',
      mid: '{ta}说得尽兴，临走时再三邀你改日一聚。',
      low: '{ta}道了声谢，望着你走远，有些意犹未尽。',
      bad: '{ta}脸色一沉，嘟囔着好心当作驴肝肺，扭头不再理你。',
    },
  },
  {
    personality: '认死理，重承诺',
    narration: '一位{title}在岔路口来回踱步，像是在等什么人。',
    prompt: '{ta}向你打听可曾见过一个约好在此碰头的人。',
    clue: '{ta}脚边的尘土被踩得发亮，天色已晚，却半步也不肯离开约定的地方。',
    options: [
      { text: '替{ta}去前头岔路寻一寻，再回来告知', rating: 4, reason: '让对方既能守约，又能得到消息' },
      { text: '陪{ta}一起在此等上一阵', rating: 3, reason: '体谅守约之心，只是帮不上实处' },
      { text: '如实说没见过，祝{ta}早些等到', rating: 2, reason: '礼数周全，却没放在心上' },
      { text: '劝{ta}别等了，那人多半早忘了', rating: 1, reason: '轻看承诺，正戳在对方心上' },
    ],
    reactions: {
      top: '{ta}郑重向你一揖，说这份情记下了，请教了你的名号。',
      mid: '{ta}神色和缓，与你聊起了约定的来由。',
      low: '{ta}点点头，目光又落回来路上。',
      bad: '{ta}沉下脸来，说不劳费心，背过身去。',
    },
  },
  {
    personality: '面冷心软，嘴上不饶人',
    narration: '一位{title}挡在窄道中间歇息，见你过来，皱起了眉头。',
    prompt: '{ta}嫌你脚步太响，没好气地数落了一句。',
    clue: '嘴上说着嫌烦，{ta}却早已把身子让开，还用脚拨走了路当中一块松动的石头。',
    options: [
      { text: '笑着道谢，说幸亏挪开了那块石头', rating: 4, reason: '看破对方的好意，又不让{ta}难堪' },
      { text: '赔个不是，放轻脚步走过', rating: 3, reason: '顺着话头，不起冲突' },
      { text: '装作没听见，径直走过', rating: 2, reason: '无功无过，也就没了下文' },
      { text: '回敬一句，问这路是不是{ta}家的', rating: 1, reason: '针锋相对，把嘴硬当成了恶意' },
    ],
    reactions: {
      top: '{ta}哼了一声，耳根却有些发红，丢给你一包干粮，问起你要去哪里。',
      mid: '{ta}摆摆手叫你别在意，顺口提点了前路的险处。',
      low: '{ta}看也没看你，任你走了过去。',
      bad: '{ta}冷笑一声，堵住道口与你僵了半天，不欢而散。',
    },
  },
  {
    personality: '随和爱笑，喜欢打听见闻',
    narration: '一位{title}坐在树荫下，笑眯眯地向过路人招手。',
    prompt: '{ta}问你这一路可遇着什么新鲜事。',
    clue: '{ta}身边摊着一本写满字的旧册子，听人说话时笔尖一直悬着。',
    options: [
      { text: '细讲一桩亲眼见过的奇事', rating: 4, reason: '对方在收集见闻，亲历之事最合心意' },
      { text: '反过来请{ta}说说记下了些什么', rating: 3, reason: '投其所好，可惜没给出新东西' },
      { text: '随口说些听来的传言应付', rating: 2, reason: '传言多半早被记过了' },
      { text: '伸手把册子拿过来翻看', rating: 1, reason: '随和的人也不容旁人乱动心爱之物' },
    ],
    reactions: {
      top: '{ta}听得眉飞色舞，记了满满一页，引你为难得的谈伴。',
      mid: '{ta}乐呵呵地翻给你看了几则，聊得颇为投缘。',
      low: '{ta}笑着点头，笔却始终没有落下。',
      bad: '{ta}收起笑容，合上册子起身走开。',
    },
  },
  {
    personality: '洒脱散漫，不拘小节',
    narration: '一位{title}枕着行囊躺在路边，拎着酒壶朝你晃了晃。',
    prompt: '{ta}问你敢不敢坐下喝上一口。',
    clue: '{ta}衣带松散，酒壶口豁了也不换，说起旁人的繁文缛节便直摇头。',
    options: [
      { text: '席地坐下，接过酒壶就喝', rating: 4, reason: '洒脱之人最喜欢不见外的' },
      { text: '坐下来，拿出自己的干粮分食', rating: 3, reason: '有来有往，只是稍显周到' },
      { text: '郑重行礼，推说不敢叨扰', rating: 2, reason: '礼数过重，正是对方不耐烦的' },
      { text: '劝{ta}少饮，修行之人当自持', rating: 1, reason: '说教最惹散漫之人厌烦' },
    ],
    reactions: {
      top: '{ta}拍地叫好，与你从天南聊到地北，非要认下你这个酒友。',
      mid: '{ta}掰了块干粮嚼着，和你闲扯了许久。',
      low: '{ta}打个哈欠，翻过身去接着躺。',
      bad: '{ta}把酒壶一收，嫌你扫兴，起身晃晃悠悠地走了。',
    },
  },
]

export interface OfflineFight {
  narration: string
  lines: Omit<FightLines, 'watch'> & { watch: { win: string; lose: string } }
}

export const OFFLINE_FIGHTS: readonly OfflineFight[] = [
  {
    narration: '前方劲风呼啸，一位{title}正与人斗在一处，招招都不留情。{ta}一面招架，一面朝你这边望了一眼。',
    lines: {
      helpWin: '你与{ta}前后夹击，对手见势不妙，败退而走。{ta}喘匀了气，向你深深一揖，报上姓名。',
      helpFail: '对手攻势太猛，你们只得各寻退路。临分开时，{ta}仍高声道了一句多谢。',
      watch: {
        win: '你隐在一旁静观，{ta}卖了个破绽，反手将对手逼退，收势之后匆匆离去。',
        lose: '你隐在一旁静观，{ta}渐渐招架不住，虚晃一招负伤逃走了。',
      },
      betray: '你看准空当，忽然出手直取{ta}的后心，{ta}惊怒回身。',
      betrayWin: '{ta}终于支撑不住，跌坐在地，恨恨地望着你。',
      betrayFail: '{ta}拼着受伤冲开一条路，回头记下了你的模样，恨声远去。',
      kill: '你下了杀手，{ta}再也没能起来。',
      spare: '你收了手。{ta}一言不发，踉跄着走远，眼里的恨意却没有消。',
    },
  },
  {
    narration: '喝骂声自林后传来。一位{title}背靠断石，正独力抵挡来犯之人，气息已有些急促。',
    lines: {
      helpWin: '你挺身抢上，与{ta}并肩将对手击退。{ta}抹了把汗，笑着请教你的名号。',
      helpFail: '对手实在棘手，你掩着{ta}且战且退，到了开阔处各自脱身。{ta}远远向你抱了抱拳。',
      watch: {
        win: '你按兵不动，只见{ta}咬牙撑过一轮猛攻，抓住时机将对手打退，随后提气走了。',
        lose: '你按兵不动，只见{ta}脚下一乱，挨了重重一击，拖着伤身狼狈逃开。',
      },
      betray: '你从断石后掠出，不帮{ta}解围，反倒向{ta}下了手。',
      betrayWin: '{ta}前后受敌，气力耗尽，颓然倒地。',
      betrayFail: '{ta}竟从夹攻里闪了出去，临走时冷冷丢下一句：这笔账记下了。',
      kill: '你没有给{ta}开口的机会，了结了这场恩怨。',
      spare: '你侧身让开去路。{ta}盯着你看了许久，才捂着伤处离开。',
    },
  },
]

/** 重逢的开场：按好感正负、境界有没有进展分四类 */
export const REUNION_NARRATIONS: Record<'friendly' | 'hostile', Record<'progressed' | 'same', readonly string[]>> = {
  friendly: {
    progressed: [
      '{name}远远认出了你，快步迎上来。{ta}气息比从前沉厚了许多，笑着邀你坐下叙旧。',
      '故人相逢，{name}喜形于色。你看得出{ta}修为又进了一层，言谈间也多了几分从容。',
    ],
    same: [
      '{name}一眼瞧见你，连声唤你过去。{ta}模样没有大变，拉着你说起分别后的琐事。',
      '你又遇见了{name}。{ta}拱手笑道别来无恙，与你寻了处清静地方闲话。',
    ],
  },
  hostile: {
    progressed: [
      '{name}认出了你，脚步一顿。{ta}气势远胜从前，冷冷打量你半晌，才不咸不淡地开了口。',
      '冤家路窄，{name}就在前头。{ta}修为精进，看你的眼神里旧怨未消，勉强与你说了几句。',
    ],
    same: [
      '{name}见是你，脸色顿时冷了下来。{ta}看着与当年差不多，话里话外仍带着刺。',
      '你与{name}狭路相逢。{ta}哼了一声，没有走开，只拿往事敲打了你几句。',
    ],
  },
}

export const REUNION_CHANGES: Record<'progressed' | 'same', readonly string[]> = {
  progressed: ['这些年{ta}闭关苦修，终于更进一步', '{ta}说曾遇上一场机缘，修为长进不少', '{ta}四处历练，几经生死后有所突破'],
  same: ['这些年{ta}四处奔走，修为仍停在原处', '{ta}忙于俗务，日子过得平平淡淡', '{ta}说瓶颈难破，正在寻访门路'],
}

export const DISCUSS_NARRATIONS: readonly string[] = [
  '{name}邀你对坐论道。{ta}将这些年的体悟细细道来，你听到紧要处，只觉心头豁然开朗。',
  '你与{name}寻了处清静地方，彼此印证修行心得。一番长谈下来，你对脚下的路看得更清了。',
  '{name}见你便笑，说正有一处关隘想与人参详。两人越谈越深，不觉天色已换，各有所得。',
]

export const GIFT_NARRATIONS: readonly string[] = [
  '{name}寒暄几句，取出{item}塞到你手中，说是特意替你留着的。',
  '临别时{name}叫住你，将{item}递了过来。{ta}说放在自己手里也是闲着，不许你推辞。',
  '{name}从行囊里翻出{item}，笑说故人相见，总不能让你空手而回。',
]

/** 赠物的名字（离线用），按类别分；描述由 texts.ts 按效果补 */
export const GIFT_NAMES: Record<'consumable' | 'artifact' | 'technique', readonly { name: string; kind: string }[]> = {
  consumable: [
    { name: '青瓶丹', kind: '丹药' },
    { name: '温脉散', kind: '药散' },
    { name: '凝露丸', kind: '丹药' },
    { name: '赤须果', kind: '灵果' },
  ],
  artifact: [
    { name: '旧铜佩', kind: '佩饰' },
    { name: '云纹护腕', kind: '护具' },
    { name: '守心玉', kind: '玉佩' },
    { name: '乌木短尺', kind: '器物' },
  ],
  technique: [
    { name: '归息诀残卷', kind: '功法' },
    { name: '听风手记', kind: '功法' },
    { name: '抱元图', kind: '功法' },
    { name: '回环剑谱', kind: '剑谱' },
  ],
}

/** 熟人正与人交战：按关系分三类。watch 按胜负和生死分三种 */
export interface OfflineClash {
  narration: string
  lines: Omit<FightLines, 'watch'> & { watch: { win: string; lose: string; death: string } }
}

const CLASH_SHARED = {
  watch: {
    win: '你隐在一旁静观，{name}卖了个破绽，反手将对手逼退，收势之后匆匆离去。',
    lose: '你隐在一旁静观，{name}渐渐招架不住，虚晃一招负伤逃走了。',
    death: '你隐在一旁静观，{name}一招失手，被对手击中要害，当场身亡。',
  },
  betray: '你看准空当，忽然出手直取{name}的后心，{ta}惊怒回身。',
  betrayWin: '{ta}终于支撑不住，跌坐在地，死死盯着你。',
  betrayFail: '{ta}拼着受伤冲开一条路，回头深深看了你一眼，恨声远去。',
  kill: '你下了杀手，{name}再也没能起来。',
  spare: '你收了手。{name}一言不发，踉跄着走远，眼里的恨意却没有消。',
} as const

export const OFFLINE_CLASHES: Record<'friend' | 'plain' | 'foe', OfflineClash> = {
  friend: {
    narration: '前方劲风呼啸，你定睛一看，被对手缠住的正是{name}。{ta}瞥见是你，眼中一亮。',
    lines: {
      ...CLASH_SHARED,
      helpWin: '你与{name}前后夹击，对手败退而走。{ta}长舒一口气，拍着你的肩道还是你靠得住。',
      helpFail: '对手攻势太猛，你们只得各寻退路。临分开时，{name}仍高声叫你保重。',
    },
  },
  plain: {
    narration: '喝骂声自前方传来，独力招架来敌的竟是{name}。{ta}也认出了你，却腾不出手招呼。',
    lines: {
      ...CLASH_SHARED,
      helpWin: '你挺身抢上，与{name}并肩将对手击退。{ta}抹了把汗，郑重向你道谢。',
      helpFail: '对手实在棘手，你掩着{name}且战且退，到了开阔处各自脱身。{ta}远远向你抱了抱拳。',
    },
  },
  foe: {
    narration: '前方有人斗法，被逼得节节后退的正是与你结怨的{name}。{ta}看见你，脸色顿时难看起来。',
    lines: {
      ...CLASH_SHARED,
      helpWin: '你出手逼退对手。{name}愣在原地，半晌才别过脸去，硬邦邦地挤出一声多谢。',
      helpFail: '你出手搅乱战局，两人各自脱身。{name}回头看你，神色错愕，到底没说出话来。',
    },
  },
}

export interface OfflineFeud {
  narration: string
  lines: FeudLines
}

const FEUD_LINES: FeudLines = {
  win: '{name}终于支撑不住，跌坐在地，抬眼望着你，等你发落。',
  lose: '你败下阵来。{name}出了口恶气，冷笑几声，扬长而去。',
  escape: '你虚晃一招抽身而走，将{name}的喝骂声远远抛在身后。',
  kill: '你下了杀手，这段恩怨就此了结。',
  spare: '你收了手。{name}神色复杂地看了你许久，转身离去。',
}

export const OFFLINE_FEUDS: Record<'provoke' | 'ambush', readonly OfflineFeud[]> = {
  provoke: [
    { narration: '{name}横身拦在路中，冷笑着提起旧事。{ta}说这笔账今日该算一算了。', lines: FEUD_LINES },
    { narration: '一道熟悉的声音叫住了你。{name}扬着下巴走近，话里句句带刺，分明是要逼你动手。', lines: FEUD_LINES },
  ],
  ambush: [
    { narration: '背后劲风骤起，你侧身避开要害，只见{name}自暗处扑出，眼中满是恨意。', lines: FEUD_LINES },
    { narration: '四下忽然静得异样。{name}从藏身处杀出，{ta}显然已在此等候多时。', lines: FEUD_LINES },
  ],
}
