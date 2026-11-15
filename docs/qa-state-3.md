# QA-A3 final-call / Checkpoint / CaseInstance-Branch / replayArchive 缺陷清单

- 日期：2026-11-15
- 任务：状态/分支测试工程师（只读检查）
- 仓库：mystery-engine
- 基线：61ec743（工作区含并行任务未提交改动）
- 环境：Windows / Node v22.23.2 / npm 10.9.8
- 模型：**未调用真实 LLM**。使用 __setChatTransportForTest 注入确定性响应；Checkpoint 使用真实纯逻辑 + 内存 localStorage 桩。
- 方法：临时探针脚本 scripts/_qa-branch-temp.ts（已删除）+ 现有 checkpoint-test + 静态代码审查。

## 结论

**未通过本范围出口标准：发现 8 个缺陷（P2 5 个、P3 3 个）**。正常路径大部分可用，但 final-call 的底层工具边界、Checkpoint 所有权校验、分支恢复上下文清理和 replayArchive 起始场景不一致需要修复。

正常路径通过：

- AP0：playing → final-call、final-call 的 playerAction no-op、mindPalaceSubmit 仍可推理、accuse 可结算、AP 恢复 → playing。
- Checkpoint 创建/追加/fork/manifest/新实例重载：通过；checkpoint-test 10/10。
- branchFromCheckpoint：能新建分支并恢复 state；switchBranch：能恢复分支最新快照。
- replayArchive：正常档案可进入 playing，复用 caseName，生成 opening checkpoint。
- npm test：487 通过 / 0 失败（13 个套件）；npm run typecheck：通过；npm run build：通过。

## 缺陷清单

| ID | 等级 | 缺陷 | 证据/影响 | 建议 |
|---|---|---|---|---|
| QS-01 | P2 | final-call 的 applyTool 没有工具白名单，仍可执行 add_clue 等改状态工具 | src/engine/state.ts:14-18 只拦截 ended；探针：checkApExhausted 后 applyTool(finalCall,"add_clue",...) 返回 ok=true，clues 增加 | final-call 只允许 reasoning/accuse/只读笔记相关工具；在 applyTool 或工具元数据增加 phase 白名单 |
| QS-02 | P2 | final-call 中 start_game 可把状态重置回 playing，AP 回到 5 | src/engine/tools/start-game.ts:17-25 只处理 playing/ended，final-call 落入正常分支；探针：applyTool(finalCall,"start_game",{difficulty:"标准",sceneName:"重生"}) => ok=true, phase=playing, ap=5 | start_game 明确拒绝 final-call；最好复用终局 phase 判定函数，避免再漏 |
| QS-03 | P2 | appendCheckpoint 不校验 checkpoint.branchId / checkpoint.runId 是否匹配目标分支/Run | src/domain/checkpoints.ts:183-191 只检查 caseInstanceId；探针把 branchB 的 checkpoint 追加到 branchA，以及 runId="missing-run" 的 checkpoint 追加到 run-1，均被接受 | 追加前校验 checkpoint.branchId === branchId 且 checkpoint.runId === runId；必要时同时校验 checkpoint 对象结构 |
| QS-04 | P3 | createCheckpoint 对 messages[].toolCalls[].args 只做浅拷贝，嵌套数组/对象仍共享引用 | src/domain/checkpoints.ts:107-111 使用 { ...t.args }；探针：修改原始 args.clues[0].text 后，checkpoint 内文本也变成「被外部改掉」 | 使用 JSON 深拷贝或 structuredClone 克隆 args；SnapshotMessage 尽量统一不可变快照 |
| QS-05 | P3 | CheckpointStore 加载 localStorage 时不校验 CaseInstanceRecord 形状 | src/domain/checkpoints.ts:130-138 只检查 caseInstanceId；无 branches 的坏记录会被放进 Map，随后 appendCheckpoint/forkBranch 读取 record.branches 时抛异常 | 加载时做版本 + shape 校验，非法项丢弃；至少保证 branches/runs/checkpoints 为数组 |
| QS-06 | P2 | branchFromCheckpoint / switchBranch 恢复快照时保留当前 session 的 pipelinePause 等流程上下文 | src/store.ts:749-750、782-784 使用 { ...s.session, ... }，未清除 pipelinePause；探针设置 pipelinePause 后 branchFromCheckpoint，恢复出的 session.pipelinePause 仍然存在 | 恢复时显式设置 pipelinePause: undefined；同时考虑清空 evidenceSnapshot / lastContextStats 等派生字段，避免跨分支污染 |
| QS-07 | P2 | replayArchive 的 sceneDesc 使用档案的结局场景描述，而不是开局场景描述 | src/store.ts:832-839 复用 entry.sceneDesc；而归档时 src/store.ts:355-360 写入的是结局时 current sceneDesc。探针 entry: caseName=旧书店、sceneName=终点店、sceneDesc=终点描述 => 重玩 state: sceneName=旧书店、sceneDesc=终点描述 | 档案增加 startSceneName/startSceneDesc（或 opening checkpoint 快照）；replay 从开局快照恢复，不要拿结局字段充当开局描述 |
| QS-08 | P3 | replayArchive 在 startGame 之前就创建 CaseInstance，开局失败会留下孤儿案件 | src/store.ts:845-847 先 createCase/attachManifest，之后 848-858 才 await startGame；探针让 transport 网络失败，checkpointStore.listCases() 从 2 增到 3 | 把 createCase 移到 startGame 成功后，或失败时清理刚创建的 CaseInstance |

