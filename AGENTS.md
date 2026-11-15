# AGENTS.md

## 项目

`mystery-engine`:LLM 驱动的文字推理游戏。AI 只写叙事 + 调工具;AP/线索/疑点/选项/胜负由确定性引擎维护。

## 先读

1. `README.md`(项目全貌 / 运行 / 接手)
2. `docs/经验与教训.md`(踩坑记录,改机制前必读)
3. `docs/治理中心.md、docs/操作手册.md、docs/架构审查文档.md、docs/新架构V2.md、docs/全链路运行文档.md、docs/新架构.md、docs/参考项目研究.md、docs/提示词全集.md`(设置/提示词/模型路由/Trace 的现状与数据格式)

## 常用命令

```bash
npm run dev          # Vite dev server + /api 本地代理
npm run typecheck
npm run typecheck:all
npm test             # scripts/edge-test.ts,纯逻辑
npm run build
```

## 关键不变量

- AI 不维护数值;状态只能由工具/引擎修改。
- `runTurn` 异常必须回滚 state 与 messages。
- 新工具:实现 `ToolDef`,在 `src/engine/tools/index.ts` 注册;不要改核心循环。
- 新阶段提示词:默认常量 + `loadPrompt(id, fallback)` + `PROMPT_DEFS` + `PIPELINE_STAGES` + trace 的 `{ stage, promptId }`。
- 涉及故事质量/走向的提示词应可被治理中心覆盖;工具 schema 可通过治理中心覆盖,但必须经过结构校验且不得删除默认必填字段;executor/上限/状态规则保持代码锁定。

## 治理中心

- UI:`src/ui/SettingsModal.tsx`(HUD「设置」)
- 提示词加载:`src/engine/prompt-loader.ts`
- 提示词目录/流程:`src/governance/prompt-defs.ts`
- 覆盖:`config/prompt-overrides.json`;版本:`logs/prompt-versions.jsonl`
- Trace:`logs/trace.jsonl`(调用)、`logs/turns.jsonl`(回合,含完整 stateBefore/stateAfter/stateDiff);接口 `/api/prompts`、`/api/tool-schemas`、`/api/trace`、`/api/turns`
- 输出 Schema:`src/governance/tool-schema.ts`(校验)、`src/governance/tool-schema-registry.ts`(默认目录/覆盖/版本);UI `src/ui/ToolSchemaPanel.tsx`
- Run 聚合/搜索/导出:`src/governance/trace.ts` + 治理中心「运行记录」Run 视图
- 模型路由:`src/config.ts` 的 `LlmRouting` / `resolveLlmChoice`
- 治理 Agent:`src/governance/operator-agent.ts`(只读工具/dry-run/确认/版本/审计)、`operator-host.ts`(浏览器端口)、`src/ui/OperatorAgentPanel.tsx`(设置入口);审计 `logs/operator-audit.jsonl`、版本 `logs/operator-versions.jsonl`;禁止读 `.env`/Key

## 约定

- 改完跑 `npm run typecheck:all` 与 `npm test`。
- 提交前不要提交 `.env`、`logs/`、`saves/`。
- 改动阶段提示词后,在 `docs/治理中心.md` 的提示词表里补一行(如果新增/改 id)。
