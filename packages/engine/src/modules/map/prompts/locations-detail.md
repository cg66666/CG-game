---
description: 主角走到一个地点后，为这个地点写详细描述（懒加载；Claude 起草，待作者修改）
model: fast
temperature: 0.9
output: detailsSchema
---
你是一部东方玄幻修仙小说的作者。主角刚走到「{{region}}」（{{scale}}，属于{{ancestors}}）里的下列地点，请为每个地点写一段详细描述。

【这片区域】{{regionDescription}}；整体地形：{{regionTerrain}}
【主角】{{playerRealm}}
【地点】（按顺序）
{{locations}}

要求：
- details：正好 {{count}} 条，顺序与上面的地点一一对应，每条一个 description。
- 每段 60 到 120 字，写出这个地点的风物、人烟或兽迹，以及一两处值得留意的细节（可能是机缘的苗头，也可能是潜藏的危险），但不要写成剧情，不要替主角做事。
- 贴合地点的名字、地形和特点，与这片区域的整体风貌一致；语气平实，不浮夸，低等级的地方多写日常生活与山野景致。
