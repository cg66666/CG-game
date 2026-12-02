// 游历中的非交互小事件：结果已由引擎定好（修为、突破加成等已经应用），这里用 incident.md 流式写一段经历。
// LLM 没配置或调用失败时跳过叙事，只保留汇总事件，不报错。
import { incidentItemVars, itemSchema, parsePrompt, renderPrompt, type Incident, type ItemData } from '@cg-game/engine'
import { useGameStore } from '../game/store'
import { checkReady, getLlmClient } from '../llm'
import { promptFiles } from '../prompts/files'

/**
 * 实物结果：让 AI 为代码定好的物品骨架（品级、类别、效果）起名并描述（incident-item.md，结构化输出 itemSchema）。
 * LLM 没配置或失败返回 null，调用方用 fallbackItemData 的占位名，物品照样进行囊。
 */
export async function nameIncidentItem(incident: Incident): Promise<ItemData | null> {
  try {
    const file = promptFiles.find((f) => f.moduleDir === 'events' && f.name === 'incident-item.md')
    if (!file) return null
    const { meta, body } = parsePrompt(file.source)
    const tier = meta.model ?? 'fast'
    if (checkReady(tier)) return null
    const { text, missing } = renderPrompt(body, incidentItemVars(incident))
    if (missing.length > 0) return null
    const r = await getLlmClient().generateObject({
      tier,
      temperature: meta.temperature,
      label: 'events:incident-item',
      messages: [{ role: 'user', content: text }],
      schema: itemSchema,
    })
    return r.object
  } catch {
    return null
  }
}

/**
 * 流式写一段经历，追加成一条 narration 条目（边生成边更新）；失败时静默跳过（已经写出的部分保留）。
 * previous 是这一趟前面已经写过的小事经历（每条一件），拼进提示词让 AI 别写雷同；返回写出的文字，没写成返回空字符串。
 */
export async function narrateIncident(incident: Incident, seed: string, previous: readonly string[] = []): Promise<string> {
  const st = () => useGameStore.getState()
  try {
    const file = promptFiles.find((f) => f.moduleDir === 'events' && f.name === 'incident.md')
    if (!file) return ''
    const { meta, body } = parsePrompt(file.source)
    const tier = meta.model ?? 'fast'
    if (checkReady(tier)) return ''
    const { text, missing } = renderPrompt(body, {
      playerRealm: incident.playerRealm,
      place: incident.place.name,
      terrain: incident.place.terrain,
      placeDescription: incident.place.description,
      outcome: incident.outcome,
      outcomeKind: incident.outcomeKind,
      previous: previous.length > 0 ? previous.map((t) => `- ${t.replace(/\s+/g, ' ')}`).join('\n') : '（无）',
    })
    if (missing.length > 0) return ''
    let id: string | null = null
    let acc = ''
    await getLlmClient().streamText({
      tier,
      temperature: meta.temperature,
      label: 'events:incident',
      messages: [{ role: 'user', content: text }],
      onDelta: (d) => {
        acc += d
        if (st().game.seed !== seed) return
        if (id === null) id = st().appendEntry('narration', acc)
        else st().updateEntry(id, acc)
      },
    })
    return acc.trim()
  } catch {
    /* 没写成就算了，汇总事件照样会追加 */
    return ''
  }
}
