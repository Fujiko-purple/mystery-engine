# mystery-engine 项目现状与架构说明（给外部审查 AI）

> - 日期：2026-11-19
> - 代码基线：2026-11-19 当前工作区（含玩家身份两阶段生成、时间线案件栏/分支树）
> - 文档目的：把项目初衷、产品意图、核心思想、当前架构、真实边界、已验证事实、已知缺口一次讲清楚，交给另一个 AI 做架构审查、挑刺和优化建议。
> - 阅读方式：先看第 0～2 节建立判断标准，再看第 3～8 节理解实现，最后按第 11～12 节逐项挑战。

---

## 0. 给审查 AI 的任务

请重点检查：

1. 当前实现是否真的符合「固定事实，不固定反应；固定边界，不固定路径；给 AI 原则，不写死细节」。
2. 程序与 AI 的职责边界是否清楚：哪些必须由程序硬约束，哪些应该交给提示词/语义判断，哪些目前被错误地写死。
3. 四层视图（L1 拆成静态蓝图与当前盘面，共五行）是否真的物理隔离；玩家视图是否可能提前泄露真相、未解锁证据或胜负判据。
4. 六个工具与阶段白名单是否一致；模型是否能绕过、误解或用旧概念污染上下文。
5. 提示词是否清晰、无冲突、无重复、无遗漏；是否存在「提示词写得很好但程序没有兜底」或「程序限制了 AI 合理自由」的地方。
6. 约束包是否真的解决了「场景生成容易雷同 / 玩家想控制创作边界」的问题，还是引入了新的硬编码或不可控随机。
7. State-Sync、事务回滚、分支、刷新恢复、导入导出是否在失败时仍然保持事实一致。
8. 长局（25 回合已通过）的真实游玩质量、Prompt Cache、流式正文与工具调用是否可持续；应用层不设上下文占比、不压缩 transcript。
9. 当前文档、代码、测试、真实 E2E 之间是否有不一致。
10. 如果要在不破坏初衷的前提下继续演进，最值得做的 3 件事是什么。

输出请按 P0 / P1 / P2 分级，尽量指出文件、函数、字段、触发条件，并给出最小修复建议。不要建议重新引入 AP、倒计时、自动摘要、关键词硬猜语义或把语义判断全部程序化。

本轮新增审查面（2026-11-19）：

- **玩家身份**：场景阶段只有一句 `playerHook`；蓝图 `premise.protagonist` 五字段（role / connection / stake / access / limits）。只有 `role` 会以一行显示在人物 tab，其余四个字段只进 L1/审查提示词，由正文与对话自然带出。旧档缺字段显示「未记录玩家身份」。
- **时间线**：左侧案件栏 + 分支树，右侧快照轴；点案件切到该案件当前分支，点分支切换；手机端收成案件/分支两个 select；生成中禁用切换。
- **提示词变量**：`{{playerHook}}` 已进入 truth-review / truth-revise；变量替换改为单次扫描，模型生成内容里的 `{{...}}` 不会被二次展开。

---

## 1. 项目初衷：我们到底想做什么

### 1.1 一句话

做一个 **LLM 驱动、程序掌握事实主权、玩家拥有探索自由** 的文字推理游戏引擎，而不是一个让 AI 同时负责写故事、记状态、算数值、判胜负的聊天壳。

### 1.2 最早的问题

前期版本和常见 LLM 文字游戏有几个共同硬伤：

- 用 AP / 行动点 / 倒计时制造压力，玩家不敢自由探索，变成资源管理。
- 让 AI 在正文里顺带维护状态，数值、线索、选项经常漂移。
- 工具碎片化，模型一轮调很多工具，漏一个就报错或重抽。
- 上下文里塞满旧工具 JSON、旧选项、旧状态快照，长局越来越脏，Prompt Cache 失效。
- 为了塞进上下文做有损摘要，玩家的历史被压缩掉，复盘失真。
- 真相、玩家视图、裁判视图没有物理隔离，容易剧透或让叙事 AI 看到胜负判据。
- 线索发现靠关键词/正则硬猜玩家意思，或者靠 AI 文本相似度自动解锁，既不稳定也不尊重语义。
- 失败就封死，玩家只能重开，不能从关键回合分支重探。

### 1.3 我们想要的核心体验

1. **无探索焦虑**：没有 AP、没有倒计时、没有步数压力。追问、闲聊、反复查证、走弯路都正常。
2. **行为有代价，但代价不是资源**：只有无据污蔑、暴力威胁、破坏现场、被拒绝后死缠等明确踩线行为才提高全局 Risk；常规探索、移动、基于已发现证据的质疑不扣 Risk。
3. **随时试探、随时定案**：玩家可以拿证据质问/诈唬 NPC，失败只吃瘪、关系恶化，不结束游戏；也可以随时发起终局裁决。
4. **绝不剧透**：玩家界面不显示「还差几条关键证据」「你死锁了」；未触发对应 accessPath 前，不得通过 NPC、旁白、巧合或物品描述泄露真相。
5. **失败不封死**：可以从任意历史快照分支重探，也可以选择揭晓完整真相复盘。
6. **多形态**：本格凶案、悬疑谜案、日常轻推理；0 NPC、单 NPC、多 NPC、多地点都成立；日常案不能出现「凶手」「命案」等出戏词。
7. **可复盘**：每次 LLM 调用、每回合、每个状态变化、每个分支都有唯一 turnId；人话运行记录优先，原始 JSON 退居次级。

### 1.4 不是什么

- 不是无约束自由聊天机器人。
- 不是资源管理/数值养成游戏。
- 不是靠关键词或正则硬猜玩家语义的文本解析器。
- 不是单线视觉小说。
- 不是多人实时对战。
- 不是让 AI 直接改状态、改胜负、改证据的「AI 说了算」系统。

---

## 2. 核心思想

### 2.1 三句话

- **固定事实，不固定反应。**
- **固定边界，不固定路径。**
- **给 AI 原则，不写死细节。**

### 2.2 职责三分

| 角色 | 拥有的权力 | 不拥有的权力 |
|---|---|---|
| 程序 | 状态、事实、阶段、证据 ID、Risk 上下限、结局门槛、存档/分支、视图白名单 | 不替玩家做语义判断，不写剧情，不硬猜「这句话算不算雷同」 |
| AI | 叙事、NPC 扮演、语言理解、语义裁决、场景/真相创作 | 不能直接改状态、不能绕过工具、不能看不该看的视图 |
| 玩家 | 去哪、问谁、信谁、怎么试、什么时候定案 | 不能改世界事实，不能绕过程序硬边界 |

一句话：**程序是事实与边界的主权者，AI 是叙事与语义的判断者，玩家是路径与态度的决定者。**

### 2.3 什么必须硬，什么必须软

必须由程序硬约束：

- phase / 当前地点 / 已发现证据 / 笔记 / 疑点 / 结局。
- Risk 只能不降、只能 0 或 +1、到 maxRisk 触发 social_fail。
- 证据 ID 必须存在；解锁必须满足 accessPath 的地点/NPC/前置条件。
- 选项数量、地点连通性、NPC ID、态度枚举、终局 minEvidenceFloor。
- 视图字段白名单：PlayerView 绝不带 worldTruth / secret / verdictSpec / 未解锁证据。

应该交给 AI / 提示词 / 玩家判断：

- 这段正文是否精彩、是否像同一个人写的。
- 两个案件是否「雷同」、套路是否重复（程序只提供 tropeFingerprint 做参考，不做语义相似度硬判）。
- NPC 的最低态度、语气、潜台词、是否被说服。
- 玩家主张的自然语言理解、语义裁决。
- Risk 行为是否「明确踩线」的语义判断（程序只做数值边界和规则提示）。

这是我们和「全程序化」路线的最大区别：**不要把语义问题伪装成字符串匹配问题。**

---

## 3. 当前架构总览

### 3.1 分层

~~~text
React UI（src/game/ui）
   │  游戏区只读 PlayerView；档案/时间线通过 store 查询案件/分支仓库；所有写入走 store 动作
   ▼
Zustand store（src/game/store.ts）
   │  唯一 UI ↔ controller 桥
   ▼
