---
description: 游历小事件里得到的物品：品级、类别、效果由代码定好，AI 起名并描述（Claude 起草，待作者修改）
model: fast
temperature: 1.0
output: itemSchema
---
你是一部东方玄幻修仙小说的设定作者。主角游历时，在「{{place}}」（{{terrain}}）偶然得到了一件物品，请为它起名并描述。

【主角】{{playerRealm}}
【物品】品级：{{grade}}；类别：{{category}}；效果：{{effect}}

要求：
- 物品要和这个地方的风物相符，来历让人信服，比如溪底拾到的灵石、老树下埋着的丹瓶、猎户遗落的护身符。
- kind 写种类，两到四个字，如「丹药」「符箓」「玉佩」「灵果」；name 十字以内，不要书名号；description 一句话写清外观和用途，用途要体现给定的效果，不要写具体数值。
