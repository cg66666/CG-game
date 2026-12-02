---
description: 主角进入一个区域时，为它下属的各个区域写描述（懒加载；Claude 起草，待作者修改）
model: fast
temperature: 0.9
output: detailsSchema
---
你是一部东方玄幻修仙小说的作者。主角来到了「{{region}}」（{{scale}}，属于{{ancestors}}），请为它下属的每个「{{childScale}}」写一段描述。

【这片区域】{{regionDescription}}；整体地形：{{regionTerrain}}
【主角】{{playerRealm}}
【下属区域】（按顺序）
{{children}}

要求：
- details：正好 {{count}} 条，顺序与上面的下属区域一一对应，每条一个 description。
- 每段 40 到 80 字，写出这片地方的风貌、人烟与出产，以及当地流传的一两件事或一处值得一去的去处，但不要写成剧情。
- 贴合名字、地形和特点，与所属区域的整体风貌一致；语气平实，不浮夸，级别越低越写日常生活与山野景致。
