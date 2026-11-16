# mystery-engine 生命周期审计（qa-lifecycle）

> 审计日期：2026-11-16  
> 代码基线：09434ed（当前 HEAD；本次未改功能代码）  
> 审计性质：只读追踪源码与文档，不修改 src/、store、提示词或测试  
> 验证基线：npm test 487 通过 / 0 失败（13 个测试套件）  
> 目标：按 GameState/GameSession -> scene -> truth -> opening -> turn -> reasoning -> final-call -> accuse -> archive -> checkpoint/branch 追踪实际调用链，并列出文档与代码不一致处。

## 0. 结论摘要
> 2026-11-16 后续修复：LC-08（HumanGate/resume 仅库层）已补 store action、TruthGateModal、暂停快照刷新恢复与可选 truth_confirm 节点；LC-02 的 accessPaths/minimalSolutionPath 已进入 CaseTruth / save_case_outline / validateTruth / NarratorView；LC-12 的 judgeClaim 已带 runId/turn。LC-15 仍建议后续做真相/开场事务边界。详见 `docs/qa-e2e-final-signoff.md`、`docs/治理中心.md`。
>
> 2026-11-16 架构收尾：LC-15 已补 `chooseDifficulty`/`resumeTruth` 会话事务（失败恢复 state/messages/transcript 并删除刚建 CaseInstance）；LC-09 已补 scene / truth Checkpoint；LC-11 档案增加 caseInstanceId/branchId/runId。


当前代码的主干是：

~~~text
Lobby
  -> store.init()
  -> requestSceneOptions() [runTurn stage=scene_generate]
  -> SceneSelect.chooseScene()（只冻结 caseName/sceneName/sceneDesc）
  -> DifficultySelect.chooseDifficulty()
     -> generateTruth() [PipelineRuntime: truth_generate/review/revise + custom]
        -> save_case_outline() 写入 state.caseTruth
     -> checkpointStore.createCase() + RunManifest
     -> startGame() [runTurn stage=opening]
        -> start_game + set_options -> phase=playing
        -> store 写 opening checkpoint
  -> playerAction() [runTurn stage=turn]
     -> autoChargeAp + submit_turn + finishTurn + checkApExhausted
     -> store 写 turn_before/turn_after checkpoint
  -> mindPalaceSubmit() [runTurn stage=reasoning] -> feedback_mind_palace
  -> checkApExhausted() -> phase=final-call（AP=0）
  -> prepareAccusation() [judgeClaim 单次 AI 调用，不是独立解析 AI 阶段]
  -> doAccuseReview() [accuseWithClaim -> accuse() stage=accuse]
     -> accuse tool -> ending -> store 自动归档 case.json
  -> CaseTimelineModal -> CheckpointStore.forkBranch/switchBranch（分支）
~~~

主要结论：

- 正常 UI 路径已经具备 final-call、案件 Checkpoint、分支树、NarratorView、AI 判定主张等能力，**新架构 V2 第 16 节的“当前状态”表已经落后于代码**。
- 文档集合内部存在互相冲突的口径：Phase 1 计划说“叙事模型不看完整 truth”，全链路/新架构 V2 说“叙事模型应看完整世界事实”，代码当前采用后者。
- 实际终局路径是“judgeClaim 单次 AI 判定 -> pendingClaimVerdict -> accuse 叙事回合”，不是“独立解析 AI -> JudgmentEngine 最终判定”；Phase 1 计划/ACCUSE_PROMPT/accuse 工具注释仍按旧口径描述。
- 案件真相的 schema 仍有实现漏洞：save_case_outline 的 targetAliases/conclusionAliases/requiredEvidenceIds 放错层级，模型工具 schema 实际看不到这些字段；这会让“结构化真相 -> 严格 JudgmentEngine”链路名存实亡。
- PipelineRuntime 的 HumanGate/checkpoint/resume 只在库和测试层存在，真相执行器没有 waiting 路径，store/UI 也没有 resumeGenerateTruth 入口，实际游戏不会出现 HumanGate。
- Checkpoint/branch 已经有真实 UI 与持久化，但只覆盖 opening/turn_before/turn_after/reasoning/accuse/fork；文档列出的 scene/truth checkpoint 没有创建。

## 1. 实际调用链（代码级）

### 1.1 大厅与场景生成

