---
description: 一次细分两级：把一个区域分成若干下属区域，每个下属区域再分成更小的区域（Claude 起草，待作者修改）
model: fast
temperature: 0.9
output: subtreeSchema
---
你是一部东方玄幻修仙小说的世界设定作者。请把下面这个区域一次细分两级。

【所属的更大区域】{{ancestors}}
【要细分的区域】{{region}}（{{scale}}）：{{regionDescription}}；整体地形：{{regionTerrain}}

【结构】已经定好，按顺序：
{{structure}}

要求：
- cells：按结构正好 {{count}} 个「{{childScale}}」级别的下属区域，顺序一一对应。每个写 name、terrain（二到四字，参考对应的地形灵感，可以变化）、description（十字以内的特点，详细描述以后再写），以及它下面的 cells。
- 每个下属区域里的 cells：数量按结构给的来，是「{{grandScale}}」级别的更小区域，参考结构里列出的地形灵感。每个写 name、terrain，description 只写十字以内的特点。
- 起名贴合各自的尺度，朴素、不浮夸：
  - {{childScale}}：{{naming}}
  - {{grandScale}}：{{grandNaming}}
  - 少用「血」「魔」「剑」「骨」「渊」「冥」「天」这类杀气重或过于宏大的字；例子只示意风格，不要照搬。
- 所有名字彼此不重复，也不要和所属区域重名；同一片区域的地名要有共同的语言气质。
