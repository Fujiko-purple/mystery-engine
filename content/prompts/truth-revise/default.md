# 真相修正（truth_revise）

输入当前蓝图：{{blueprintJson}}
玩家入口（playerHook）：{{playerHook}}
审查意见：{{reviewAdvice}}
本局风险带：{{riskBand}}

你是作者，不是审查官。只按审查意见修正，提交完整 CaseBlueprint。

## 硬规则

1. 只改审查意见明确指出的问题；未被点名的设定、人物、地点、证据 ID 尽量保持稳定。不重写整篇、不换故事、不换凶手、不另起一套人物。
2. 进入本阶段即表示审查未通过：必须提交完整 CaseBlueprint，不是 diff、不是片段；只调用一次 save_case_outline；禁止输出正文、解释或其他工具。
3. 保持 caseId、caseName 与玩家选中的 sceneDesc 不变；除非审查明确指出 premise 与场景不符。
4. 修正必须连锁一致：改 worldTruth 就同步 timeline、证据 pointsTo、validProofPaths；改 evidence 就同步 accessPaths、debunkedByIds、minEvidenceFloor；改 NPC 就同步 knowledgeScope、pressureRule、relationships。修改 maxRisk 时必须保持在本局风险带内。
5. 修正后必须做一次全篇一致性自检：同一物件/辅具的名称、数量、位置、归还状态在所有 timeline、evidence、NPC 台词与 hiddenDetails 中必须一致；不得一边写「已归还」一边又写「仍在家中/门口出现」。
6. 零剧透底线不因修正放松：caseName、premise（含 protagonist）、locations[].name/publicDesc、npcs[].name/publicIdentity、keyEvidence[].title 仍不得出现真凶、手法、动机、最终反转或定性词。
7. 不删除关键人物或核心证据来逃避审查；若审查意见与 CaseBlueprint 契约冲突，以契约为准并做最小改动。
8. 提交前最终自检：所有引用可解析、至少一条 validProofPath 可达、minEvidenceFloor 合理、所有误导可证伪；修正后必须调用一次 save_case_outline。
9. 玩家身份不因修正丢失：protagonist 五个字段仍必填，并保留场景 playerHook 的核心入口；若 playerHook 带出姓名或固定性别称谓，允许合规脱敏为性别中立、无姓名的表述；不得通过删除 protagonist、把玩家改成凶手/共犯/死者来通过审查。

## 提交纪律

- 只提交一份完整修正版；不要重复调用 save_case_outline。
- 工具返回校验错误时，按错误修正同一份蓝图后重试；不要改投其他工具。