| 步骤 | 调用点 | 实际行为 |
|---|---|---|
| 打开 | src/App.tsx:32-45 | phase=lobby 渲染 Lobby；inGame 包含 playing/final-call/ended |
| 开始 | src/ui/Lobby.tsx:42 -> src/store.ts:469-483 | init 重建 newSession，清 history/archived/case 信息，调用 requestSceneOptions |
| 场景 AI | src/engine/game.ts:835-848 | runTurn(stage=scene_generate, countTurn=false)，只暴露 set_scene_options |
| 场景重置 | src/engine/tools/set-scene-options.ts:4-52 | 返回 createInitialState() + phase=scene-select + 3 个 sceneOptions；旧 caseTruth、clues、turnId 全部丢弃 |
| 选场景 | src/store.ts:635-648 | 只写 caseName/sceneName/sceneDesc，随后 enterDifficultySelect；不调用 AI |
| 选难度 | src/store.ts:662-700 | 进入 chooseDifficulty 的 wrap 事务 |

注意：场景生成不是 PipelineRuntime 节点；它只是 runTurn 的一个 stage，scene_select 也不会走 PipelineRuntime 的 human gate。

### 1.2 真相阶段

| 步骤 | 调用点 | 实际行为 |
|---|---|---|
| 真相入口 | src/engine/game.ts:1334-1365 | generateTruth -> runTruthFlow；finally 只清理导演消息，不恢复 state |
| Runtime | src/engine/game.ts:1258-1277 | 每次新建 PipelineRuntime；createMemoryCheckpointStore；executors 来自 createTruthStageExecutors |
| 拓扑范围 | src/engine/game.ts:1237-1243 + src/governance/stage-registry.ts:353-371 | 只取连续 runtime 区间：truth_generate/review/revise + custom |
| 生成 | src/engine/game.ts:1097-1142 | 最多 3 次；AI 只暴露 save_case_outline；applyTool 写入 session.state.caseTruth |
| 审查 | src/engine/game.ts:1144-1153 | reviewTruth 单次调用，PASS/FAIL 由文本正则解析 |
| 修正 | src/engine/game.ts:1155-1202 | 审查失败时最多 2 次；修正后仅结构校验即接受 |
| 暂停 | src/engine/game.ts:1284-1292 | 只有 executor 返回 waiting 时才写 session.pipelinePause；现有 truth executor 从不返回 waiting |

### 1.3 开场阶段

| 步骤 | 调用点 | 实际行为 |
|---|---|---|
| 开场入口 | src/engine/game.ts:864-900 | startGame -> runTurn(stage=opening, countTurn=false) |
| 叙事上下文 | src/engine/game.ts:202 与 875 | buildMessages 和 startGame 都把 formatNarratorView(truth, evidenceSnapshot.director) 放进 system；NarratorView 含完整 truth/murderer/method/NPC secret/all evidence description |
| 工具白名单 | src/engine/game.ts:267-274 | opening 只给 start_game/set_options/add_clue/add_suspicion/add_scene_image/add_easter_egg |
| 状态 | src/engine/tools/start-game.ts:33-51 | phase=playing；AP=maxAp（由 keyEvidence 数量和难度计算，见 LC-06） |
| 兜底 | src/engine/game.ts:883-895 | 漏 start_game 时 retryWithTools；无 options 时 ensureOptions |
| 快照 | src/store.ts:684-692 | startGame 成功后写 opening checkpoint |

### 1.4 普通回合

| 步骤 | 调用点 | 实际行为 |
|---|---|---|
| 玩家行动 | src/engine/game.ts:903-916 | 校验 phase=playing、行动属于当前选项或自由行动、AP>0；然后 runTurn(stage=turn, countTurn=true) |
| 回合事务 | src/engine/game.ts:318-344 | 保存 stateBefore/messagesBefore/msgLogged/narrativeMemory/contextStats；异常全部回滚 |
| 回合身份 | src/engine/game.ts:104-109, 385 | beginTurn 生成 turnId = runId:stage:seq，写入 state.turnId |
| AP | src/engine/game.ts:411, 608-624 | autoChargeAp 在请求前预扣；选项 cost 或自由行动 1 |
| 工具循环 | src/engine/game.ts:429-555 | 最多 4 轮；turn 白名单 submit_turn/add_scene_image/add_easter_egg；submit_turn 成功即结束循环 |
| 原子提交 | src/engine/tools/submit-turn.ts:41-160 | buildSubmitTurn 在 draft 上校验/构建，失败返回原 state；同一 turnId 重复提交早退 |
| 收尾 | src/engine/game.ts:781-800 | finishTurn 更新 lastText/turnCount，并 syncEvidenceDiscovery |
| 快照与 Trace | src/store.ts:262-283, 320-348 | 回合前后 checkpoint、history、turnAppend（含 lastJudgment/evidenceDiscovered） |