GameController（src/game/runtime/game-controller.ts）
   │  场景 → 蓝图 → 审查/修正 → 开局 → 回合 → 推理 → 裁决 → 后日谈
   ├── engine/      投影、状态归约、六工具 Schema、Prompt Builder、State-Sync、蓝图校验、格式契约与修复
   ├── domain/      纯类型、纯函数、CaseBlueprint / GameState / views / transcript / checkpoint / stage-meta / outcome-meta
   ├── runtime/     LLM 网关、事务、checkpoint、Journal、内容文件 API、browser-storage
   └── prompts/     14 份默认提示词 + Markdown/代码镜像
   ▼
LLM / 内容文件 / 本地存储
~~~

### 3.2 依赖铁律

- **domain**：零 React、零网络、零 I/O，只放类型和纯函数。
- **engine**：投影、归约、Schema、Prompt Builder、State-Sync、格式契约与修复执行器；不依赖 React，也不直接调网络（修复调用由 runtime 注入）。
- **runtime**：唯一允许做网络、localStorage、IndexedDB、文件 API 的层。
- **store**：UI 的唯一桥；UI 不直接改 GameState。
- **ui**：游戏区只读 PlayerView；档案/时间线只通过 store 暴露的仓库查询案件/分支元数据，不直接改 GameState；设置页通过 content-client 读写文件。

### 3.3 代码地图

~~~text
src/game/
  domain/
    blueprint.ts        CaseBlueprint / CharacterKernel / AccessPath / RiskRules / VerdictSpec
    state.ts            GameState / NPC 四态 / 证据 / 笔记 / 疑点 / links / ending
    views.ts            PlayerView / NarratorStaticView / NarratorTurnView / JudgeView（L2 由 truth-review 文件承担）
    transcript.ts       玩家原文 + AI 正文的纯净流水
    checkpoint.ts       CaseInstance / Branch / TurnCheckpoint / RunManifest
    constraint-pack.ts  约束包类型、归一化、采样、渲染
    risk.ts             Risk 夹取
    migrate.ts          旧档迁移工具（当前不是产品主路径）
  engine/
    projection.ts       L0/L1/L3 白名单投影（L2 用原始蓝图 JSON + playerHook）
    state-reducer.ts    applyStartGame / applyTurnPatch / applyMindPalace / applyVerdict
    tool-defs.ts        6 工具 JSON Schema + 阶段白名单
    blueprint-validation.ts 结构、引用、可达性、零剧透校验
    prompt-builder.ts   稳定 system + 干净历史 + 当前盘面 + 围栏 + 自审
    state-sync.ts       漏调/漏填审计、补丁请求、补丁解析
    format-contracts.ts 11 个阶段的格式契约、校验器、失败选项
    format-repair.ts    主调用 -> 校验 -> 自动修复 -> 再校验的通用执行器
    truth-reveal.ts     失败后主动授权才可看的完整真相
  runtime/
    game-controller.ts  全链路编排
    llm-http.ts         OpenAI/Anthropic 兼容 HTTP、流式、错误分类
    llm-client.ts       stage 调用、工具调用提取
    checkpoints.ts      案件 / 分支 / checkpoint 仓库（内存模型）
    case-store-idb.ts   IndexedDB 持久化 + localStorage 旧库迁移/回退
    transaction.ts      回合事务快照 / 回滚
    journal-store.ts    IndexedDB Journal + localStorage 回退
    content-client.ts   /api/content 客户端
    prompt-content.ts   启动时加载 active.txt 指向的提示词
    constraint-pack-store.ts 约束包文件读写
    history.ts          档案历史 / 套路摘要
    ai-operation.ts     统一重试 / 重新生成元数据
    stream-extract.ts   流式正文抽取
  governance/
    journal.ts          人话 RunJournal / stateDiff / 时间线
  prompts/
    14 份默认 Markdown + prompts.generated.ts 镜像 + ids/overrides
  store.ts              Zustand 唯一桥
  ui/
    App.tsx / Hud.tsx / Game.tsx / Screens.tsx / Modals.tsx / RepairFailureDialog.tsx
    TimelineParts.tsx（案件栏/分支树/快照轴） / StoryReviewModal.tsx（案件回顾） / CaseSummary.tsx / branch-display.ts / step-display.ts
    ProcessPanel.tsx / SettingsModal.tsx / SettingsPanels.tsx
    ConstraintPackPanel.tsx / ConfirmDialog.tsx / shell-store.ts
~~~

### 3.4 当前阶段

- 主玩法闭环已完成。
- 内容文件化、提示词版本、约束包管理已完成。
- 真实模型完整链路已跑通。
- 2026-11-20 追加：案件回顾、改写并重发、分支级联删除、时间线继承回合/返回档案、生成中切分支不丢加载态、终局卡内加载与收场、后日谈注入完整 transcript、过程抽屉 P0（筹备折叠 / 仅失败 / 回顶回底）。
- 展示层基础：阶段与结局文案各有一份注册表（stage-meta / outcome-meta），浏览器存储、时间/下载、案件摘要均已收口。
- 玩家身份两阶段生成（场景 playerHook + 蓝图 protagonist）与时间线案件栏/分支树已落地；旧档只读兼容，不补写身份。
- 统一格式校验与修复层已落地：11 个阶段共享 format-repair system，自动修复 1 次，失败后玩家可再修 / 重新生成 / 取消；State-Sync 保留独立语义契约。
- 2026-11-21 修正：**空返回不再算格式错误**。主调用没有正文也没有工具调用时抛 `EmptyGenerationError`，直接交给玩家「重新生成」；修复调用遇到空输入短路、不调模型（防止修复模型代替叙事模型写正文）。行动回合校验器把 `turn.empty_output`（生成失败）与 `turn.missing_body`（有工具调用但 body 空）拆开。
- 终局裁决失败分支已落地：planVerdict 纯门控 + accusation_rebound 阶段（后果 AI 判 Risk）+ failed_accusation 步骤 + 全量过程记录（含裁决）。真实模型已跑通「单人指错→回弹」「0 NPC 指错→自我复核回弹」「正确主张→win」；过程面板已在浏览器验收；公开多人 social_fail 与 maxRisk=2 困难场景待跑。
- 当前重点不是继续加机制，而是验收、提示词质量、失败恢复和文档对齐。

---

## 4. 领域模型与事实主权

### 4.1 CaseBlueprint（不可变案件蓝图）

蓝图在开局前生成并冻结，全部分支共享同一份。核心字段：

- caseId / caseType / caseName / scale。
- uiTerminology：actionLabel、targetLabel、conclusionLabel，按题材自适应。
- premise：sceneName、sceneDesc、openingHook、initialLocationId、可选 caseName、protagonist（新蓝图必填，旧档可缺失）。
- protagonist：role（玩家可见的一句话身份）、connection、stake、access、limits（模型边界，不逐条展示给玩家）。
- worldTruth：summary、coreMechanism、motiveOrRootCause、timeline。
- locations：id、name、publicDesc、hiddenDetails、connectedIds。
- npcs：CharacterKernel（personality、secret、knowledgeScope、initialAttitude、pressureRule、relationships）+ 可选 antagonistSpec；允许空数组。
- keyEvidence：id、title、category、evidence、pointsTo、isRedHerring、debunkedByIds、accessPaths。
- accessPaths：sourceType（location/npc/confront/document）、sourceId、conditionText、可选 requiredLocationId / requiredNpcId / requiredEvidenceIds / allowProxy。
- riskRules：maxRisk、protectedActions、triggers。
- verdictSpec：target、coreConclusion、validProofPaths、minEvidenceFloor。
- tropeFingerprint：settingTag、mechanismTag、twistTag，用于跨局避重。

### 4.2 GameState（程序唯一权威状态）

当前 GameState 没有 AP / maxAp / final-call。主要字段：

- phase：lobby / scene-select / difficulty-select / playing / ended。
- difficulty、sceneOptions（每项含 playerHook）、caseBlueprint。
- currentLocationId、sceneName、sceneDesc、visitedLocationIds。
- risk、maxRisk、lastRiskReason。
- npcStates：npcId、locationId、attitude（cooperative/guarded/hostile/fled）、recentNotes、met（没有 trust/hostility）。
- discoveredEvidence：按 evidenceId 去重；title/category/factText/discoveredAtTurnId/sources/isNew。
- notes、suspicions、links。
- options（纯文本，无 cost）。
- mindPalace：mode/feedback/history。
- turnCount、lastText、lastAction、ending。

