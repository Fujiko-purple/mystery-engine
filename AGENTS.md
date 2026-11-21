# AGENTS.md

## 项目

mystery-engine：LLM 驱动的文字推理游戏。无 AP，Program 拥有状态主权，AI 只通过 6 个原子工具提交叙事与状态增量。

## 先读

1. README.md（项目全貌 / 运行 / 接手）
2. docs/全链路运行文档.md（当前真实架构与运行链路）
3. docs/收口执行清单.md（当前执行顺序、边界、验收 Gate）
4. docs/项目现状与架构-给审查AI.md（完整现状、风险、开放问题）
5. docs/经验与教训.md（踩坑记录，改机制前必读）

## 常用命令

```bash
npm run dev          # Vite dev server + /api 本地代理
npm run typecheck
npm run typecheck:all
npm test             # 测试链（domain/reducer/prompt-builder/prompt/stream/journal/checkpoint/blueprint/controller/集成）
npm run build
npm run app:dev      # 构建前端 + Electron 桌面窗口（数据仍在仓库目录，与 npm run dev 一致）
npm run app:dist     # 打 Windows 安装包 + portable 到 release/（electron-builder）
```

## 当前代码边界

- 新玩法只写 `src/game/`；入口是 `src/main.tsx` -> `src/game/ui/App.tsx`。
- `src/game/domain`：纯类型/纯函数，零 React/网络。
- `src/game/engine`：投影、状态归约、6 工具 Schema、prompt builder、State-Sync、蓝图校验。
- `src/game/runtime`：LLM 适配、GameController、CaseInstance 仓库、事务。
  - `game-controller.ts` / `checkpoints.ts` / `ui/SettingsPanels.tsx` 是对外入口：实现分别在 `runtime/controller/`、`runtime/case-store/`、`ui/settings/`。调用方和测试一律从入口文件导入；新增导出时在入口补再导出，子文件之间不要互相循环引用（`turn` 与 `verdict` 共用的工具放 `controller/normalize.ts`）。
- `src/game/store.ts`：Zustand 唯一桥；UI 只读 PlayerView。
- 旧 V2 引擎/旧 store/旧 UI/旧测试已物理删除；不要恢复旧路径，所有新机制只写 `src/game/`（shared 仅 config/log、通用 UI 组件）。
- `/api` 的实现在 `server/api.mjs`（dev server 与桌面客户端共用，目录由调用方注入）；新增接口改这里，不要往 `vite.config.ts` 里写。
- 桌面客户端主进程在 `electron/`（`main.cjs` + `preload.cjs` + `data-dir.mjs`），打包配置 `electron-builder.json5`。

## 关键不变量

- 状态只能由 `src/game/engine/state-reducer.ts` 修改；AI 不得在正文自说自话改数值。
- `GameState` 没有 AP / final-call；risk 是唯一全局压力；单 NPC hostile/fled 不结束游戏。
- 四层视图必须走 `projection.ts`；PlayerView 绝不带 worldTruth / 未解锁证据 / secret / pressureRule / verdictSpec。
- 叙事 system = 固定 skeleton + NarratorStaticView；history 只允许「玩家原文 -> AI 正文」；当前盘面单独一份。
- 6 工具：set_scene_options / save_case_outline / start_game / submit_turn / feedback_mind_palace / submit_verdict；阶段白名单在 `tool-defs.ts`。
- 终局必须先 `prepareVerdict`（只展示理解卡）再 `confirmVerdict`；确认前不得显示胜负。
- 新提示词默认放 `src/game/prompts/`，Markdown 与 `prompts.generated.ts` 必须用 `scripts/game-prompts-sync.ts` 保持同源。
- 不引入预设 API Key / .env；不设置任意模型输出上限；不做上下文占比提示/自动摘要降级。
- 玩家取消只中止当前请求：已提交状态不回滚；失败记录保留并可重试；终局结算阶段不提供取消。

## 验证

- 改领域/投影：`npx tsx scripts/game-domain-test.ts`
- 改状态归约/工具：`npx tsx scripts/game-reducer-test.ts`
- 改 prompt：`npx tsx scripts/game-prompt-test.ts` + `npx tsx scripts/game-prompt-builder-test.ts`
- 改持久化/分支：`npx tsx scripts/game-checkpoint-test.ts`
- 改 controller：`npx tsx scripts/game-controller-test.ts`
- 浏览器错误处理：`npx tsx scripts/game-live-timeout.ts` / `game-live-statesync.ts` / `game-live-notice.ts` / `game-live-cancel.ts` / `game-live-importexport.ts`（需先起 127.0.0.1:5199 dev server）
- 真实模型（不需要浏览器）：`npx tsx scripts/game-live-daily-0npc.ts`（0 NPC win）/ `npx tsx scripts/game-live-rebound-0npc.ts`（0 NPC 指错→回弹）
- 全量：`npm run typecheck:all && npm test && npm run build`

## 治理中心

- 治理/运行记录在 `src/game/governance/`；提示词注册表在 `src/game/prompts/index.ts`。
- 提示词已可在设置中编辑/版本回退；工具 Schema 只有只读查看器，改动直接改 `src/game/engine/tool-defs.ts` 并跑测试，不走 UI。
- Trace：`logs/trace.jsonl` 由 LLM 适配层写入；每次调用带 stage/promptId/turnId。

- 2026-11-16：旧 AP 引擎、旧 UI、旧测试已删除；仓库只保留 `src/game` 主线与 `scripts/game-*.ts`。