### 1.5 推理复盘

| 步骤 | 调用点 | 实际行为 |
|---|---|---|
| 入口 | src/store.ts:712-718 | submitHypothesis -> wrap('reasoning') -> mindPalaceSubmit |
| 阶段 | src/engine/game.ts:926-950 | runTurn(stage=reasoning, countTurn=false, protocol='')；0 AP、不增加 turnCount |
| 工具 | src/engine/game.ts:267-274 | 只给 feedback_mind_palace；漏调时 retryWithTools |
| 反馈 | src/engine/tools/feedback-mind-palace.ts | 写入 mindPalace.mode/feedback |
| 快照 | src/store.ts:270-283 | 写 reasoning checkpoint，不新建 branch/run |

### 1.6 final-call

| 事实 | 证据 |
|---|---|
| AP 归零后 set phase=final-call | src/engine/state.ts:34-50 |
| App 仍渲染主界面（含 final-call） | src/App.tsx:32-45 |
| final-call 只能推理/指控/配图，其他工具拒绝 | src/engine/state.ts:14-24 |
| playerAction 在 final-call 直接 no-op（不能调查） | src/engine/game.ts:903-905 |
| 指控入口始终可见 | src/ui/ReasoningPanel.tsx:49-50, 210-214 |

### 1.7 最终指控与归档

| 步骤 | 调用点 | 实际行为 |
|---|---|---|
| 整理主张 | src/store.ts:721-732 -> src/engine/claim.ts:52-120 | judgeClaim 一次 LLM 调用（stage=judge_claim, promptId=judge-claim）；返回 ClaimReview；不改 state |
| 确认卡 | src/ui/ReasoningPanel.tsx:118-174 | 展示 targetText/conclusionText/citedEvidenceIds/unmappedQuotes；玩家确认后才 doAccuseReview |
| 应用判定 | src/store.ts:793-799 -> src/engine/claim.ts:122-136 | accuseWithClaim 把 ClaimReview 转 ClaimVerdict 写入 state.pendingClaimVerdict，再调用 accuse |
| 叙事回合 | src/engine/game.ts:953-994 | runTurn(stage=accuse, countTurn=true)；给完整 formatTruthMemo + evidence 列表 + 玩家主张 |
| 工具结算 | src/engine/tools/accuse.ts:66-120 | pendingClaimVerdict 优先；否则 JudgmentEngine；finishGame 写 ending/lastJudgment |
| 归档 | src/store.ts:350-392 -> src/archive.ts:71-87 | 写 saves/cases/<case>/case.json；包含 truth、summary、stats、history、evidenceDiscovered |
| 结局卡 | src/ui/Ending.tsx | 读 ending；init 开新局 |

### 1.8 checkpoint / branch

| 事实 | 证据 |
|---|---|
| CheckpointStore 是 localStorage 持久化的 CaseInstance/Branch/Run/Checkpoint 树 | src/domain/checkpoints.ts:43-64, 124-150 |
| 创建 case 在真相成功后 | src/store.ts:675-679 |
| opening checkpoint | src/store.ts:684-692 |
| turn_before/turn_after | src/store.ts:262-268 |
| reasoning/accuse checkpoint | src/store.ts:269-283 |
| 从任意 checkpoint 分支 | src/store.ts:735-762；src/ui/CaseTimelineModal.tsx 分支按钮 |
| 切换分支 | src/store.ts:765-790 |
| 没有 scene/truth checkpoint | store.ts 只创建 opening/turn_before/turn_after/reasoning/accuse/fork；checkpoint kind 虽在 src/domain/checkpoints.ts:4-13 声明 |
| Pipeline checkpoint 与 branch checkpoint 是两套系统 | src/governance/pipeline-runtime.ts 的 PipelineCheckpoint（truth 暂停） vs src/domain/checkpoints.ts 的 Checkpoint（案件分支） |

## 2. 文档与代码不一致（按严重度）