关键不变量：

- Risk 只能 0 或 +1；不能下降；到 maxRisk 由 reducer 写 social_fail，单个 NPC hostile/fled 不结束游戏。
- 证据只按 evidenceId 落库，重复发现合并 sources，不生成重复卡片。
- 笔记和核心证据分层：notes 不参与终局判定。
- 玩家视图和终局判据由 projection 白名单构造。

### 4.3 四层视图（L1 拆静态/盘面）

| 层 | 给谁 | 包含 | 绝不包含 |
|---|---|---|---|
| L0 PlayerView | 玩家 UI | premise（protagonist 仅含 role；完整身份只在蓝图/L1）、uiTerminology、已去地点、公开 NPC、态度、已发现证据、notes、suspicions、links、risk/maxRisk、options、mindPalace、ending | worldTruth、未解锁证据、secret、pressureRule、hiddenDetails、verdictSpec、isRedHerring |
| L1 NarratorStaticView | 叙事 AI | premise（含 protagonist 五字段）、worldTruth、locations（含 hiddenDetails）、NPC 完整 CharacterKernel、全部证据与 accessPaths、riskRules | verdictSpec、tropeFingerprint、Reviewer 意见、历史 options、tool JSON |
| L1 NarratorTurnView | 叙事 AI 当前盘面 | 当前地点、risk、NPC 实时态度、已发现证据 ID+标题、未解疑点 | options、secret、未解锁证据、判据 |
| L2 审查输入 | 独立审查官 | truth-review 文件 + 原始蓝图 JSON（含 verdictSpec/protagonist）+ playerHook | 玩家闲聊正文 |
| L3 JudgeView | 终局裁决 | worldTruth、verdictSpec、全部已发现证据、玩家主张 | transcript 多轮闲聊、未发现证据 |

投影是逐字段显式构造，不 spread 源对象。

玩家身份的内外分层：`PlayerView` 只投影 `protagonist.role`；`connection/stake/access/limits` 只进入 L1/审查提示词，由正文与对话自然带出，不在 UI 展开成分段说明。旧蓝图没有 `protagonist` 时 UI 显示「本案未记录玩家身份」，不补写。

### 4.4 Transcript / checkpoint

- TranscriptEntry 只保存 stepType、playerInput、narratorBody、turnId、timestamp。
- 叙事 history 只由 transcript 生成「玩家原文 → AI 正文」成对消息；推理复盘步骤不进入叙事 history。
- CaseInstance 用 caseInstanceId 聚合；branch 共享 blueprint；checkpoint 保存 journalSeq/stateSeq 指针，长文只存一份。
- 任意 checkpoint 可以 fork 新分支；父分支不受影响。

---

## 5. 运行链路

### 5.1 总览

~~~text
lobby
 → scene_generate（set_scene_options）
 → scene-select
 → difficulty-select
 → truth_generate（save_case_outline）
 → truth_review
      FAIL → truth_revise（save_case_outline）→ truth_review，最多 3 次审查
      PASS → opening
 → opening（start_game）
 → playing
      ├─ turn（submit_turn）
      ├─ reasoning（feedback_mind_palace）
      ├─ accuse（submit_verdict → 理解卡 → confirm → applyVerdict）
      └─ risk 触顶 → social_fail → epilogue
 → ended
      ├─ 失败后可「揭晓完整真相」
      └─ 任意 AI 回复结尾可分支；开场/行动/推理可重新生成
~~~

### 5.2 场景生成

- 先读取档案历史 / 套路摘要，并加载当前约束包。
- 程序采样 A/B/C 三组场景约束，渲染到 user message。
- system = scene-protocol（只发场景协议；不再发 engine-skeleton / gm-rules）。
- 模型只能调用 set_scene_options，返回恰好 3 个候选：caseName / sceneName / sceneDesc / genreHint / playerHook。
- 程序校验恰好 3 个有效候选，且每个候选 playerHook 非空，否则报错；playerHook 的长度（10–80 字）与剧透词只记 warning，不阻塞生成。
- 换一批：清空上一次约束采样、把旧候选加入排除列表（只用于避重，不写档案）。
- 案件/分支统一走顶部「档案」：展开案件看分支、继续、切换时间线、重命名、导出、删除；设置里不再重复。
- 顶部「档案」与行动区「时间线」职责分离：前者管所有案件与分支（继续/重命名/导出/删除）；后者用于切换案件/分支并查看当前分支快照。

### 5.3 真相生成 / 审查 / 修正

- system = gm-rules + truth-protocol，变量填 difficulty / riskBand / tropeHistory。
- user 里再次强调玩家选择的 caseName / sceneName / sceneDesc / genreHint / playerHook / 难度，并提醒零剧透、0 NPC 合法、accessPath 可达、minEvidenceFloor 上限。
- 只允许 save_case_outline，提交完整 CaseBlueprint。
- 程序校验：
  - 结构、引用、地点连通、accessPath 可达、validProofPaths、minEvidenceFloor。
  - premise.protagonist 五字段非空；其余四个字段是模型边界。
  - role 的「一句话、自然、零剧透」由提示词与审查约束，不由程序做语义判断。
  - 零剧透词警告（含 protagonist）。
  - maxRisk 必须在难度风险带内。
- 审查：system = truth-review，变量填 blueprintJson / playerHook / tropeHistory / riskBand；user 固定「请按八条契约审查」，不开放工具，只允许两行 PASS/FAIL + 修改意见。
- 修正：system = truth-revise，变量填 blueprintJson / playerHook / reviewAdvice / riskBand；user 固定「请提交完整修正版蓝图」，只允许 save_case_outline；最多 2 次修正（共 3 次审查）。
- 通过后创建 CaseInstance、冻结 RunManifest，再进入 opening；不会用坏蓝图强行开局。

### 5.4 原子开场

- system = engine-skeleton + gm-rules + renderNarratorStatic(staticView)；staticView 含玩家身份。
- user = start-game-prompt，填 caseName / sceneDesc / difficulty；提示词要求前两段自然带出「你在哪里、以什么身份在这里、为什么介入」，不写履历表。
- 只允许 start_game：body、options、unlockedEvidenceIds、notes、suspicions、sceneLocationId、sceneImage。
- 如果模型只写正文没调工具：保留正文，补一次「只调用工具」的回合；仍失败才用确定性兜底选项。
- 程序硬校验 options 1–4、证据 ID 存在、地点存在、suspicion/note 结构。

### 5.5 行动回合

- system = engine-skeleton + gm-rules + renderNarratorStatic(staticView) + action-protocol；staticView 含玩家身份，用于 NPC 称呼、态度与知识边界。
- history = transcript 的「玩家原文 → AI 正文」成对消息；不压缩、不截断、不夹带工具 JSON。
- current user = renderNarratorTurn（固定 11 行盘面）+ player_action 围栏 + 极短协议。
- 只允许 submit_turn；body 优先。
- 如果模型只写正文没调工具：保留正文，触发 State-Sync 补结构化字段。
- 程序硬校验：
  - phase 必须 playing。
  - options 最多 4 条。
  - evidence ID 必须存在，且满足 accessPath 的地点/NPC/前置条件。
  - 移动必须满足 connectedIds。
  - links 端点必须可见。
  - NPC ID/态度合法（trust/hostility 已删除）。
  - riskDelta 只能 0 或 1；Risk 不可降。
  - risk 到 maxRisk 时写 ending=social_fail、phase=ended，并触发后日谈。

### 5.6 推理复盘

- system = reasoning-prompt 文件；代码常量只作为文件读取失败兜底。
- user = PlayerView 渲染（已发现证据、notes、suspicions、当前地点、risk）+ player_hypothesis 围栏 + 极短 Reasoning 协议；不渲染玩家身份分段，复盘只围绕已发现内容。
- 只允许 feedback_mind_palace；mode 只能是 complete / correct / guide。
- 不推进 turnCount、不改变状态、不生成选项、不对照真相判对错。
- 只引用 PlayerView 里已发现的内容；玩家提到未发现线索时按「还没入卷」处理。

### 5.7 终局裁决

