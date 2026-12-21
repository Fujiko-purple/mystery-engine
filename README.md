# 推理游戏引擎（Mystery Engine）

LLM 驱动的文字推理游戏引擎：AI 只负责写故事与做判断，所有状态（phase、risk、NPC 态度、证据、笔记、结局）由确定性代码管理，双方通过 6 个原子工具协作。

> 文档基线：2026-11-22。旧 AP 引擎与旧 UI 已在 2026-11-18 的重构中删除；本文只描述当前实现。

## 快速开始

~~~bash
npm install
npm run dev
~~~

打开终端提示的地址（默认 http://localhost:5173）。Windows 上双击 `启动游戏.bat` 等价于这一步：它会先看 5173 上是不是本游戏（是就直接开浏览器，不重复起服务），否则新起一个服务并**等它真的能应答**再打开浏览器；服务窗口标题是 `Mystery Engine Server`，关掉那个窗口才会停服务。`启动游戏.bat check` 只打印状态：`STATE=ours`（已在跑）/ `other`（端口被别的程序占用）/ `none`（没在跑）。

端口固定在 5173（`vite.config.ts` 里 `strictPort: true`）：被占用会直接报错，不会静默换端口，避免浏览器打开的不是本游戏。

想在桌面上有个图标（双击 = 运行 `启动游戏.bat`），在项目根目录跑一次：

~~~powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1
~~~

快捷方式直接指向系统自带的 `cmd.exe /c 启动游戏.bat`：不弹「未知发布者」，也不需要另外编译启动器。重复运行会先删掉旧的同名快捷方式再重建；脚本本身只含 ASCII，Windows PowerShell 5.1 下中文名不会乱码。

首次使用：

1. 右上角「设置」→ 配置提供商（Base URL / Key）与模型。
2. 点「开始游戏」→ 选场景 → 选难度。
3. 等待真相生成 / 审查 / 修正 / 开场，然后开始行动。

真实模型生成一局通常需要数分钟；界面会显示当前阶段，不会设置任意输出上限。

## 桌面客户端（双击即开，无命令行窗口）

~~~bash
npm run app:dev    # 构建前端 + 用 Electron 开窗口（开发用，数据仍在仓库目录）
npm run app:pack   # 只产出未安装的 release/win-unpacked，便于快速验证
npm run app:dist   # 产出安装包 + 免安装版到 release/
~~~

- 安装包：`release/MysteryEngine-Setup-<版本>.exe`（按用户安装、可改目录、不弹 UAC）；免安装版：`release/MysteryEngine-Portable-<版本>.exe`。
- 客户端自己起一个只监听 `127.0.0.1` 的本地服务再加载页面，所以前端所有 `/api/*` 相对路径一行都不用改。
- 数据位置：安装版在 `%APPDATA%\mystery-engine\`（`saves/`、`content/`、`logs/`，Chromium 状态在 `app/`）；portable 版在 exe 同目录 `data\`；`npm run app:dev` 仍用仓库目录，继续用现有存档。
- 首次启动只复制「缺失」的内容（提示词/约束包），**不覆盖**用户改过的文件；覆盖升级同理。
- 想把仓库里的旧存档搬进客户端：首次启动前设 `MYSTERY_ENGINE_IMPORT_DIR=<仓库路径>`，只导入一次（写 `.imported-from-dev.json` 标记）。
- 排障：窗口里 `F12` 开 DevTools、`F5` 刷新；启动日志会打印实际数据目录与本地服务端口。
- **别把程序装进 agent 会话的工作区目录**（如 `Desktop\游戏记录\…`）：那类目录带沙箱 ACL，Electron 会静默退出。用默认位置 `%LOCALAPPDATA%\Programs\Mystery Engine`。
- 双击没有任何反应时：先在命令行跑一次安装目录里的 `"Mystery Engine.exe"`，看是否打印运行形态/端口，再试 `--no-sandbox` 对照。
- 打包细节、易错点与验收清单见 [docs/桌面客户端打包方案.md](docs/桌面客户端打包方案.md)。

## 存档放在哪

案件与运行记录是**项目目录里的明文文件**，不再是浏览器的黑盒数据库：

```text
saves/cases/<案件名>-<短码>/
  case.json                 ← 案件 + 蓝图（真相/人物/证据/裁决标准）+ 正文与状态共享池
  branches/<branchId>.json  ← 单条分支（标题/状态/父子关系/快照列表）
  journals/<runId>.json     ← 该 run 的运行记录（每次调用的请求与响应）
