# AGENTS.md

## 项目

mystery-engine：LLM 驱动的文字推理游戏。当前主线是 V4：无 AP，Program 拥有状态主权，AI 只通过 6 个原子工具提交叙事与状态增量。

## 先读

1. README.md（项目全貌 / 运行 / 接手）
2. docs/V4全链路运行文档.md（当前真实架构与运行链路）
3. docs/V4重构实施纲要.md（迁移路线、边界、验收）
4. docs/经验与教训.md（踩坑记录，改机制前必读）
5. docs/关于讨论的内容.md（原始 PRD，仅作背景；与实施纲要有冲突时以实施纲要和代码为准）

## 常用命令

```bash
npm run dev          # Vite dev server + /api 本地代理
npm run typecheck
npm run typecheck:all
npm test             # 旧 V2 测试 + V4 领域/投影/reducer/prompt/checkpoint/controller 测试
npm run build
```

## 当前代码边界

- 新玩法只写 `src/v4/`；入口是 `src/main.tsx` -> `src/v4/ui/V4App.tsx`。
- `src/v4/domain`：纯类型/纯函数，零 React/网络。
- `src/v4/engine`：投影、状态归约、6 工具 Schema、prompt builder、State-Sync、蓝图校验。
- `src/v4/runtime`：LLM 适配、GameController、CaseInstance 仓库、事务。
- `src/v4/store.ts`：Zustand 唯一桥；UI 只读 PlayerView。
- 旧 `src/engine`、`src/store.ts`、旧 `src/ui` 仍在，用于迁移/旧测试/治理中心兼容；不要再往旧路径加新机制。

## 关键不变量

- 状态只能由 `src/v4/engine/state-reducer.ts` 修改；AI 不得在正文自说自话改数值。
- `GameState` 没有 AP / final-call；risk 是唯一全局压力；单 NPC hostile/fled 不结束游戏。
- 四层视图必须走 `projection.ts`；PlayerView 绝不带 worldTruth / 未解锁证据 / secret / pressureRule / verdictSpec。
- 叙事 system = 固定 skeleton + NarratorStaticView；history 只允许「玩家原文 -> AI 正文」；当前盘面单独一份。
- 6 工具：set_scene_options / save_case_outline / start_game / submit_turn / feedback_mind_palace / submit_verdict；阶段白名单在 `tool-defs.ts`。
- 终局必须先 `prepareVerdict`（只展示理解卡）再 `confirmVerdict`；确认前不得显示胜负。
- 新提示词默认放 `src/v4/prompts/`，Markdown 与 `prompts.generated.ts` 必须用 `scripts/v4-prompts-sync.ts` 保持同源。
- 不引入预设 API Key / .env；不设置任意模型输出上限；不做上下文占比提示/自动摘要降级。

## 验证

- 改 V4 领域/投影：`npx tsx scripts/v4-domain-test.ts`
- 改状态归约/工具：`npx tsx scripts/v4-reducer-test.ts`
- 改 prompt：`npx tsx scripts/v4-prompt-test.ts` + `npx tsx scripts/v4-prompt-builder-test.ts`
- 改持久化/分支：`npx tsx scripts/v4-checkpoint-test.ts`
- 改 controller：`npx tsx scripts/v4-controller-test.ts`
- 全量：`npm run typecheck:all && npm test && npm run build`

## 治理中心

- V2 治理代码仍在 `src/governance/`；V4 提示词注册表在 `src/v4/prompts/index.ts`。
- V4 提示词/Schema 的可视化编辑与版本回退尚未接管，这是明确缺口，不要声称已完成。
- Trace：`logs/trace.jsonl` 仍由 `src/engine/llm.ts` 写入；V4 调用也带 stage/promptId/turnId。