- 玩家输入主张 + 可勾选已发现证据。
- system = verdict-judge-prompt 文件；代码常量只作为文件读取失败兜底。
- user = renderJudgeUser：worldTruth、verdictSpec、已发现证据、玩家主张（围栏）+ 极短 Judge 协议。
- 只允许 submit_verdict；不写后日谈、不宣布结局。
- 程序解析 pending：targetText / conclusionText / citedEvidenceIds / unmappedQuotes / verdict / loseReasonType / reason / missingEvidenceIds。
- 确认前只展示「系统理解你的主张」，不展示 verdict，不结算。
- 确认时程序硬校验：
  - citedEvidenceIds 必须全部是已发现证据。
  - 已发现核心证据数 >= minEvidenceFloor。
  - win 时 citedEvidenceIds 必须覆盖至少一条 validProofPaths 的全部 requiredEvidenceIds。
  - 不满足强制 lose_insufficient。
  - 应用 ending，写 checkpoint、Journal，再调后日谈。
- 确认后的分叉由纯函数 planVerdict 决定：语义成立且证据面成立 → win；证据面不成立或裁决自判 insufficient_evidence → lose_insufficient；语义不成立但证据面成立 → accusation_rebound。
- 回弹阶段复用叙事 AI 的完整上下文，由后果 AI 输出 riskDelta（0..maxRisk，必须带 reason）与 consequenceType（reaction / case_closed / social_fail）；程序只校验边界与一致性，不写死 +1/+2。
- 回弹不解锁证据、不移动地点、不允许 NPC fled；Risk 与 turnCount 只在事务里落一次，失败 / 取消不改任何状态。
- case_closed → lose_wrong_target；social_fail → Risk 触顶；reaction → 回到 playing。
- 所有失败结局的 ending.summary 只用中性文案；judge.reason 只进 Journal 与过程面板，不进后日谈输入。

### 5.8 后日谈

- system = gm-rules + renderNarratorStatic(staticView)（含玩家身份）。
- user = epilogue-prompt，填 outcome / endingSummary + 运行时事实摘要；只可呼应身份与介入理由，不新增身份设定。
- 不开放工具，只输出纯正文。
- 失败局只写结局摘要允许披露的内容，不主动揭晓未发现真相。

### 5.9 失败、重试、重新生成

- 每次 AI 操作都有 lastOperation 元数据。
- 失败条目在过程面板显示错误，可重试。
- 行动回合可以「重新生成」：从上一回合前的 checkpoint 分叉，用同一玩家输入重跑，旧分支保留。
- 场景生成是「换一批」，不是分支；真相生成失败只重试，成功后的真相锁定。
- 事务层在回合前克隆 state/transcript/checkpoint 指针；网络、JSON、Schema、校验失败回滚。

---

## 6. 六个工具

当前模型只会看到六个原子工具。旧工具的模型暴露已删除。

| 工具 | 阶段 | 作用 | 关键字段 |
|---|---|---|---|
| set_scene_options | scene_generate | 生成 3 个场景候选 | intro、options[caseName/sceneName/sceneDesc/genreHint/playerHook] |
| save_case_outline | truth_generate / truth_revise | 提交完整 CaseBlueprint | 完整蓝图（premise.protagonist 五字段必填） |
| start_game | opening | 原子开场 | body、options、unlockedEvidenceIds、notes、suspicions、sceneLocationId、sceneImage |
| submit_turn | turn | 原子行动回合 | body、options、unlockedEvidenceIds、notes、suspicions、resolvedSuspicions、links、npcDeltas、riskDelta（0/1）、sceneLocationId、sceneImage |
| submit_turn（回弹专属） | accusation_rebound | 驳回后的现场反应 + Risk 裁量 | body、consequenceType、riskDelta（0..maxRisk + reason）、options、notes、suspicions、links、npcDeltas（无 fled / 无 locationId）；没有 unlockedEvidenceIds / sceneLocationId |
| feedback_mind_palace | reasoning | 推理复盘反馈 | mode、feedback |
| submit_verdict | accuse | 主张理解 + 语义裁决 | targetText、conclusionText、citedEvidenceIds、unmappedQuotes、verdict、loseReasonType、reason、missingEvidenceIds |

工具设计原则：

- body 永远第一位：先让模型写完整正文，再填结构化字段。
- additionalProperties=false：Schema 只描述允许提交什么；语义校验在 reducer/executor。
- 阶段白名单是硬边界：每个阶段只能调用自己的工具。
- 旧概念（AP、cost、final-call、分散工具）不再进入提示词或工具清单。

---

## 7. 提示词与上下文

### 7.1 14 份静态提示词

当前有 14 份提示词，每份是一个阶段文件夹：

| id | 阶段 | 作用 |
|---|---|---|
| engine-skeleton | system | GM 核心法则：状态只读、正文过程、信息不对称、NPC、Risk、注入围栏 |
| gm-rules | system | 现实逻辑、对话优先、轻小说文风、人物尺度 |
| scene-protocol | scene_generate | 3 个场景候选 + 约束使用规则 + playerHook |
| truth-protocol | truth_generate | 完整 CaseBlueprint 契约（含 premise.protagonist） |
| truth-review | truth_review | 八条契约独立审查（第 8 条审玩家身份） |
| truth-revise | truth_revise | 按审查意见定向修正（不丢玩家身份） |
| start-game-prompt | opening | 原子开场（自然带出身份） |
| action-protocol | turn | 行动回合原子提交（NPC 称呼/知识边界参考身份） |
| state-sync | state_sync | 漏填结构化字段时的 JSON 补丁提取 |
| reasoning-prompt | reasoning | 思维殿堂 / 推理复盘 |
| verdict-judge-prompt | accuse | 终局语义裁决 |
| accusation-rebound-prompt | accusation_rebound | 驳回后的现场反应 + Risk 裁量（不送证据、不移动、不宣布结局） |
| epilogue-prompt | epilogue | 结局后日谈 |

文件结构：

~~~text
content/prompts/<promptId>/
  default.md        内置兜底 / 默认文本
  active.txt        当前启用版本名（例如 default 或 222）
  <version>.md      玩家创建/导入的版本
~~~

运行时启动时读取 active.txt 指向的版本，加载到内存 cache；读取失败回退内置默认。

### 7.2 每个阶段的实际组装

| 阶段 | system | history | user | 工具 |
|---|---|---|---|---|
| scene_generate | scene-protocol | 无 | 历史案件标签 + 约束计划 + 已丢弃候选 | set_scene_options |
| truth_generate | gm-rules + truth-protocol（变量填 difficulty/riskBand/tropeHistory） | 无 | 玩家选择（含 playerHook）+ 硬提醒 | save_case_outline |
| truth_review | truth-review（变量填 blueprintJson/playerHook/tropeHistory/riskBand） | 无 | 固定「请按八条契约审查」 | 无 |
| truth_revise | truth-revise（变量填 blueprintJson/playerHook/reviewAdvice/riskBand） | 无 | 固定「请提交完整修正版蓝图」 | save_case_outline |
| opening | engine-skeleton + gm-rules + renderNarratorStatic | 无 | start-game-prompt（变量填 caseName/sceneDesc/difficulty） | start_game |
| turn | engine-skeleton + gm-rules + action-protocol + renderNarratorStatic | 玩家原文→AI 正文成对 | renderNarratorTurn + player_action 围栏 + 极短协议 | submit_turn |
| reasoning | reasoning-prompt 文件（常量仅兜底） | 无 | PlayerView 渲染 + player_hypothesis 围栏 + 极短协议 | feedback_mind_palace |
| accuse | verdict-judge-prompt 文件（常量仅兜底） | 无 | renderJudgeUser（含玩家主张）+ 极短协议 | submit_verdict |
| accusation_rebound | engine-skeleton + gm-rules + renderNarratorStatic + accusation-rebound-prompt | 玩家原文→AI 正文成对（含 failed_accusation） | renderNarratorTurn + 被驳回的指认 + rebound_judge_note 围栏 + 极短协议 | submit_turn（阶段专属 Schema） |
| epilogue | gm-rules + renderNarratorStatic(staticView) | 无 | epilogue-prompt（变量填 outcome/endingSummary）+ 运行时事实摘要 | 无 |
| state_sync | state-sync（状态补全补丁） | 无 | 小 JSON payload（正文/玩家原文/候选 ID/地点/NPC/风险规则） | 无（纯文本 JSON） |

### 7.3 干净上下文