```

- 每回合只重写变化的文件（临时文件 + 改名，避免半截文件）；
- 直接复制整个 `saves/` 目录就是完整备份；删掉某条分支的文件就等于删掉那条分支；
- 浏览器里的 IndexedDB/localStorage 只在「本地文件服务不可用」时兜底；首次启用文件后端时会把已有数据自动搬过来。
- 模型配置（Base URL / Key）与当前壁纸选择存在浏览器 localStorage，不在 `saves/` 里：换浏览器或清站点数据后需要重新配置。提示词是 `content/prompts/` 下的文件，不受影响（浏览器里的旧提示词覆盖只在读不到 content 目录时兜底）。

## 这是什么

- 大厅 → 场景 → 难度 → 真相 → 开场 → 行动回合 → 推理复盘 → 终局裁决 → 后日谈。
- 没有 AP、体力、倒计时；risk 是唯一全局压力，常规探索不扣分，无据污蔑/威胁/破坏现场才会升高。
- 多形态案件：凶案、悬疑谜案、日常轻推理；0 NPC、单 NPC、多 NPC、多地点都成立。
- 四层视图隔离：玩家看不到未解锁真相、secret、pressureRule、verdictSpec。
- 完整 transcript 永久保留，不做有损摘要；模型能接受多少由模型/端点决定，应用层不设上下文限制。
- 案件/分支存在 `saves/cases/`（一案件一目录、一分支一文件），可导出/导入；运行时日志与截图不入库。
- **同案多分支可并行生成**：一条分支在跑时，切到另一条分支照样能发行动；两条各自流式、各自落盘，界面只把当前查看那条的内容上屏，侧栏同时显示几条转圈。

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | React 19 + Vite 8 + TypeScript 6 |
| 样式 | Tailwind CSS 4 |
| 状态 | Zustand 5（UI 只读 PlayerView） |
| 测试 | tsx 脚本（纯逻辑） + CDP 浏览器回归 |
| 模型 | 任意 OpenAI 兼容 / Anthropic 端点，不预置 Key |

## 目录结构

~~~text
src/
  main.tsx                     # 入口
  game/
    domain/                    # 纯类型/纯函数：蓝图、状态、checkpoint、transcript
    engine/                    # 投影、状态归约、6 工具 Schema、prompt builder、State-Sync、蓝图校验
    runtime/                   # LLM 适配、GameController、案件仓库、事务、内容文件
      game-controller.ts       #   对外入口（只做再导出）；实现按阶段在 controller/（prep/opening/turn/verdict/epilogue/branches…）
      checkpoints.ts           #   CaseStore；记录形状/校验/序列化在 case-store/
    ui/                        # 界面：大厅/游戏/过程/档案/时间线/设置
      SettingsPanels.tsx       #   对外入口（只做再导出）；每个设置面板一个文件在 settings/
    store.ts                   # Zustand 唯一桥；UI 只读 PlayerView（过程条目/快照辅助在 store-process.ts、store-snapshot.ts）
    prompts/                   # 提示词源码镜像 + prompts.generated.ts
server/
  api.mjs                      # /api 实现（存档/提示词/约束包/日志），dev server 与桌面客户端共用
electron/                      # 桌面客户端主进程：main.cjs / preload.cjs / data-dir.mjs
content/
  prompts/<promptId>/<version>.md + active.txt
  constraint-packs/<name>.json
scripts/                       # 测试与浏览器回归脚本
docs/                          # 只保留当前需要的文档
~~~

content/prompts 与 content/constraint-packs 是启动所需的玩家内容，随仓库走；案件、日志、截图是本机运行时数据，不入库。

## 架构边界（不可动）

1. **状态主权在程序**：phase / risk / NPC 状态 / 证据 / 笔记 / 疑点 / 结局只能由 state-reducer.ts 修改。
2. **只有六个工具**：set_scene_options、save_case_outline、start_game、submit_turn、feedback_mind_palace、submit_verdict。不新增第七个。
3. **四层视图白名单**：PlayerView 不带 worldTruth / 未解锁证据 / secret / pressureRule / verdictSpec；Narrator 不带 verdictSpec；Judge 不带 transcript。
4. **Risk 单向**：只允许 0 或 +1；maxRisk 触发 social_fail；没有 AP、体力、倒计时。
5. **完整 transcript 永久保留**：不做有损摘要、不做自动摘要降级、不做上下文占比提示。
6. **真相不可重写**：真相是固定剧本；失败只重试，场景之后的开场/正文才允许基于同一真相重写。真相质量通过游玩后复盘 + 提示词迭代改进。
7. **玩家原文必须走围栏**：player_action / player_claim / player_hypothesis 进入消息时一律转义 + 围栏，不拼进 system。
8. **语义判断不硬编码**：案件是否雷同、NPC 最低态度、文风好坏、线索语义相似度交给 AI；程序只守确定性边界。

## 运行链路

1. **场景生成**：scene-protocol → set_scene_options（恰好 3 份候选）。
2. **真相生成**：truth-protocol → save_case_outline → 结构校验。
3. **真相审查**：truth-review → PASS / FAIL；FAIL 带修改意见。
4. **真相修正**：truth-revise → 重新提交蓝图（最多两轮）。
5. **开场**：start-game-prompt + start_game；锁定蓝图，写第一幕。
6. **行动回合**：action-protocol + submit_turn；正文优先，漏字段由 State-Sync 补全。
7. **推理复盘**：reasoning-prompt + feedback_mind_palace。
8. **终局裁决**：verdict-judge-prompt + submit_verdict → 理解卡 → 确认 → 结算。
9. **后日谈**：epilogue-prompt + gm-rules。

System 组装固定为 engine-skeleton + gm-rules + renderNarratorStatic + action-protocol 的稳定前缀（turn 复用 opening 静态前缀以命中缓存）；历史只放「玩家原文 → AI 正文」，当前盘面单独注入。

## 提示词与约束包

- 提示词按 content/prompts/<promptId>/<version>.md 管理，active.txt 指定启用版本。
- 设置页可新建版本、启用、重命名、删除、导入/导出；保存时同步 src/game/prompts 镜像与 prompts.generated.ts。
- 约束包按 content/constraint-packs/<包名>.json 管理；设置页可新建、导入、导出、删除。
- 程序内置文本只作为读取失败回退，不是主真源。

## 测试与验证

纯逻辑全量：

~~~bash
npm run typecheck:all
npm test
npm run build
~~~

最近记录的基线：

- npm test：29 个测试脚本（`scripts/` 下所有 `*-test.ts` 都已接入）。2026-11-21 全量 1388 项通过，之后桌面客户端又新增 `game-api-test`（现 37 条）与 `game-app-data-test`（17 条）；断言总数以最新一次输出为准。
- npm run build：主包须低于 500 KB 警告线（2026-11-18 为 479.82 KB）；ProcessPanel / ArchiveModal / Modals / SettingsModal 独立拆包。
- 真实模型已通过：完整生成 → 5 回合 → win → 后日谈；0 NPC 日常 win；连续鲁莽 social_fail；错误主张「结论有误」；单 NPC 激怒后转物证。
- 浏览器已通过：过程面板（含程序校验节点）/阶段实时进度/流式正文/失败重试/档案/时间线/分支管理/IndexedDB；故事流玩家发言独立气泡、回复结尾分支/重新生成图标、右侧无文字发言跳转轨；断网/500/超时回滚；State-Sync 漏调与漏填；分支导出 → 清库 → 导入 → 刷新继续。
- 长局已签收：真实模型 25 回合 + Turn 3 分支 PASS（25 回合、26 条 transcript、23 个 checkpoint、state 28.9KB，父分支不变）；真实模型推理复盘 PASS（过程面板可见程序校验）。

浏览器回归（需要先启动 npm run dev -- --host 127.0.0.1 --port 5199）：

~~~bash
npx tsx scripts/game-live-stream.ts       # 阶段推进 / 流式 / 消息图标 / 开场重生成
npx tsx scripts/game-live-panels.ts       # 过程 / 档案 / 时间线内联展开
npx tsx scripts/game-live-theme.ts        # 日间 / 夜间主题
npx tsx scripts/game-live-retry.ts        # 场景失败重试 / 进度卡
npx tsx scripts/game-live-fault.ts        # 断网 / 500 回滚
npx tsx scripts/game-live-timeout.ts      # 超时回滚 / 重试
npx tsx scripts/game-live-statesync.ts    # State-Sync 补登 / 刷新持久化
npx tsx scripts/game-live-notice.ts       # State-Sync 失败降级提示
npx tsx scripts/game-live-cancel.ts       # 取消按钮 / 取消后重试
npx tsx scripts/game-live-importexport.ts # 分支导出 / 清库 / 导入 / 刷新
~~~

其余 `scripts/game-live-*.ts`（长局、推理、裁决、回弹、社交失败等）同样需要先起 dev server；其中不需要浏览器、只调真实模型的见 AGENTS.md「验证」一节。

真实模型 E2E（需要自备模型端点与 Key，仓库不保存 Key）：

~~~powershell
$env:LLM_ENDPOINT = "https://你的模型服务/v1/chat/completions"
$env:LLM_MODEL    = "你的模型 ID"
$env:LLM_API_KEY  = "你的 API Key"
npx tsx scripts/game-live-full-e2e.ts
~~~

`scripts/game-live-*.ts` 共用 `scripts/live-llm-config.ts`：优先读取 `LLM_API_KEY`；也兼容用 `V4_KEY_FILE` 指向本地 `{ "keys": [{ "secret": "...", "enabled": true }] }` 格式的 JSON 文件。`LLM_ENDPOINT` / `LLM_MODEL` 未设置时默认连接本地开发网关（`127.0.0.1:7863`），可按需覆盖。不要把 Key 文件或 `.env` 提交进仓库。

## 数据与 Git 边界

- **入库**：源码、content/prompts、content/constraint-packs、文档、测试脚本。
- **不入库**：logs/、saves/、screenshots/、tmp/、dist/、release/、.env*。
- 案件、分支与运行记录以明文文件存在 `saves/cases/`（经 `server/api.mjs` 的 `/api/saves` 读写，见上文「存档放在哪」）。浏览器 IndexedDB（`mystery-cases-idb`、`mystery-journals-v2`）只在本地文件服务不可用时兜底。
- 导出分支 JSON 可在另一台机器导入；导入不覆盖同 ID 案件，需要先清理或换库。

## 文档

只保留当前需要的几份：

- [收口执行清单](docs/收口执行清单.md)：当前阶段唯一执行顺序、不可动边界与验收 Gate。
- [项目现状与架构-给审查AI](docs/项目现状与架构-给审查AI.md)：给外部审查 AI 的完整现状、架构、风险与问题清单。
- [全链路运行文档](docs/全链路运行文档.md)：从点击开始到结局归档的真实运行链路。
- [提示词全集-当前运行版](docs/提示词全集-当前运行版.md)：当前进入模型的提示词、阶段组装与可优化点。
- [经验与教训](docs/经验与教训.md)：踩坑记录，改机制/提示词前先搜。
- [桌面客户端打包方案](docs/桌面客户端打包方案.md)：Electron 客户端的设计、易错点、验收与排障。

全部文档（含已实施的设计方案）的索引见 [docs/README.md](docs/README.md)。

历史 V2、旧 QA、迁移审计、二轮修正等记录已删除；需要追溯时看 git 历史。

## 已知边界

- 真实模型长局：25 回合已通过；transcript 永久保留、不压缩、不做上下文占比提示，模型能接受多少由模型和端点决定。
- 生成慢：真相/审查/修正都是推理调用，一局可能数分钟；可以取消当前请求，但不会自动换模型。
- `/api`（存档、提示词、约束包、日志）由 `server/api.mjs` 提供，dev server 与桌面客户端共用；纯静态部署没有这层服务，只能读内置默认、存档退回浏览器 IndexedDB。
- 设置里的「输出 Schema」只是只读查看器；不打算做 Schema 编辑 UI。Schema 是代码契约，需要调整时直接改 `tool-defs.ts` 并跑测试，比让玩家在 UI 里改更安全。
- 设置页/过程抽屉/档案页已拆包；主包接近 500 KB，新增主包 UI 需要留意体积。

## 许可证

本项目以 [ISC License](LICENSE) 开源，Copyright (c) 2026 Fujiko-purple。

你可以自由使用、复制、修改、分发本项目，包括用于商业用途，但需保留版权声明与许可声明；软件按「现状」提供，不附带任何明示或暗示的担保。

第三方依赖（React、Vite、Electron 等）遵循各自仓库的许可证。
