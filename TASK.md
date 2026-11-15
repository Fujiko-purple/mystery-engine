# TASK：accessPaths / minimalSolutionPath（文档契约落地）

工作目录固定为当前文件所在目录（worktree）。只改本 worktree，不碰主仓库。

## 必读
- docs/新架构V2.md 第 3.1 节（CaseBlueprint）、第 12.1/12.2 节
- docs/全链路运行文档.md 第 8.3 节、第 12.2 节、第 3 节
- src/engine/types.ts（CaseTruth / CaseTruthEvidence）
- src/engine/tools/save-case-outline.ts
- src/engine/tools/shared.ts（validateTruth）
- src/engine/narrator-view.ts
- src/engine/prompt.ts（formatTruthMemo；只读参考）
- scripts/schema-trace-test.ts（schema 断言写法）

## 目标（只做这些）
1. 在 src/engine/types.ts 增加：
   - `CaseAccessPath`：{ id?: string; sourceType: 'npc' | 'location' | 'item_combine'; sourceId: string; conditionText: string; blockedWhenHostile?: boolean }
   - `CaseTruthEvidence.accessPaths?: CaseAccessPath[]`
   - `MinimalSolutionPath`：{ description: string; requiredEvidenceIds: string[]; estimatedAp?: number }
   - `CaseTruth.minimalSolutionPath?: MinimalSolutionPath`
2. save_case_outline 的 JSON Schema：
   - keyEvidence.items.properties 增加 accessPaths（array，sourceType/sourceId/conditionText 必填，blockedWhenHostile 可选）
   - 顶层 properties 增加 minimalSolutionPath（description/requiredEvidenceIds 必填，estimatedAp 可选）
   - 描述里写明：accessPaths 只用于设计审查，不是运行时死锁检测；minimalSolutionPath 必须是「至少一条完整可玩解法」。
3. executor 落盘前规范化：
   - 每条证据的 accessPaths 过滤空项、sourceType 非法则丢弃或报错（选择：validateTruth 报错，executor 只 trim）
   - minimalSolutionPath trim；requiredEvidenceIds 去重
4. validateTruth 增加校验：
   - accessPaths.sourceType 必须是三种之一；sourceId/conditionText 非空
   - accessPaths.id 若给则同证据内唯一
   - minimalSolutionPath 若给：description 非空；requiredEvidenceIds 每个必须引用存在的 keyEvidence.id；estimatedAp 若给必须 >0
   - 不把 accessPaths/minimalSolutionPath 设为必填（兼容旧档案/测试夹具）
5. narrator-view.ts：每条证据若有关联的 accessPaths，追加一行「解锁路径：[sourceType]sourceId — conditionText（敌对时阻断）」；不得输出 verdictCriteria / minimalSolutionPath。
6. 新增 scripts/access-paths-test.ts（纯逻辑，不调 API），至少覆盖：
   - save_case_outline.parameters.properties.keyEvidence... 含 accessPaths；顶层含 minimalSolutionPath
   - validateTruth 拒绝非法 sourceType / 空 sourceId / 引用不存在的 evidence id
   - executor 保存后 accessPaths/minimalSolutionPath 被保留并 trim
   - formatNarratorView 含解锁路径、不含 verdictCriteria / minimalSolutionPath
   - 旧 truth（无新字段）仍通过 validateTruth
7. package.json 的 test 链末尾追加 `&& tsx scripts/access-paths-test.ts`。
8. docs/全链路运行文档.md 的真相产出结构里补 accessPaths/minimalSolutionPath 两行；docs/新架构V2.md 若与实现有差异，只做最小同步。

## 禁止
- 不要改 src/engine/game.ts、src/engine/prompt.ts、src/engine/claim.ts、src/engine/tools/accuse.ts、src/store.ts、src/ui/**（其他人负责）。
- 不要改测试基线数字以外的旧测试；不要删除任何旧断言。

## 验收
- npm run typecheck:all
- npm test（全部通过，包括新脚本）
- git add -A && git commit -m "feat(truth): accessPaths 与 minimalSolutionPath 契约落地"
- 最终报告写：改了哪些文件、测试通过数、commit hash、遗留风险。