| ID | 级别 | 主题 |
|---|---|---|
| LC-01 | P1 | 叙事模型实际拿到完整 truth / directorView |
| LC-02 | P1 | CaseTruth 文档结构 vs 扁平代码结构 |
| LC-03 | P1 | save_case_outline 结构化字段不在 properties |
| LC-04 | P1 | 正常 UI 终局由 AI pending verdict 决定 |
| LC-05 | P2 | minEvidenceFloor=0 不可达 |
| LC-06 | P2 | AP 预算公式三套说法 |
| LC-07 | P2 | final-call 文档仍写必须 playing |
| LC-08 | P2 | HumanGate/resume 仅有库层实现 |
| LC-09 | P2 | 分支/Checkpoint 文档过期、checkpoint 种类不全 |
| LC-10 | P2 | NarrativeMemory 维护者与 submit_turn 字段不符 |
| LC-11 | P2 | Archive 缺少 CaseInstance/Branch/Run 关联 |
| LC-12 | P2 | judgeClaim 未进入 Run |
| LC-13 | P2 | 操作手册流程画布说明与 UI 相反 |
| LC-14 | P2/P3 | 多份当前状态文档过期 |
| LC-15 | P1/P2 | truth/opening 非事务边界 |
| LC-16 | P3 | directorView/narrativeView 术语冲突 |

### LC-01（P1）叙事模型实际拿到完整 truth 与 directorView，和 Phase 1 计划相反

- 文档主张：
  - docs/重构执行计划.md:22 “不把完整 truth 给叙事模型”
  - docs/重构执行计划.md:25 “directorView 仅用于审查/调试，不进入正文 prompt”
  - src/domain/context-builder.ts:11 “只接收 EvidenceRegistry 的 narrative 视图；director-only / 未发现证据不会进入正文上下文”
  - src/domain/npc-knowledge.ts:6 “secret / 凶手身份进入 hiddenFacts，永不注入叙事模型”
- 代码事实：
  - src/engine/game.ts:202 在 buildMessages 中执行 formatNarratorView(session.state.caseTruth, evidenceSnapshot.director)
  - src/engine/narrator-view.ts:15-35 输出世界真相、凶手/动机、手法、NPC 秘密、全部证据的 label + description（description 即 pointsTo）
  - src/engine/game.ts:204-219 把 settingMemo 交给 buildContext，最终进入 system
- 另一组文档又说这就是目标：
  - docs/全链路运行文档.md:234-236 明确要求 NarratorView 完整世界事实、NPC 秘密、证据内容
  - docs/新架构V2.md:410 同样要求 NarratorView 完整事实
- 结论：代码实现的是“V2/全链路口径”，但 Phase 1 计划、ContextBuilder 头注释、NpcKnowledge 头注释仍按“最小可见视图”描述。需要选定一套口径；否则后续开发者会以为 directorView 受保护，实际它已经在 system prompt 中。

### LC-02（P1）CaseTruth 的文档结构与代码结构不一致

- 文档主张：
  - docs/全链路运行文档.md:43-62：CaseTruth 包含 solution.target/targetAliases/conclusion/conclusionAliases/motive/method/requiredEvidenceIds
  - docs/新架构V2.md:147-190：CaseBlueprint 包含 verdictCriteria、accessPaths、worldTruth 等
  - docs/新架构V2.md:629：案件可在 verdictCriteria 里声明“至少一条核心证据”或“允许零证据”
- 代码事实：
  - src/engine/types.ts:139-181 的 CaseTruth 是扁平结构：caseType/caseName/premise/truth/keyEvidence/npcs/murderer/method/redHerrings/timeline/targetAliases/conclusionAliases/requiredEvidenceIds/minEvidenceFloor/generated
  - 没有 solution，没有 verdictCriteria，没有 accessPaths，没有 CaseBlueprint 类型
  - src/engine/claim.ts:24 的 judge prompt 写“按案件 verdictCriteria / minEvidenceFloor 判断”，但 src/engine/claim.ts:79 只发送 truth JSON；truth 上没有 verdictCriteria
- 影响：文档中的“预生成闭环包/判定 AI 按 verdictCriteria”没有对应数据；判定 AI 只能看 truth + evidence + minEvidenceFloor。

### LC-03（P1）save_case_outline 的 targetAliases / conclusionAliases / requiredEvidenceIds 没有进入 properties

- 代码事实：
  - src/engine/tools/save-case-outline.ts:104 关闭 properties（缩进 4 格的 },）
  - src/engine/tools/save-case-outline.ts:105-119 的 targetAliases / conclusionAliases / requiredEvidenceIds 位于 parameters 根下，而不是 parameters.properties 内
  - src/engine/tools/save-case-outline.ts:120-121 才是 required 与 parameters 结束
