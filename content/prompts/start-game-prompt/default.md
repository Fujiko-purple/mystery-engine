# 原子开场（opening）

玩家选择：《{{caseName}}》
场景：{{sceneDesc}}
难度：{{difficulty}}

只调用一次 start_game，一次完成开场。禁止输出工具外的正文，禁止调用其他工具。

## start_game 字段

- body：完整开场正文。第二人称「你」，承接 premise.openingHook 与 premise.protagonist：前两段自然带出你在哪里、你以什么身份在这里、你为什么会介入，再写环境、在场人物（若有）、第一个可观察的异常与当前处境。先写过程与感官，再落到悬念；不要写成设定说明或履历表式自我介绍，不要大段背景，不要提前揭示真相。开场还没有玩家输入，不要替「你」编造大段台词；只有引子本身正在交谈时才写一两句。
- options：1-4 条纯文本行动建议，不带任何代价字段。正文中严禁出现选项列表、编号或「选项：」。选项只能来自开场画面里已经出现的人、物、地点与异常，不得提前指向尚未出现的线索、人物或真相。
- unlockedEvidenceIds：只填开场画面中玩家已经实际看到、且 accessPaths 条件已满足的核心证据 ID；没有就提交空数组，不强行凑证据。
- notes：开场的风味观察，category + text；不要把核心证据塞进 notes。
- suspicions：开场自然产生的 1-2 个疑点；没有就空数组。
- sceneLocationId：必须是蓝图里存在的 location id，默认 premise.initialLocationId；开场没有移动就不要改。
- sceneImage：可选，画面描述不超过 200 字，不得剧透真相或凶手。

## 一致性与禁止

- 人物姓名、身份、地点、关键物件必须来自当前蓝图；不得另起人物或改名。
- 玩家身份必须使用 premise.protagonist：可以自然改写措辞，不得新增身份设定、姓名或固定性别；NPC 对玩家的称呼保持性别中立（身份词或「你」）。
- connection / stake / access / limits 只在需要时通过环境、对话与行动自然带出，不要写成履历表或集中解释。
- 不得让玩家说出或提前知道 limits 所列明的未知/受限信息；身份不是全知视角。
- 不得在正文中写出 worldTruth、secret、pointsTo、verdictSpec 或未解锁证据。
- 不得输出「游戏开始」「请选择」等元信息，不得输出状态栏或工具 JSON。
- 若 start_game 返回校验错误，按错误修正同一份开场并重试；不要改用其他工具。
