// 机缘（奇遇的一种内容，非交互）：结果已由引擎定好（修为、突破加成等已经应用），这里用 incident.md 流式写一段经历。
// LLM 没配置或调用失败时跳过叙事，只保留汇总事件，不报错。
// 去重缓存：起名时避开最近的物品名（itemSchemaAvoiding），叙事第一行是「场景：小场景｜意象」（parseSceneHeader 取出后从显示文字里去掉），写进环境缓存。
import {
  incidentItemVars,
  incidentNarrateVars,
  itemSchemaAvoiding,
  parsePrompt,
  parseSceneHeader,
  rememberRecent,
  renderPrompt,
  sceneEntry,
  type Incident,
  type ItemData,
} from '@cg-game/engine'
import { useGameStore } from '../game/store'
import { checkReady, getLlmClient } from '../llm'
import { promptFiles } from '../prompts/files'

/**
 * 实物结果：让 AI 为代码定好的物品骨架（品级、类别、效果）起名并描述（incident-item.md，结构化输出 itemSchema，名字不能和最近的物品重名）。
 * LLM 没配置或失败返回 null，调用方用 fallbackItemData 的占位名，物品照样进行囊。物品名由调用方写进去重缓存。
 */
export async function nameIncidentItem(incident: Incident): Promise<ItemData | null> {
  try {
    const file = promptFiles.find((f) => f.moduleDir === 'events' && f.name === 'incident-item.md')
    if (!file) return null
    const { meta, body } = parsePrompt(file.source)
    const tier = meta.model ?? 'fast'
    if (checkReady(tier)) return null
    const game = useGameStore.getState().game
    const { text, missing } = renderPrompt(body, incidentItemVars(incident, game))
    if (missing.length > 0) return null
    const r = await getLlmClient().generateObject({
      tier,
      temperature: meta.temperature,
      label: 'events:incident-item',
      messages: [{ role: 'user', content: text }],
      schema: itemSchemaAvoiding(game.recent?.items),
    })
    return r.object
  } catch {
    return null
  }
}

/**
 * 流式写一段经历，追加成一条 narration 条目（边生成边更新）；失败时静默跳过（已经写出的部分保留）。
 * 模型先输出一行「场景：小场景｜意象」：等这一行收齐再开始显示，显示的文字去掉这一行；取到的场景写进环境缓存。
 * previous 是这一趟前面已经写过的小事经历（每条一件），拼进提示词让 AI 别写雷同；返回写出的正文，没写成返回空字符串。
 */
export async function narrateIncident(incident: Incident, seed: string, previous: readonly string[] = []): Promise<string> {
  const st = () => useGameStore.getState()
  try {
    const file = promptFiles.find((f) => f.moduleDir === 'events' && f.name === 'incident.md')
    if (!file) return ''
    const { meta, body } = parsePrompt(file.source)
    const tier = meta.model ?? 'fast'
    if (checkReady(tier)) return ''
    const { text, missing } = renderPrompt(body, incidentNarrateVars(incident, st().game, previous))
    if (missing.length > 0) return ''
    let id: string | null = null
    let acc = ''
    const show = (done: boolean) => {
      if (st().game.seed !== seed) return
      const p = parseSceneHeader(acc, done)
      if (!p.ready || (p.body === '' && id === null)) return
      if (id === null) id = st().appendEntry('narration', p.body)
      else st().updateEntry(id, p.body)
    }
    await getLlmClient().streamText({
      tier,
      temperature: meta.temperature,
      label: 'events:incident',
      messages: [{ role: 'user', content: text }],
      onDelta: (d) => {
        acc += d
        show(false)
      },
    })
    const final = parseSceneHeader(acc.trim(), true)
    show(true)
    if (st().game.seed === seed && final.header) {
      st().setGame(rememberRecent(st().game, { scenes: [sceneEntry(final.header.scene, final.header.mood)] }))
    }
    return final.body.trim()
  } catch {
    /* 没写成就算了，汇总事件照样会追加 */
    return ''
  }
}