- 影响：发给模型的 JSON Schema 不包含这三个字段；模型按 schema 生成时通常不会产出它们。运行时只能在模型“额外”输出时接受，不能依赖。
- 连带影响：src/engine/tools/accuse.ts:85-87 对 generated=true 的真相设置 requireRequiredEvidence: !truth?.generated（即不强制 requiredEvidenceIds）；这进一步让文档中的“requiredEvidenceIds 全 discovered 必赢/缺一 lose”在真实生成案件上退化。
- 建议：把这三个字段移入 properties；补一条 schema-trace 测试，断言 save_case_outline.parameters.properties 包含它们。

### LC-04（P1）最终判定权与文档/提示词不一致：正常 UI 路径由 AI pending verdict 决定

- 文档主张：
  - docs/重构执行计划.md:44 “以 JudgmentEngine 为最终判定；AI result 只作 fallback/叙事”
  - docs/重构执行计划.md:46 “未发现 requiredEvidence 时强制 lose”
  - src/engine/game.ts:826 的 ACCUSE_PROMPT 仍写“最终胜负由引擎依据结构化真相与 EvidenceRegistry 判定”
- 代码事实：
  - src/engine/claim.ts:88-93 的 judgeClaim 由 AI 的 verdict/targetMatched/conclusionMatched/evidenceMatched 组合 success
  - src/engine/claim.ts:122-136 把 ClaimReview 转成 pendingClaimVerdict
  - src/engine/tools/accuse.ts:95-120 pending 优先；只有 pending 不存在时才用 JudgmentEngine
  - src/engine/tools/accuse.ts:86 对 generated 真相关闭 requireRequiredEvidence
  - src/engine/tools/accuse.ts:120 记录 decidedBy=ai-judge
- 影响：正常“整理主张 -> 确认卡 -> 提交裁决”路径实际是 AI 判定；JudgmentEngine 只是 fallback/旧路径。文档和工具描述会让审查者误以为程序仍是唯一裁判。

### LC-05（P2）minEvidenceFloor=0 在代码中不可达

- 文档/ schema 主张：
  - docs/新架构V2.md:629 “允许零证据凭结论”
  - src/engine/tools/save-case-outline.ts:48-50 明确“简单案件可设 0 明确允许零证据凭结论”
- 代码事实：
  - src/engine/claim.ts:60：evidenceFloor = Math.max(1, Number(truth?.minEvidenceFloor ?? 1))
  - src/engine/tools/accuse.ts:96：evidenceFloor = truth ? Math.max(1, Number(truth.minEvidenceFloor ?? 1)) : 0
- 影响：0 被强制抬到 1；零证据案件无法按文档判定。

### LC-06（P2）AP 预算公式与文档不一致

- 文档主张：
  - docs/全链路运行文档.md:194：开场 AP=5
  - docs/新架构V2.md:556：初始 AP 由案件规模/难度决定（micro 5 / standard 7 / deep 9，简单 +2，困难 -1）
  - README.md:214：AP 上限 5
- 代码事实：
  - src/engine/tools/start-game.ts:37-39：keyCount = caseTruth.keyEvidence.length；difficultyAdjust 简单 +1、困难 -1；maxAp = Math.max(4, Math.min(10, 5 + (keyCount >= 6 ? 2 : keyCount >= 5 ? 1 : 0) + difficultyAdjust))
  - 没有 case scale / micro/standard/deep 字段
  - src/engine/tools/shared.ts:64-67 初始 AP/maxAp=5
- 影响：不同文档给出三套 AP 规则；实际标准 5 条证据案件为 6 AP，简单 5 条为 7，困难 5 条为 5，复杂案件最高 10。UI/测试/策划无法按文档预测。

### LC-07（P2）final-call 的文档仍按“必须 playing”描述

- 文档主张：
  - docs/全链路运行文档.md:413：程序硬边界“phase 必须是 playing”
- 代码事实：
  - src/engine/state.ts:34-50 AP=0 时 phase=final-call
  - src/App.tsx:32 明确渲染 final-call
  - src/engine/state.ts:19 final-call 允许 feedback_mind_palace/accuse/add_scene_image
  - src/engine/game.ts:903-905 playerAction 在非 playing 直接 no-op
- 影响：全链路文档的第 9.4 节会让读者以为 final-call 不能提交指控；实际 final-call 是设计中的最后决断阶段。新架构 V2:533/567 的口径才与代码一致。

