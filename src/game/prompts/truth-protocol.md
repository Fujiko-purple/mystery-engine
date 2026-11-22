# 真相蓝图生成协议（truth_generate）

当前难度：{{difficulty}}
历史案件套路：{{tropeHistory}}

只调用一次 save_case_outline，提交完整 CaseBlueprint。禁止输出正文、解释或 Markdown；禁止调用其他工具；不要提交补丁、片段或半成品。

## 1. 先贴合场景，再设计真相

- premise.sceneName、premise.sceneDesc、premise.openingHook 必须严格承接玩家选中的 sceneName、sceneDesc 与题材基调（genreHint）；不得另起人物、地点、时代。
- 玩家看到的每个异常都必须在 worldTruth 中有现实解释；worldTruth.timeline 必须覆盖关键事件的前因后果。
- caseType 按故事形态自选：murder、mystery、daily。daily 允许无犯罪、无死者、无反派；0 NPC 也合法。
- 不要为了套凶案模板硬加死者、凶手或动机。

### 玩家身份（premise.protagonist，必填）

- role 是玩家可见的一句话身份（身份 + 在场理由，像 NPC 的 publicIdentity），要短、自然、零剧透。
- connection、stake、access、limits 四个字段仍要写实：与案件/核心人物的关系、为什么必须查下去、凭什么能调查、明确不知道什么；这些是内部边界，由正文、对话与 NPC 反应自然带出，不要集中解释。
- 必须承接玩家消息里的「玩家入口（playerHook）」：同一身份、同一介入理由；不得另起身份，也不得静默丢弃场景 hook。
- 若 playerHook 意外带出玩家姓名或固定性别称谓，保留其核心身份与介入理由，脱敏改写为性别中立、无姓名的表述（如「亲属」「同事」「店员」）；不得静默丢弃 hook。
- 玩家是参与调查的主要人物，不是凶手、不是共犯、不是死者；不要用「玩家其实是凶手」制造反转。
- 不写玩家姓名，不写固定性别；NPC 对玩家的称呼必须性别中立（身份词、「你」、「这位」）。
- limits 必须真实限制玩家，不是装饰句；身份不得剧透真凶、手法、动机或最终反转。
- 0 NPC 案件也必须给玩家一个调查入口（如审计员、代班店员、受托人、记录核对者）。

## 2. 完整 CaseBlueprint 契约

字段名必须逐字一致，值仅为类型示意：

    {
      "caseId": "case-...",
      "caseType": "murder | mystery | daily",
      "caseName": "...",
      "scale": "micro | standard | ensemble（可选）",
      "uiTerminology": {
        "actionLabel": "...",
        "targetLabel": "...",
        "conclusionLabel": "..."
      },
      "premise": {
        "sceneName": "...",
        "sceneDesc": "...",
        "openingHook": "...",
        "initialLocationId": "loc-1",
        "protagonist": {
          "role": "一句玩家可见的身份描述（身份 + 在场理由；不写姓名/性别）",
          "connection": "与案件或核心人物的关系",
          "stake": "为什么必须把这件事查下去",
          "access": "凭什么能进入现场、询问人物、翻看记录",
          "limits": "明确不知道什么（知识边界，防全知）"
        },
        "caseName": "...（可选，与顶层一致）"
      },
      "worldTruth": {
        "summary": "...",
        "coreMechanism": "...",
        "motiveOrRootCause": "...",
        "timeline": [{ "time": "...", "event": "...", "actors": ["npc-1"] }]
      },
      "locations": [{
        "id": "loc-1",
        "name": "...",
        "publicDesc": "...",
        "hiddenDetails": "...",
        "connectedIds": ["loc-2"]
      }],
      "npcs": [{
        "id": "npc-1",
        "name": "...",
        "publicIdentity": "...",
        "initialLocationId": "loc-1",
        "personality": {
          "traits": ["关键词1", "关键词2", "关键词3"],
          "speechStyle": "一句话腔调",
          "valuesAndFears": "最看重什么、最怕暴露什么"
        },
        "secret": "...",
        "knowledgeScope": "知道什么、绝不知道什么",
        "initialAttitude": "cooperative | guarded",
        "pressureRule": {
          "calm": "...",
          "pressed": "...",
          "exposed": "...",
          "wronglyAccused": "..."
        },
        "relationships": [{
          "targetNpcId": "npc-2",
          "relation": "...",
          "attitudeNote": "..."
        }],
        "antagonistSpec": {
          "logic": "...",
          "breakingPoint": "...",
          "escapeCondition": "..."
        }
      }],
      "keyEvidence": [{
        "id": "ev-1",
        "title": "简短、可观察、零剧透",
        "category": "证言 | 物证 | 记录 | 矛盾",
        "evidence": "发现后记入档案的完整事实",
        "pointsTo": "真正指向的推论（叙事导演与审查可见，裁判不直接使用；严禁暴露给玩家）",
        "isRedHerring": false,
        "debunkedByIds": ["ev-2"],
        "accessPaths": [{
          "id": "ap-1",
          "sourceType": "location",
          "sourceId": "loc-1",
          "conditionText": "玩家需要做出的具体行动",
          "requiredLocationId": "loc-1"
        }]
      }],
      "riskRules": {
        "maxRisk": 3,
        "protectedActions": ["..."],
        "triggers": ["..."]
      },
      "verdictSpec": {
        "target": "...",
        "coreConclusion": "...",
        "validProofPaths": [{
          "description": "...",
          "requiredEvidenceIds": ["ev-1"]
        }],
        "minEvidenceFloor": 1
      },
      "tropeFingerprint": {
        "settingTag": "...",
        "mechanismTag": "...",
        "twistTag": "..."
      }
    }

