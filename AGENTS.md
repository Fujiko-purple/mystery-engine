# AGENTS.md

## 项目

`mystery-engine`:LLM 驱动的文字推理游戏。AI 只写叙事 + 调工具;AP/线索/疑点/选项/胜负由确定性引擎维护。

## 先读

1. `README.md`(项目全貌 / 运行 / 接手)
2. `docs/经验与教训.md`(踩坑记录,改机制前必读)
3. `docs/治理中心.md`(设置/提示词/模型路由/Trace 的现状与数据格式)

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
- 涉及故事质量/走向的提示词应可被治理中心覆盖;工具 schema / 校验规则保持代码锁定。

## 治理中心

- UI:`src/ui/SettingsModal.tsx`(HUD「设置」)
- 提示词加载:`src/engine/prompt-loader.ts`
- 提示词目录/流程:`src/governance/prompt-defs.ts`
- 覆盖:`config/prompt-overrides.json`;版本:`logs/prompt-versions.jsonl`
- Trace:`logs/trace.jsonl`;接口 `/api/prompts`、`/api/trace`
- 模型路由:`src/config.ts` 的 `LlmRouting` / `resolveLlmChoice`

## 约定

- 改完跑 `npm run typecheck:all` 与 `npm test`。
- 提交前不要提交 `.env`、`logs/`、`saves/`。
- 改动阶段提示词后,在 `docs/治理中心.md` 的提示词表里补一行(如果新增/改 id)。