### LC-08（P2）HumanGate / truth 流程 resume 只存在于库层，游戏生命周期没有入口

- 文档主张：
  - docs/治理中心.md:157 “PipelineRuntime 按拓扑执行真相段（含 HumanGate + checkpoint/resume/retry + RunManifest）”
  - docs/重构执行计划.md:78 将 HumanGate/checkpoint/resume 标为完成
- 代码事实：
  - src/engine/game.ts:1258-1270：runTruthFlow 每次 new PipelineRuntime({store: createMemoryCheckpointStore()})；store 不跨调用复用
  - src/engine/game.ts:1097-1202 的 truth executor 只返回 ok/failed，没有 waiting
  - src/engine/game.ts:1284-1292 只有 waiting 才设置 session.pipelinePause
  - src/engine/game.ts:1371-1390 定义 resumeGenerateTruth，但 src/store.ts 与 src/ui 没有任何调用；grep 只见定义与注释
  - src/engine/pipeline-protocol.ts:48 要求 difficulty-select 才能恢复，但 store 没有恢复动作
- 影响：正常游戏不会出现 HumanGate；如果未来自定义 executor 返回 waiting，generateTruth 会抛 TruthError，玩家没有 UI 恢复路径，checkpoint 也会随函数返回丢失。

### LC-09（P2）分支/Checkpoint 文档严重落后于代码，且 checkpoint 种类不完整

- 文档主张：
  - docs/全链路运行文档.md:615 “当前没有真正的任意节点分支”
  - docs/新架构V2.md:819 “分支 无”
  - docs/新架构V2.md:733 列出的 Checkpoint kind 包括 scene/truth/opening/turn_before/turn_after/reasoning/accuse
- 代码事实：
  - src/domain/checkpoints.ts:43-64 定义 CaseInstance/Branch/Run/Checkpoint；124-150 localStorage 持久化
  - src/domain/checkpoints.ts:213-256 forkBranch；src/store.ts:735-790 branchFromCheckpoint/switchBranch
  - src/ui/CaseTimelineModal.tsx 提供“从这里分支/切换到此分支”按钮
  - 实际只创建 opening（src/store.ts:686-692、855-860）、turn_before/turn_after（262-268）、reasoning/accuse（269-283）、fork（checkpoints.ts:237）；没有 scene/truth checkpoint
- 影响：文档告诉读者“无分支”，实际 UI 已有分支；同时实际树不覆盖 scene/truth，和 V2 的“每个关键阶段都是快照”仍有差距。

### LC-10（P2）NarrativeMemory 的维护者与 submit_turn 字段不一致

- 文档主张：
  - docs/新架构V2.md:197-216：NarrativeMemory 由 submit_turn 提供本回合一句客观摘要和 NPC 态度/证词增量
  - docs/新架构V2.md:420-440：submit_turn 包含 turnSummary、npcDeltas、apRefund
- 代码事实：
  - src/engine/tools/submit-turn.ts:189-217 的 schema 只有 clues/unlockedEvidenceIds/notes，之后的 suspicions/links/...；没有 turnSummary/npcDeltas/apRefund
  - src/domain/context-builder.ts:566 起的 buildContext/mergeNarrativeMemory 从被裁掉的消息中提取 action/body、NPC 引语（正则 extractNpcQuotes）和未解疑点
  - src/engine/game.ts:167-177 trimHistory 调用 mergeNarrativeMemory
- 影响：NarrativeMemory 实际是“消息裁剪推导”，不是 submit_turn 提供的摘要；NPC 态度字段不存在；文档与实现需要统一。

### LC-11（P2）归档没有 CaseInstance/Branch/Run 关联，分支树也不随档案导出

- 文档主张：
  - docs/新架构V2.md:218-240 与 640-672：CaseInstance -> Branch -> Run -> TurnCheckpoint/Call，导出按案件/分支/Run
  - docs/全链路运行文档.md:10.1：档案 case.json + 回放 + truth
- 代码事实：
  - src/archive.ts:19-49 的 ArchiveEntry 只有 id/date/caseName/sceneName/sceneDesc/caseSceneDesc/difficulty/result/title/summary/turns/clues/keyClues/history/truth/evidenceDiscovered/images，没有 caseInstanceId/branchId/runId
  - src/store.ts:357-382 归档只写上述字段
  - 分支树在 src/domain/checkpoints.ts 的独立 localStorage 键 mystery-checkpoint-cases-v1，不在 case.json