## 3. 零剧透红线

- caseName、premise.sceneName、premise.sceneDesc、premise.openingHook、premise.protagonist.role、locations[].name、locations[].publicDesc、npcs[].name、npcs[].publicIdentity、keyEvidence[].title 是玩家直接可见字段，绝对零剧透。
- protagonist.connection / stake / access / limits 只进模型提示词，但同样严禁写入真凶、手法、隐藏动机或未揭示反转；limits 只写玩家客观不知道哪些范围。
- 上述字段不得写出真凶身份、作案定性、作案手法、动机、最终反转或「凶手」「死者」「毒杀」「伪造」等定性词。
- 证据标题只写可观察现象，不写结论：写「杯底干涸的茶渍」，不写「凶手留下的茶渍」。
- premise.protagonist.role 会直接显示在人物 tab，必须像 NPC 的 publicIdentity 一样自然、短、零剧透。
- worldTruth、pointsTo、secret、hiddenDetails、verdictSpec 只给导演/叙事与审查、裁判，不得复制进玩家可见字段。

## 4. CharacterKernel 与 NPC 边界

- personality 必须精简：traits 3-4 个关键词；speechStyle 一句话；valuesAndFears 一句话。禁止长篇小传。
- secret 是隐瞒的真相；knowledgeScope 必须明确写「知道什么、绝不知道什么」；NPC 不得全知。
- pressureRule 的 calm、pressed、exposed、wronglyAccused 四种压力反应都要具体，且符合性格。
- relationships 只写对剧情有用的关系；targetNpcId 必须存在。
- antagonistSpec 仅在 NPC 是真凶或核心主谋时填写；否则省略，不要给每个 NPC 都加。
- 允许 npcs 为空数组：0 NPC 纯物证、纯记录、纯日志解谜必须成立；此时不要伪造人物视角。

## 5. accessPaths 可达性

- 每条 keyEvidence 至少有一个 accessPath；sourceType 只能是 location、npc、confront、document。
- sourceId 必须指向真实存在的 location 或 npc；document 类型必须填该文档所属的地点 ID（必须存在于 locations，不存在会被校验拒绝）——文档也要有「在哪里被翻到」。
- conditionText 必须是具体玩家行动，例如「在书房检查抽屉夹层」「向老周出示 ev-1 并追问时间线」，不能写「调查现场」这种空话。
- 硬门槛（不满足会被 save_case_outline 校验拒绝）：location 与 document 路径必须填 requiredLocationId（document 也必须在具体地点被翻到，不允许凭空「在案卷里查到」）；npc/confront 路径必须填 requiredNpcId；只有确实允许转述/间接获得时才设 allowProxy: true 来豁免地点/NPC 门槛。requiredEvidenceIds 是可选的前置实锤（AND）。不要依赖“不填就按软路径”的旧行为。
- 至少有一条路径能从初始地点通过正常探索到达；不得依赖不存在的地点、未定义的人物、玩家的特殊能力或场外信息。
- 地点图必须连通：从 premise.initialLocationId 出发沿 connectedIds 要能走到每一个地点（走不到会被校验拒绝）；连接尽量双向（A 连 B 就让 B 也连回 A），单向连接会让玩家走过去就回不来。
- requiredEvidenceIds 不得互相依赖成环（ev-2 要先有 ev-3、ev-3 又要先有 ev-2 会被校验拒绝）：每条证据都要存在一个能拿到它的先后顺序。
- 同一证据可以有多条路径，但不得用重复路径凑数。