## 附加观察（未计入上述 8 个缺陷，但建议一并修）

- QS-O1（P3，UI 刷新）：CaseTimelineModal 的 record 只依赖 caseInstanceId/turnCount（src/ui/CaseTimelineModal.tsx:13-14）。从当前回合的 checkpoint 分支时 turnCount 不变，新分支不会重新读取，直到下一次 turnCount 变化。应显式加入 branchId 或 checkpoint 版本号，或让 branchFromCheckpoint 递增一个 treeRevision。
- QS-O2（P3，快照恢复）：SnapshotMessage 没有 tool_call_id；branchFromCheckpoint/switchBranch 重建 messages 时也不恢复工具结果 ID。store 正常压缩后的历史通常不含 tool 消息，所以当前路径未复现；一旦从含工具结果的 checkpoint 恢复，下一次 LLM 请求可能形成孤儿 tool_calls。
- QS-O3（P3，持久化）：CheckpointStore.persist 捕获 localStorage 配额异常后静默，内存树仍在但刷新后丢失；分支树没有“保存失败”提示。属于产品级容错边界，不是本轮新回归。
- QS-O4（P3，manifest）：attachRunManifest 不校验 manifest.runId 与目标 runId 一致，调用方可把错误 manifest 挂到 Run 上；当前 store 调用路径总是一致。

## 临时探针结果

命令：npx tsx scripts/_qa-branch-temp.ts（已执行并删除）

结果：15 通过 / 9 失败。

失败断言：

- final-call add_clue 应被拒绝（实际 accepted）
- final-call start_game 不应复活（实际 ok=true, playing, AP5）
- appendCheckpoint 应拒绝 branchId mismatch（实际 accepted）
- appendCheckpoint 应拒绝 runId mismatch（实际 accepted）
- checkpoint toolCall 嵌套 args 应深拷贝（实际被外部 mutation 污染）
- 损坏 checkpoint tree 应安全处理（实际抛异常；坏记录进入内存树）
- branchFromCheckpoint 应清除 stale pipelinePause（实际仍存在）
- replayArchive 应使用开局描述（实际 sceneDesc=终点描述）
- 失败 replay 不应创建孤儿 CaseInstance（实际 cases 2→3）

通过的断言：AP0 final-call 状态、playerAction no-op、mindPalaceSubmit/accuse、Checkpoint fork/persistence、branchFromCheckpoint state、switchBranch 最新快照、正常 replayArchive phase/name/opening checkpoint。

## 命令与环境

| 命令 | 结果 | 说明 |
|---|---|---|
| npx tsx scripts/checkpoint-test.ts | 通过 10/10 | 现有 Checkpoint 单测 |
| npm test | 通过 487/487 | 当前 13 个测试套件全部通过；QA 探针未纳入永久测试 |
| npm run typecheck | 通过 | src |
| npm run typecheck:all | 失败（外部 scratch） | scripts/_qa-ui2.ts 大量隐式 any / 参数个数错误；非本轮新增、非产品源码 |
| npm run build | 通过 | Vite 有既有警告，无构建错误 |
| 临时探针脚本 | 已删除 | 未新增永久测试文件 |

## 边界/未覆盖

- 未调用真实 LLM；final-call 的 AI 文案质量、UI 倒计时/按钮渲染不在本轮。
- 未做浏览器点击 E2E；CaseTimelineModal 的 QS-O1 为静态代码判断，未做真实 DOM 复现。
- 未覆盖 localStorage 配额满、IndexedDB 迁移、进程崩溃时 checkpoint 写入中断。
- 未覆盖多个 Run 共享同一分支、分支删除、分支导出、跨案件 fork 的 UI 入口。
- 现有 checkpoint-test 只测正常 fork/manifest；未覆盖本报告 QS-03/04/05/06/08 的负路径。

## 文件

- 临时探针：scripts/_qa-branch-temp.ts（已删除）
- 报告：docs/qa-state-3.md
- 未修改功能代码；未修改其他并行 QA 的脚本。