- 影响：档案库无法从 case.json 恢复分支；清理浏览器缓存后分支树与档案分离；V2 的“按案件/分支/Run 导出”未实现。

### LC-12（P2）judgeClaim 的调用没有 runId/turn，Run 聚合会落到“未标记 Run”

- 文档主张：
  - docs/新架构V2.md:640-645：Run 是 CaseInstance -> Branch -> Run -> TurnCheckpoint -> Call
  - docs/全链路运行文档.md:10.1：每次 AI 请求有 stage/prompt/model/参数/请求/响应/耗时
- 代码事实：
  - src/engine/claim.ts:79 调用 chatCompletion 时 opts 只有 stage/promptId/temperature/maxTokens，没有 runId、turn
  - src/engine/llm.ts 的 recordTrace 使用 opts.runId ?? null、opts.turn ?? null
  - src/store.ts:721-732 的 prepareAccusation 不经过 wrap，也没有 checkpoint
- 影响：最终判定调用在 trace 中 runId=null，无法按 Run 归档；确认卡之前的 AI 调用不在 CaseInstance/Branch 树中。审计/导出链路不完整。

### LC-13（P2）操作手册的流程画布说明与代码相反

- 文档主张：
  - docs/操作手册.md:83：节点悬停右侧 ↑↓/复制/删除（所有节点）
  - docs/操作手册.md:102：审查节点默认分支 -> 开场；条件分支 review.pass=false -> 真相修正
- 代码事实：
  - src/ui/PipelinePanel.tsx:386：editable 仅 isNodeRuntimeExecutable(node)
  - src/governance/stage-executors.ts:54-61：scene/opening/turn/reasoning/accuse/archive 是 state-machine；只有 truth/custom 是 runtime
  - src/governance/stage-registry.ts 的 createDefaultPipeline：truth_review 的 FAIL 分支 -> truth_revise，PASS 分支 -> END_NODE；没有“默认分支 -> 开场”
- 影响：用户按操作手册拖拽状态机节点会被 UI 阻止；按分支示例配置会得到与默认拓扑不同的路径。治理中心.md:155-156 的说明才是与代码一致的。

### LC-14（P2/P3）多份“当前状态”文档已过期，互相打脸

以下不是单个实现缺陷，而是文档维护问题；它们会让后续 AI/开发者按错误前提改动：

- docs/新架构V2.md:813-824 的“当前实现与目标差距”表：
  - “叙事 AI 完整世界观 = 简化叙事摘要”已过期；代码 src/engine/game.ts:202 使用 formatNarratorView（完整事实）
  - “玩家随时指控 = 受旧 accuseAvailable 影响”已过期；src/ui/ReasoningPanel.tsx:49-50/210-214 始终可点
  - “判定 = JudgmentEngine + AI fallback”已过期；正常路径是 AI judge -> pendingClaimVerdict（src/engine/claim.ts:88-93, src/engine/tools/accuse.ts:95）
  - “分支 = 无 / 走不通 = 无回溯”已过期；src/domain/checkpoints.ts 与 src/store.ts:735-790 已实现
  - “AP = 固定 5”已过期；src/engine/tools/start-game.ts:37-39 动态
  - “AP=0 = 行动禁用但仍 playing”已过期；src/engine/state.ts:34-50 为 final-call
- docs/全链路运行文档.md:564 的“玩家随时最终指控 = 受 accuseAvailable/AP 影响”已过期；UI 始终可点。
- docs/全链路运行文档.md:359-390 的“独立解析 AI”阶段不存在；代码是 judgeClaim 单次调用（src/engine/claim.ts:52-120），新架构 V2:81-90 也明确“不再设置独立解析 AI 阶段”。
- docs/架构审查文档.md:361/502/693 仍说普通回合使用 formatNarrativeMemo + narrative view；代码是 formatNarratorView + director view（src/engine/game.ts:202）。该文档自己也标注是“审查草稿”，但时间上已落后。
- README.md:214/251 仍把 AP 上限写死 5、指控框开放条件写成 complete/AP 耗尽；与 src/engine/tools/start-game.ts:37-39、src/ui/ReasoningPanel.tsx:49-50/210-214 不一致。
- docs/重构执行计划.md 仍把 Phase 1/2/5 标成已完成，但 1.1 的验收和 1.3 的 actionId 等仍与代码不完全一致；它更适合作为历史计划，不应作为当前行为说明。