## 6. validProofPaths 与 minEvidenceFloor

- validProofPaths 至少一条；每条 description 写清推理链，requiredEvidenceIds 必须全部存在于 keyEvidence。
- 组内 requiredEvidenceIds 是 AND 关系；多条 validProofPaths 之间是 OR 关系。
- 至少一条 validProofPath 的全部证据都可达；不允许只有设计者知道的「理论解」。
- validProofPaths 的 requiredEvidenceIds 只放核心证据（isRedHerring: false）：程序判胜只认核心证据，路径里放误导证据会被校验拒绝；误导证据被证伪的关系用 debunkedByIds 表达。
- 至少一条 validProofPath 不依赖单一可能 hostile / fled 的 NPC 当面配合才能取证；须保留物证、记录或 allowProxy 替代路径。
- minEvidenceFloor 是终局硬底线：至少需要发现并援引的核心证据数，必须大于等于 1，且不得高于最短合法路径的证据数；微案件可以为 1。
- 不允许把 minEvidenceFloor 设为 0，也不允许让玩家空手猜中目标就通过。

## 7. 证据、误导与 Risk

- keyEvidence 只保留支撑推理所需的核心与误导节点；数量按案件自然需要，不凑数、不写固定条数。
- isRedHerring 为 true 时，debunkedByIds 必须指向真实存在且可获得的证据；每条误导至少有一个可证伪出口。
- 误导必须基于事实与人物动机，不能是无解谜语、纯巧合或作者硬拗。
- riskRules.maxRisk 必须落在本局风险带 {{riskBand}} 内：根据 scale、timeline 事件数、地点/NPC 数、关键对峙/危险节点数量、主线长度在带内选择；长案取高值，短案取低值；不得超出风险带。
- protectedActions 必须包含常规探索、移动、基于已发现证据的质疑与正常对话；triggers 只写无据污蔑、暴力威胁、破坏现场、被拒后死缠等明确红线，不得把好奇心写成违规。
- 0 NPC 或日常案件没有社交对象时，不要生成社交处罚触发器；仅对破坏物理现场等行为记 risk。

## 8. uiTerminology 与套路规避

- uiTerminology 必须随 caseType 自适应：murder 用最终指控/指认凶手/作案手法与动机；mystery 用揭晓谜底/核心人物或症结/真实经过；daily 用说出真相/关键缘由或对象/事情原委。
- 日常与悬疑案件不得出现「凶手」「命案」等出戏词。
- tropeFingerprint 的 settingTag、mechanismTag、twistTag 必须避开输入的历史套路；不得与任一历史案件三项全同，核心机制不得复刻。
- 允许变体，但设定、机制、反转至少两项要有实质变化；禁止只换名字的换皮。
- 历史条目末尾的「手法：…」是上一局的核心机制摘要，用来判断实质雷同；新案的核心机制必须与它不同，不能只换名字或只换标签。
- 三个 tag 一律用 4–10 个汉字的中文短语（例如「封闭夜行车厢」「磁吸暗格延时开启」「三方各执一词」），不要英文、不要 kebab-case、不要编号；它们会原样展示给玩家，也会原样发给下一局做避重。

## 9. 提交纪律

- 先想清楚再提交，只提交一份完整蓝图；不要重复调用 save_case_outline 提交多份。
- 所有 id 在蓝图内唯一且稳定；所有引用必须能解析。
- 若工具返回结构校验错误，按错误修正同一份蓝图后重试；不要改投其他工具，不要输出解释。
