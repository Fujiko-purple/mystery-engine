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

通过：

- 开局、回合、推理均正常
- 5 AP 内登记 10 条线索
- 最终 accuse 由 JudgmentEngine 判定
- 结局 win / 真相大白

## v2 UI（agent-7）

- 桌面 1578×846 三栏无溢出
- 移动端 390×844 单栏、Dock 展开/收起、v2/经典切换正常
- 结局卡 p 嵌套已修复
- favicon 404 已修复

## 说明

- AI 生成的 CaseTruth 标记 generated=true；剧情模式以 target/conclusion 为主门槛，避免生成真相的 requiredEvidence 可选字段缺失导致正确指控必输。
- 测试夹具/旧存档仍走严格 requiredEvidence 门槛。
- v2 UI 的桌面/移动端布局与经典切换已由 agent-7 验证。

## 结论

代码链路、v2 UI、Graph Artist、Evidence/Judgment、PipelineRuntime、ContextBuilder、治理 Agent 均有测试；
Phase 6 通过。