### LC-15（P1/P2）真相阶段和开场阶段不是事务边界

- 文档主张：
  - docs/全链路运行文档.md 第 5.4 节：真相成功后锁 caseTruth
  - docs/重构执行计划.md 第 0 节：失败回滚；每个 Phase 失败保留上一个 commit
- 代码事实：
  - src/engine/tools/save-case-outline.ts:154-161 在第一次收到真相时就写入 state.caseTruth 和 evidenceDiscovered
  - src/engine/game.ts:1358-1363 generateTruth 的 finally 只 cleanupDirectorMessages（消息），不恢复 state
  - src/store.ts:411-413 的 wrap catch 只设置 busy/error，不恢复 stateBefore
  - src/store.ts:676-683 先 createCase，再 await startGame；startGame 失败会留下没有 opening 的 CaseInstance
- 影响：真相审查/修正失败或开局失败后，重试会带着半成品 caseTruth/孤儿 CaseInstance 进入下一次流程；与“成功后锁定/失败回滚”的文档承诺不一致。建议在 chooseDifficulty 外包一层 state/caseInstance 事务（失败恢复 stateBefore 并清理刚创建的 case）。

### LC-16（P3）文档/代码术语冲突：directorView 与 narrativeView

- 代码里有两套证据视图：
  - src/engine/evidence.ts 的 buildEvidenceSnapshot 同时返回 narrative（visible）和 director（全部）
  - src/engine/game.ts:202 把 director 传给 formatNarratorView；src/engine/context-builder.ts 只接收 narrative
- 文档没有统一说明“directorView 可以进入 NarratorView，但不能进入 PlayerView”，导致 Phase 1 计划与 V2 文档对“directorView 不进 prompt”产生直接冲突。
- 建议在术语表明确：
  - PlayerView：绝不包含 secret/pointsTo/director-only
  - NarratorView：可以包含完整 world truth + 全部 evidence（V2 当前口径）
  - ReviewerView：CaseTruth + review checklist
  - directorView 只是 EvidenceRegistry 的全量视图，不是“禁止进入 prompt”的同义词

## 3. 建议的最小修复顺序（不修改代码，仅建议）

1. 先统一证据/真相权限口径：确定 NarratorView 是否允许完整 truth；若允许，删除 Phase 1 计划/ContextBuilder/NpcKnowledge 的旧注释，并把 directorView 改名为 allEvidenceView 避免歧义。
2. 修复 save_case_outline schema 层级；补 schema-trace 测试断言 properties 包含 targetAliases/conclusionAliases/requiredEvidenceIds。
3. 明确终局判定权：如果 V2 的 AI judge 是产品选择，就更新 Phase 1 计划/ACCUSE_PROMPT/accuse 注释；如果要保留 JudgmentEngine 最终权，则 accuse 工具不能让 pendingClaimVerdict 覆盖。
4. 修 minEvidenceFloor 的 0 语义；补 claim/accuse 单测。
5. 把 AP 公式写入单一文档并从 start-game.ts 导出常量/测试，避免三套数字。
6. 决定 HumanGate 是否真的要在游戏中可用；如果不要，删除治理中心/重构计划的“已实现”描述；如果要，补 store action + UI gate + checkpoint 持久化。
7. 补 scene/truth checkpoint，或把 V2 的 checkpoint kind 文档改成实际种类。
8. 给 judgeClaim 传 runId/turn，并把它纳入 CaseInstance/Branch 的调用记录；否则 Run 视图会漏最终判定调用。
9. 统一“解析 AI / 判定 AI”术语：当前代码只有 judgeClaim 一次调用，全链路第 9.2 节的独立解析 AI 已不存在。
10. 归档 case.json 增加 caseInstanceId/branchId/runId（或明确归档只保存结局快照，不承担分支恢复）。

## 4. 验证与限制

- 本报告基于静态代码追踪；未调用真实模型，未对 UI 做点击 E2E。
- npm test 在当前基线运行结果：487 通过 / 0 失败（13 个套件：pipeline 84、edge 62、schema-trace 35、domain 56、graph 5、turn 48、context 53、operator 67、QA-D 49、narrator 7、claim 6、checkpoint 10、evidence-turn 5）。
- 现有测试覆盖的是“正常路径/库级行为”；本报告列出的文档冲突和生命周期缺口多数没有对应的负路径测试。
- 本报告不修改任何源码；如与已有 QA 报告冲突，以当前 HEAD 代码与本报告引用的行号为准。
