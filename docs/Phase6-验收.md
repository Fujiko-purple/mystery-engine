# Phase 6 验收报告（当前轮）

## 结果

- npm run typecheck：通过
- npm run typecheck:all：通过
- npm test：408 通过 / 0 失败
  - pipeline 84
  - edge 60
  - schema-trace 35
  - domain 56
  - graph 5
  - turn 48
  - context 53
  - operator 67
- npm run build：通过

## 真实模型

### smoke（deepseek-chat）

通过：3 个场景、开局第一组选项、AP 扣减、推理反馈。

### Graph Artist（deepseek-chat）

通过：3 个输入线索 → 3 节点 / 2 边，只引用输入 id，无编造。

### win-test（deepseek-chat，严格 JudgmentEngine）

到达结局，但当前为 lose/指认失败：

- 开局、回合、推理均正常
- 最终 accuse 进入 JudgmentEngine
- 结构化判定认为 requiredEvidence 覆盖不足
- 不是崩溃，是证据覆盖/测试路径问题

## v2 UI（agent-7）

- 桌面 1578×846 三栏无溢出
- 移动端 390×844 单栏、Dock 展开/收起、v2/经典切换正常
- 结局卡 p 嵌套已修复
- favicon 404 已修复

## 当前 blocker

1. 严格 JudgmentEngine 下 win-test 的通用调查路径没有覆盖全部 requiredEvidence；需要：
   - 让 save_case_outline 明确生成 requiredEvidenceIds 与 targetAliases；或
   - 让 win-test 按 truth keyEvidence 做更有针对性的调查并确保 evidenceDiscovered；
   - 保留“未发现关键证据不能赢”的硬规则。
2. Phase 6 的 Playwright 真实浏览器全流程仍需在修复证据覆盖后跑一遍。

## 结论

代码链路、v2 UI、Graph Artist、Evidence/Judgment、PipelineRuntime、ContextBuilder、治理 Agent 均有测试；
但“真实模型下正确指控必赢”这个验收项尚未稳定通过，不能标记 Phase 6 完成。