- 叙事 system 整局字节稳定：只由 skeleton + 静态蓝图（含玩家身份）决定，不含当前回合状态、旧 options、tool JSON。
- history 只保留玩家原文和 AI 正文；空正文跳过；不压缩、不截断、不改写。
- 当前盘面单独一份，固定 11 行，不随数据量膨胀。
- player_action / player_claim / player_hypothesis 用 HTML 实体转义，围栏标签不能被玩家输入伪造。
- prompt-builder 组装后自审：出现 tool 角色、协议 JSON 字段、空 content，直接抛 PromptContextViolationError，fail-closed。
- 协议字段只按「整段 JSON 对象」识别，不在玩家自由文本/叙事正文里按子串误报。

### 7.4 State-Sync

- 审计正文与 submit_turn 字段：空 body、漏 submit_turn、正文提到未解锁证据但没填 ID、NPC 态度变化但 npcDeltas 为空、危险行为但 riskDelta 缺失。
- 有问题时用极小上下文调一次补丁：body + 未解锁证据候选 + NPC id/name + riskRules + 已发现 ID + 地点。
- 补丁只允许 unlockedEvidenceIds / options / npcDeltas / riskDelta / sceneLocationId；不改写正文。
- 未知 ID 丢弃；riskDelta 只能 0/1；补丁结果再走同一套 reducer 校验。
- 补丁失败仍有确定性兜底：正文保留；选项为空时给通用选项；但绝不用「正文标题匹配」猜证据解锁。
- 补丁提示词是第 12 份文件提示词 state-sync，可在设置里查看/覆盖；模型路由有「状态补全」阶段。
- 程序审计与补丁解析结果作为独立过程条目；补丁调用本身也完整记录（输入/工具/思考/输出/失败）。

---

## 8. 内容系统：提示词版本与约束包

### 8.1 为什么提示词要文件化

早期提示词默认值写死在代码/前端覆盖里，玩家改一段提示词要动代码或 localStorage，版本混乱，代码默认值、浏览器覆盖、文件覆盖三层优先级不透明。

现在的原则：

- 文件是源：content/prompts/<promptId>/<version>.md。
- active.txt 只记录当前启用版本，不复制正文。
- default.md 是内置兜底，也是可编辑的默认内容。
- 设置页直接新建/导入/启用/重命名/删除版本；保存即写文件。
- 运行时只加载 active 指向的版本；读取失败回退代码内置文本。
- 这样玩家可以改语气、改阶段协议、做 A/B 版本，不需要改代码。

### 8.2 约束包是为了解决什么问题

约束包不是「案件生成器」，也不是「随机词库」，它解决三个具体问题：

1. **场景候选容易同质化**：只靠一句「生成三个不同场景」，模型经常给出同一题材换皮。约束包把「案件类型 / 场景空间 / 关系结构 / 异常载体 / 基调」拆成独立桶，程序每组各抽一个，强制 A/B/C 在结构上有差异。
2. **玩家想控制创作边界，但不想写提示词**：玩家可以写「场景=半封闭空间、关系=熟人、异常=记录矛盾、排除雨夜旧公寓/失忆」，而不用改 12 份提示词中的任何一份。
3. **避免硬编码剧情**：约束只给创作边界，不规定 NPC 数量、证据数量、具体人物、具体真相。AI 仍然拥有创作自由；程序只保证三个候选各自使用对应约束。

文件结构：

~~~text
content/constraint-packs/
  default.json
  <包名>.json
~~~

包结构：

~~~json
{
  "schemaVersion": 1,
  "name": "默认场景约束包",
  "enabled": true,
  "buckets": [
    { "id": "caseType", "label": "案件类型", "entries": ["daily 日常", "mystery 悬疑", "murder 本格/犯罪"] },
    { "id": "setting", "label": "场景 / 空间", "entries": ["半封闭空间", "开放城市", "边缘行业", "移动空间"] },
    { "id": "relationship", "label": "关系结构", "entries": ["熟人", "陌生人", "亲属", "交易关系", "旧同事"] },
    { "id": "anomaly", "label": "异常载体", "entries": ["记录矛盾", "时间缺口", "物件消失", "身份错位", "证词对不上"] },
    { "id": "tone", "label": "基调", "entries": ["日常轻推理", "悬疑", "本格", "非典型"] }
  ],
  "exclusions": ["雨夜旧公寓", "失忆", "双胞胎", "日记本"]
}
~~~

运行时：

- 从每个非空桶随机抽 3 个不同词条，组成 A/B/C 三组；桶不足时循环复用。
- 渲染成「【本次程序采样的场景约束】A. ... B. ... C. ... 【排除项】...」注入 scene_generate 的 user message。
- scene-protocol 要求三个候选分别使用 A/B/C，不得合并/交换/换皮。
- 换一批会重新采样，并把上一批候选加入 session 内的排除列表（只用于避重，不写档案）。
- 空包合法：没有词条就不注入约束；不会回填默认词条。

边界：

- 约束包不决定 NPC 数量、证据数量、具体剧情或真相。
- 程序不做「三个候选是否真的不同」的语义判断；只提供结构约束和提示词要求，最终由 AI/玩家判断。
- 约束包是玩家文件，不是代码默认值；删除/重命名通过设置页写文件。

### 8.3 档案历史与套路避重

- 生成前读取已归档案件，生成 historyTopics 和 tropeFingerprint 列表。
- truth-protocol 用 tropeHistory 避免设定/机制/反转三项全同。
- truth-review 把历史套路作为审查输入。
- 历史避重范围可配置；0 表示全部已归档案件。
- 程序只比较 tropeFingerprint 的结构字段，不做正文语义相似度硬判。

---

## 9. 持久化、事务、分支、Journal

### 9.1 存储

| 数据 | 存储 | 说明 |
|---|---|---|
| 案件 / 分支 / checkpoint / 正文 / 状态 | **本地文件** `saves/cases/<案件名>-<短码>/`（`case.json` + `branches/<branchId>.json`）；服务端不可用时回退 IndexedDB mystery-cases-idb → localStorage | 一个案件一个目录、一条分支一个文件；正文与状态按内容寻址共享池只存一份；编码见 `src/game/runtime/case-store-file.ts` |
| Journal calls/turns/events | **本地文件** `saves/cases/<案件>/journals/<runId>.json`；回退 IndexedDB mystery-journals-v2 | 最近 8 个 Run；文件后端生效时不再重复写浏览器存储 |
| 提示词 / 约束包 | content/ 文件 | 通过 /api/content 读写 |
| 壁纸 | saves/wallpapers + localStorage 偏好 | 图片本体在文件，localStorage 只存 active id/明暗/透明度 |
| 日志 | logs/*.jsonl | trace / turns / flow / latest-game / prompts；fail-open |
| 模型配置 | localStorage | 多提供商/模型路由；不预置 Key |

### 9.1b 分支级并行生成（2026-11-21）

- 同一案件的不同分支可以**同时**发起生成：`store` 从「单任务」改成 `activeTasks`（按分支身份），同一分支不允许并发两次。
- `busy` 表示「当前查看的分支是否在生成」；`busyBranchIds` 供侧栏显示多条转圈。
- 只有界面停在任务所属分支时，流式文字与过程条目才写入 store（沿用 `guardedSet` 的分支判定）；后台分支跑完只弹提示、不抢当前视图。
- 文件后端整库快照写改为**串行队列**（`createFileWriter`），避免两条任务并发写时旧快照覆盖新快照。
- 取消按钮只中止「当前分支」的任务。

### 9.2 事务

- 回合前 beginTransaction，克隆 state / transcript / checkpoint 指针。
- 网络错误、JSON 解析失败、Schema 校验失败、状态归约失败 -> rollback。
- 回滚校验 stateHash / transcript 长度 / journalSeq / stateSeq 一致。
- 成功后才 commit 写 checkpoint。
- CaseStore 单写 + 失败回滚，避免双写孤儿。

### 9.3 分支

- 任意 checkpoint 可 forkBranch，生成新 runId / branchId。
- 子分支复制到分叉点的 transcript 前缀，父分支完全独立。
- 切换分支会恢复对应 run 的 state / transcript / journal。
- 重新生成行动回合 = 从上一回合前 checkpoint 分叉 + 同一玩家输入重跑。
- 分支之间**互相独立**：每条分支一份存档文件，删父分支不会连带删子分支（子分支只是把 `parentBranchId` 置空，变成独立分支）；重命名也只改自己，不再连带改子分支标题。
- 「从某处再分一条」只记录出处（`forkFromTurnId`），不是依赖关系；删最后一条分支 = 删案件（走 `deleteCase`）。
- 时间线 UI：只显示**当前分支**的快照轴；案件/分支的浏览、切换、删除、重命名都在左侧栏的案件文件夹里（「…」菜单）；时间线弹窗不再重复一套案件/分支树。

### 9.4 Journal

- 每个 LLM 调用记录 JournalCall：turnId、stage、promptId、model、startedAt、durationMs、ok、tools、tokenUsage、request/response、attempt，以及格式修复归因 kind / repairOfTurnId / repairAttempt / validationCodes。
- 每个可复盘步骤记录 JournalTurn：turnId、turnNumber、stepType、action、body、options、stateDiff、ending。
- 非 LLM 事件记录 JournalEvent：scene_select、difficulty_select、confirm_claim、branch、validation、archive。
- 过程面板按发生顺序展示阶段；阶段在调用开始时实时落条目，完成/失败保留，点节点图标或标题可收起整轮；展开后按「发送给模型 / 工具 Schema / 模型思考 / 工具参数 / 工具调用（模型输出）/ 模型回复」拆分，运行中正文从工具参数 body 流式解码；工具调用条目显示字数，并说明它是同一次模型输出的一部分；思考/回复/工具参数行还会显示各自流式区间耗时（`JournalCall.timing`，区间可能重叠，单分片显示 <0.1s）。条目显示开始时间 `HH:mm:ss`，状态有独立颜色（运行中紫 / 完成绿 / 失败红 / 已停止琥珀）；第二行显示模型「站点 / 模型」，格式修复条目保留「格式修复 · …」标题，校验模型的输入/输出/耗时不再被折叠；故事流回合标题旁显示该回合最后一次主调用的「模型耗时」（不含修复/同步/玩家离开时间）与主模型；行动回合是「格式校验/修复 → 字段完整性/State-Sync」两级校验；换一批用青色标签、重写开场/重新生成用品红标签；不做次数计数，最后一条靠顺序与标签识别。状态/标签外观集中在 `src/game/ui/process-appearance.ts`（`PROCESS_STATUS` / `PROCESS_TAG_*`），过程面板、明细、pending 气泡只查表。程序校验与格式修复都是独立条目（场景候选、蓝图结构/风险带、审查解析、开场结构、行动格式、补丁解析、复盘、裁决、后日谈正文），通过/失败都记录并持久化到 Journal。生成进度卡的阶段节点、复盘运行记录也能展开同一份详情；过程抽屉/进度卡/复盘三处共用 `ProcessTraceDetails`。没有 Journal 时回退 transcript 时间线。准备期（场景候选页、难度页）也有「查看过程」入口，按钮统一用 `ProcessLink`（`data-process-link`）；`resumePrepPage()` 在同一轮开局内不再清空 `process` / `lastOperation` / `prepError`（只清空在已进案后重开新案件的情况），并按 `activeTasks` 重算 busy，切页面回来进度与记录都还在；面板在没建案时标题写「案件：开局筹备中」并隐藏分支行。

---

## 10. UI 与玩家体验

### 10.1 主流程界面

- 大厅：开始新调查 / 继续上次。
- 开局核验（只读 Pre-flight）：大厅「开始游戏」先打开面板，确认约束包 / 11 阶段模型路由 / 14 份提示词版本与就绪状态；确认后才发起 `scene_generate`，面板本身不发请求、不改配置。缺模型时主按钮禁用并可深链到设置对应页签；空 Key / 空约束包 / 缺 content 正文只提醒不阻断。
- 三份卷宗：题材、场景、人物钩子、初始异常，以及「你将扮演」的 playerHook。
- 难度：简单 / 标准 / 困难；显示风险带，但不显示 AP。难度页提供退回入口：候选路线「← 返回三份卷宗」（`backToSceneSelect` 恢复导语 `sceneIntroText`、清空选中与难度，不调模型），自定义路线「← 重写场景」（`backToNewCase` 回新案件页，`customPremise` 回填输入框）；`requestSceneOptions` 开头清空 `customPremise`，抽卷宗不会被误标成「自定义场景」。
- 游戏三栏：调查卷宗（证据/笔记/疑点/人物；人物 tab 顶部「你」卡只显示一句身份，与 NPC 卡同构）、故事流、现场（位置/风险记录/在场人物）。故事流里玩家输入是独立的右侧气泡（不再显示「你」标签）；每条 AI 回复结尾有分支/重新生成图标（无文字，hover 提示）；右侧细轨可点击跳到对应玩家发言，不使用黄色高亮。时间线负责案件/分支切换与快照查看；新建分支/重新生成只放在消息结尾图标，时间线里没有分支/重写文字按钮。
- 阅读体验：故事流无重复头（场景/回合由 HUD 承担），正文限宽 860；连续 `💬` 台词合并成暖色引用块、去中文斜体，`💭` 雾灰虚线；警戒数字只在 HUD，现场只给 `lastRiskReason`；行动栏「行动 + 工具」一行、选项 44px、支持 ✎；证据「引用」、人物「询问」、选项 ✎ 共用输入草稿；HUD「专注」可收起左右两栏（移动端隐藏该按钮）。
- 失败与提示：**所有 AI 生成失败的原因统一显示在顶部居中横幅**（`ErrorBanner`：原因 +「关闭」，不放重试）；重试只在出错的那一步——大厅/换一批阶段行「点击重试」、场景候选与难度页 `PrepFailureCard`、行动回合正文后「重新生成」、复盘/裁决/后日谈弹窗内重提交；提示类 notice 5 秒自动消失，横幅是 fixed 覆盖层、不推挤正文。行动回显：点执行后立即在故事流右侧显示玩家消息（pendingTurn），成功后由 transcript 接替；取消不弹横幅，正文后就地「已停止 + 重新生成」；未提交消息按 case + branch 存在 localStorage，刷新后恢复为「已停止」，成功提交后清除；游玩中的停止按钮也在正文后，非游玩阶段仍在 HUD；所有转圈共用 `SpinRing`（过程面板节点外圈 / 侧栏分支行 / 生成进度步骤 / 进度卡），故事流加载用 `LoadingSpinner`。
- 主题：暗色为默认；日间通过 `html[data-theme='light']` 覆盖 Tailwind `--color-*` 色阶，不直接覆盖 `bg-*`/`text-*` 工具类，保留卡片透明度变量与 hover 过渡。
- 弹层性能：设置 / 过程 / 归档 / 推理等懒加载模块共享同一个 import Promise，并常驻挂载（`open=false` 时内部直接 return null）；首次点击不再等 React.lazy 挂载，避免首帧约 300ms 的卡顿。
- 案件时间线：左栏是案件栏 + 分支树（缩进/连接线表达父子关系，当前分支用左侧琥珀线），右栏是快照轴；点快照就地展开正文；不再使用重复案件名的分支胶囊。
- 底部 Dock：1–4 个纯文本选项 + 自由输入；推理、终局、当前案件时间线、复盘。
- HUD：案件名、场景、难度、回合、过程、档案、设置。顶部「档案」是唯一案件/分支管理入口；点案件卡片即可展开/收起分支。
- 终局：输入主张 + 勾选证据 -> 系统理解卡 -> 确认结算；返回修改不记失败。
- 结局：结果卡、后日谈、揭晓完整真相（失败后主动授权）、从历史分支。

### 10.2 设置 / 治理

- 概览、提示词、流程拓扑、输出 Schema、场景约束包、外观、操作手册、提供商与模型、模型路由。设置里不再重复做档案/案件版本。
- 设置页现在是按需加载的独立 chunk，避免首屏主包过大。
- 提示词页按阶段文件夹管理版本；约束包页按 JSON 文件管理包。
- 删除确认统一走 Portal ConfirmDialog；支持 Esc/遮罩关闭。
- 运行记录（复盘）展示 KPI、turnId 时间线、调用明细、状态变化胶囊。

### 10.3 玩家界面不显示什么

- 不显示 AP / 行动点 / 倒计时 / 步数压力。
- 不显示「还差 X 条关键证据」「你死锁了」。
- 不显示未发现证据、worldTruth、secret、verdictSpec。
- 不在普通回合正文中显示选项列表；选项只在 Dock。
- 不显示上下文占比；该指标只进治理/运行记录。

---

## 11. 当前验证状态

### 11.1 自动化

- npm run typecheck:all：通过。
- npm test：22 个测试脚本全部通过 / 0 失败（domain、分支树、reducer、Prompt、流式、Journal、checkpoint、controller、格式修复、集成、约束包等）。
- 2026-11-20 本轮重构后：typecheck:all / npm test（22 脚本）/ build 通过；浏览器 live 与真实模型 E2E 本轮未复跑。
- npm run build：通过（2026-11-21 实测）。首屏是两块压缩前 271.5 KB + 308.1 KB 的 chunk（gzip 81.8 KB + 100.3 KB）：后者文件名来自共享入口 `branch-display`，实际装的是 React 运行时，不是页面代码；其余懒加载 chunk 均在 100 KB 以下。文件名会随构建变化，判断体积看这两块即可。

### 11.2 真实模型 E2E

- 2026-11-18 收口后回归（`logs/e2e-final/v4-full-closeout.json`）：场景「验货台上的空盒」，8 条证据，真实开局 → 2 个行动 → 真实裁决 win → 后日谈；总耗时 3m36s。
- 2026-11-18 收口后回归（`v4-daily-0npc.json`）：0 NPC 日常「迟到的那把伞」，真实开局 → 1 个行动 → win → 后日谈。
- 2026-11-18 收口后回归（`v4-social-fail-closeout.json`）：连续鲁莽 2 回合，risk 触顶 social_fail，后日谈正常。
- 浏览器终局 UI：错误主张走通「结论有误」ending 卡与后日谈（`screenshots/v4-live-verdict-2026-11-17T19-31-12-757Z/`）。
- 浏览器故障注入（`scripts/game-live-fault.ts`）：断网端点与模拟上游 500 均能显示错误、状态回滚、刷新后恢复 opening fixture，`ok=true`。
- 浏览器面板 smoke（`scripts/game-live-panels.ts`）：过程面板、档案面板、当前案件时间线均可打开；身份卡只显示一句 role（不含分段标签）、案件栏/分支树/手机双 select/快照内联展开均通过，`ok=true`（`screenshots/v4-live-panels-*`）。
- 场景生成错误重试（`scripts/game-live-retry.ts`）：伪造模型只返回 2 个候选 → 错误横幅「重试」→ 第二次 3 个候选 → 场景选择，`ok=true`；生成中大厅卡片转圈/计时；换一批也在内容区显示进度卡；失败记录保留、重试新增条目；过程面板阶段节点可展开/收起，独立条目与调用元信息标注正确；scene_generate 只发 scene-protocol。
- 生成进度/流式回归（`scripts/game-live-stream.ts`）：真相生成 → 审查 FAIL → 修正真相 → 审查 PASS → 写开场逐阶段实时推进；审查阶段过程面板已记录生成真相；写开场与行动回合正文流式上屏；`truthRecordedWhileReviewing=true`、`reviseRecorded=true`、`streamingBodyVisible=true`、`actionStreamingVisible=true`；HUD「大厅」确认返回后 `returnedLobby=true`、`hasContinue=true`；`storyUserBubble=true`、`messageActionCount≥2`、`turnRailPresent=true`、`turnRailItemCount=1`、`turnRailJumped=true`；开场重写改由开场回复结尾的重新生成图标触发，重写后 `openingRewriteVisible=true`、`openingRewriteProcessAppended=true`、`branchProcessRestored=true`（旧记录 + 新分支标记 + 新开场），档案分支列表 `archiveBranches=true`、`archiveBranchActions=true`（分支行继续/重命名/导出/删除，案件行不再有整案继续/导出；当前叶子分支删除后回退父分支；分支删除自动裁剪未引用 journal/state，档案显示本地占用）。
- 浏览器超时回滚（`scripts/game-live-timeout.ts`）：注入 700ms 超时，上游不返回 → 错误横幅含「超时」、turn 仍为 0、正文未落盘；恢复默认超时后「重试」正常提交第 1 回合，`ok=true`。
- 浏览器 State-Sync 故障注入（`scripts/game-live-statesync.ts`）：主模型漏填 unlockedEvidenceIds 且 options 为空 → State-Sync 补登 ev-1 与选项；过程面板可见「同步状态」；刷新后证据/回合仍在，`ok=true`。
- 浏览器取消（`scripts/game-live-cancel.ts`）：行动流式生成中点「取消」→ 错误含「已取消」、turn 仍为 0、正文未落盘；重试后正常进入第 1 回合，`ok=true`。
- 浏览器导入导出（`scripts/game-live-importexport.ts`）：导出分支 JSON → 清空 IndexedDB/localStorage → 刷新空库 → 导入 → 分支出现 → 继续此分支 → 刷新仍恢复，`ok=true`。
- 25 回合长局 + Turn 3 分支：2026-11-18 当前 commit `e8b4787` 复验 PASS（`v4-long-run.json`：25 回合、26 条 transcript、23 个 checkpoint、state 28.9KB；父分支 4 条 transcript 不变）。
- 报告：logs/e2e-final/v4-regression-2026-11-18.json。
- 历史通过：多 NPC 凶案 win/lose、0 NPC 日常 win、单 NPC 激怒后转物证 win、社交崩盘 social_fail；25 回合长局 + Turn 3 分支已在当前 commit 复验。
- 真实模型推理复盘（`scripts/game-live-reasoning.ts`，fixture 蓝图）：`feedback_mind_palace` 正常返回，过程面板显示「复盘字段校验」，`REASONING_OK=true` / `HAS_VALIDATION=true`。
- 已知失败保留：蓝图阶段审查拒绝的一次尝试保留在 logs/e2e-final/v4-full.blueprint-failed.json，不伪装成通过。

### 11.3 浏览器验收

- 提示词版本新建/启用/重命名/删除。
- 约束包新建/改包名保存/删除；文件同步改名。
- 分支时间线从开场节点新建分支，原分支保留。
- Journal 在 IndexedDB 预置记录后刷新仍能读取，不回退 transcript。
- 设置页按需加载后可正常打开。

### 11.4 还没有做的验收

- 提示词的 A/B 质量评估（目前只保证结构与契约，不保证文风最优）。
- 真实模型下的玩家身份自然度（开场是否履历表、NPC 称呼是否性别中立、role 是否像 NPC 公开身份）仍需一局人工复验。


---

## 12. 已知缺口、风险与开放问题

### 12.1 程序硬边界 vs 语义软边界

当前硬边界：

- phase、risk 数值、maxRisk、NPC 态度枚举、证据 ID、accessPath 地点/NPC/前置、选项数量、地点连通、minEvidenceFloor、ending。

当前软边界（主要靠提示词/State-Sync/AI 判断）：

- 什么行为算「明确踩线」的 Risk 语义。
- NPC 态度为什么变化、变化多少。
- 两个案件是否雷同。
- 玩家主张的语义理解。
- 证据是否真的被「发现」而不是正文顺口提到（程序只校验 accessPath 和 ID，不判断叙事是否自然）。

开放问题：

1. Risk 的语义判定是否应该更硬？如果更硬，如何避免把玩家自由探索误判为违规？
2. NPC 最低态度是否应该由程序约束？当前不做硬下限，避免把「人物性格」变成数值规则；但这是否会让 NPC 态度漂移？
3. 证据发现是否应该要求更明确的 accessPath 证据（例如玩家必须明确说「检查某处」）？当前 State-Sync 和 reducer 已做部分硬校验，但正文语义仍由 AI 判断。
4. 「雷同」是否应该完全交给 AI/玩家？当前程序只比较 tropeFingerprint 结构字段，不做正文相似度；这是否足够？

### 12.2 提示词风险

1. **truth-protocol 长度约 6796 字符，当前不压缩、不拆分。** 它不是上下文窗口问题；当前真实模型一次生成 + 一次审查即可通过，没有出现需要靠删规则解决的字段漏填。只有出现具体字段错误时定点修，不做整体瘦身。
2. **truth-review 输出解析**：代码已归一化加粗、全角冒号和换行，提示词也禁止 Markdown；但若模型输出解释性前言，仍可能误判，需要继续观察真实样本。
3. **action protocol 双层**：完整 action-protocol 在 system，user 末尾又加极短协议；这是有意的近场防漏提醒，成本低，保留。
4. **State-Sync 双门控是提示词约束**：程序能校验 accessPath/地点/NPC/前置，但不能确定性判断「正文是否真的写出了事实」；最终仍依赖补丁模型遵守提示词。
5. **scene-protocol 不再吃 gm-rules**：已补「现代中日背景 + 现实解释」边界；若未来改场景协议，需保持这两行，否则会放跑古代/科幻/灵异候选。
6. **工具 Schema 与提示词双重描述**：字段说明在 action-protocol 与 tool-defs 中各一份，需要人工保持一致。
7. **epilogue 运行时摘要**：系统提示已加「只允许使用摘要里的已发现证据/已出场人物」，但模型仍可能越界，需要真实样本复核。
8. **文档与代码同步**：提示词文件、content 版本、prompts.generated、docs 全文四处必须同一轮更新；本次已同步，后续修改容易漂移。
9. **变量占位符**：{{difficulty}} / {{riskBand}} / {{tropeHistory}} / {{blueprintJson}} / {{playerHook}} / {{reviewAdvice}} / {{caseName}} / {{sceneDesc}} / {{outcome}} / {{endingSummary}}；润色时绝不能改名。
10. **玩家身份语义**：程序只硬校验 protagonist 五字段非空；role 是否像 NPC 公开身份、limits 是否真实限制玩家、玩家是否被写成凶手/共犯/死者，仍由审查 AI 与真实模型复验。

### 12.3 约束包风险

1. 采样已经对每个桶做无放回洗牌（Fisher-Yates），A/B/C 在同一桶内不会抽到同一条；只有桶内条目少于 3 条时才循环复用。程序不判断语义是否雷同，只提供结构差异；最终候选差异仍由提示词要求。
2. 桶条目不足时循环复用，可能让 A/B/C 某几个桶完全相同；这是否可接受？
3. exclusions 只是负样本，不保证模型一定避开；是否需要程序侧更强约束？
4. 约束包文件由玩家编辑，可能出现非法 JSON、空桶、重复词条；当前 normalize 会清理，但 UI 是否对所有错误都有可读提示？
5. 约束包是否应该支持「权重 / 必选 / 禁用某桶」？当前故意保持简单，避免变成复杂配置系统。

### 12.4 运行时与持久化风险

1. 长局 transcript 永久保存、不压缩；25 回合已在当前 commit 通过。模型能接受多少、输出多少就交给模型和端点决定，应用层不做 token 预算、上下文占比提示、自动摘要或超窗降级。
2. 真实模型请求默认超时 15 分钟；HUD 已有「取消」按钮，会中止当前请求并同时中止本地代理的上游请求；取消只作用于当前请求，已提交状态不回滚，失败记录可重试。终局结算阶段禁用取消。
3. Journal 最近 8 个 Run、调用 160 / 回合 100 / 事件 100 的上限；超出会裁剪，是否符合「完整可复盘」的承诺需要确认。
4. 导入/导出、刷新恢复已有浏览器级完整链路（导出分支 → 清库 → 导入 → 继续 → 刷新）。
5. 内容 API 依赖 Vite 本地服务；静态部署需要等价后端，否则只能读内置默认。
6. 旧档迁移代码存在，但当前产品不承诺旧档适配；不要把它当作主路径。

### 12.5 测试风险

- 22 个 npm 测试脚本覆盖领域/分支树/归约/Prompt/流式/Journal/checkpoint/controller/集成/约束包。
- 浏览器 fixture、CDP 截图、真实 E2E 不在 npm test 中，需要显式运行。
- 真实模型 E2E 依赖本地 wb2api key；仓库不保存 Key。
- State-Sync 的 mock 覆盖在 engine 集成测试里；浏览器级漏调/漏填、超时回滚、取消、导入导出已签收（`game-live-statesync.ts` / `game-live-timeout.ts` / `game-live-cancel.ts` / `game-live-importexport.ts`）。

---

## 13. 给审查 AI 的具体问题

请优先回答：

1. 当前「程序硬边界 + AI 语义判断」的划分是否合理？有没有该硬却软、该软却硬的地方？
2. 四层视图是否真的没有泄露路径？L0 PlayerView / L1 NarratorStatic / L1 NarratorTurn / L2 审查输入 / L3 JudgeView 的字段是否有交叉污染？玩家身份只有 role 进 UI，五字段进 L1/审查，是否符合「玩家看得简洁、模型看得完整」？
3. 六工具 Schema 与阶段白名单是否有遗漏、重复或可被模型误解的字段？
4. Prompt Builder 的 system / history / current user 组装是否真的干净？有没有旧工具 JSON、options、状态快照偷偷进入？
5. 14 份提示词（含共享 format-repair）中，哪些规则已经过时、互相冲突、重复冗余或可以合并？哪些关键约束缺失？
6. truth-protocol 现有长度下，是否还有具体的字段漏填/引用错误需要定点修？不以“压缩到多少字符”为目标。
7. truth-review 的 PASS/FAIL 解析是否足够鲁棒？如果模型输出解释、加粗、换行，程序会怎么处理？
8. DEFAULT_JUDGE_SYSTEM / DEFAULT_REASONING_SYSTEM 已删除，兜底统一取 prompts.generated；是否还有其他手写 system/协议文本值得收口到单真源？
9. epilogue 现在注入「完整 transcript + 运行时事实」：是否足够约束模型不越界，又是否会诱发逐段复述或上下文过长？
10. 约束包是否真的解决「场景同质化」？采样策略、桶设计、排除项、空包语义是否合理？
11. State-Sync 的审计规则是否会产生误报/漏报？它是否应该更保守，绝不猜测证据解锁？
12. 长局继续游玩时，真实游玩质量（线索节奏、NPC 记忆、复盘可读性）是否随回合数下降？不讨论应用层窗口限制。
13. 当前测试和 E2E 是否足以证明「程序拥有事实主权」？还缺哪些反例测试？
14. 如果只能做三件事，最优先是什么？

---

## 14. 运行与验证

~~~bash
npm run dev
npm run typecheck:all
npm test
npm run build
~~~

真实模型 E2E：

~~~bash
# Key 只在本地环境变量/本机 key 文件中，不写入仓库
npx tsx scripts/game-live-full-e2e.ts
~~~

输出：

- logs/e2e-final/v4-regression-2026-11-18.json
- logs/e2e-final/v4-regression-2026-11-18.log
- screenshots/ 下的 fixture / 内容 UI 截图
- 注意：2026-11-19 未重跑真实模型；本次只跑了 mock/浏览器回归（panels / retry / stream / theme）。最近一次真实模型报告仍是 2026-11-18。

不要做的事：

- 不要提交真实 API Key。
- 不要用旧 AP 脚本结果冒充当前结果。
- 不要把未跑过的 E2E 写成通过。
- 不要把语义相似度、NPC 最低态度、剧情好坏硬编码成程序规则。

---

## 15. 术语表

| 术语 | 含义 |
|---|---|
| CaseBlueprint | 不可变案件蓝图，含真相、地点、NPC、证据、裁决标准 |
| GameState | 程序唯一权威运行状态，无 AP |
| Risk | 全局警戒/鲁莽值，只增不减，触顶 social_fail |
| accessPath | 证据的发现路径：地点/NPC/对峙/文档 + 条件文本 |
| validProofPath | 终局合法证明路径，组内 AND、路径间 OR |
| minEvidenceFloor | 终局最低已发现核心证据数 |
| PlayerView / L0 | 玩家可见视图，零剧透 |
| NarratorStaticView / L1 | 叙事 AI 的静态世界蓝图 |
| NarratorTurnView / L1 | 叙事 AI 的当前盘面 |
| playerHook | 场景候选里的一句玩家入口，决定玩家为什么在现场 |
| Protagonist | 蓝图里的玩家身份五字段；role 玩家可见一行，其余只进模型提示词 |
| L2 审查输入 | truth-review 文件 + 原始蓝图 JSON + playerHook，不是投影类型 |
| JudgeView / L3 | 终局裁判视图 |
| State-Sync | 正文已生成但结构化字段漏填时的补丁层 |
| Constraint Pack | 场景创作边界包，独立词条桶 + 排除项 |
| TropeFingerprint | 跨局套路指纹：设定/机制/反转 |
| Journal | 人话运行记录：调用、回合、事件 |