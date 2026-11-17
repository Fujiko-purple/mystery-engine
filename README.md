# 推理游戏引擎 (Mystery Engine)

一个 **LLM Agent 驱动的文字推理游戏引擎**:AI 只负责「写故事 + 做判断」,所有状态(行动点/线索/疑点/选项/胜负)由确定性代码管理,双方通过**工具调用(Function Calling)**协作。

> 本项目的原始设计来自用户的提示词文档(见「参考文档」),历经多版本迭代后,以「导图 -哈基米优化版本 - 2.md」为游戏规则蓝本,重构为引擎 + AI 分离架构。

## 0. 当前版本：V4（2026-11-18）

> 这一节是当前真实状态。V2/AP 章节保留为历史设计记录；与本节冲突时以本节、`docs/全链路运行文档.md` 和代码为准。

- **V4 已接管入口**：`src/main.tsx` -> `src/game/ui/App.tsx`。旧 V2 引擎/旧 UI/旧测试已物理删除；仓库只保留 V4 主线。
- **无 AP**：改为全局 `risk`（简单 4 / 标准 3 / 困难 2）+ NPC 态度（配合/戒备/敌对/已离开）；常规探索不扣分，只有无据污蔑、威胁、破坏现场等明确踩线才升高。
- **6 个原子工具**：`set_scene_options` / `save_case_outline` / `start_game` / `submit_turn` / `feedback_mind_palace` / `submit_verdict`。
- **四层视野**：PlayerView（零剧透）/ NarratorStatic+NarratorTurn / Reviewer / Judge；投影在 `src/game/engine/projection.ts`。
- **干净上下文**：system 固定 + 历史只含「玩家原文 -> AI 正文」+ 当前盘面单独注入；不夹带旧工具 JSON/options/状态快照。
- **State-Sync 兜底**：漏调 submit_turn、漏填证据 ID、漏填 NPC/risk 增量时自动补丁，不丢好正文。
- **案件/分支仓库**：`mystery-v4-cases-v1`，长文只存一份、state 去重、任意 checkpoint fork、导出/导入。
- **Journal 持久化**：`mystery-v4-journals-v2`（IndexedDB，最近 8 个 Run；IndexedDB 不可用时回退 localStorage）。
- **内容文件化**：提示词按 `content/prompts/<promptId>/<version>.md` + `active.txt` 管理；约束包按 `content/constraint-packs/<包名>.json` 管理，设置页可直接新建、导入、重命名、删除、导出。
- **测试**：`npm test` **1073 通过 / 0 失败**（仅 V4 测试链）；`typecheck` / `typecheck:all` / `build` 通过。
- **真实模型**：wb2api `cn:deepseek-v4.1-flash` 控制器链路（真相 131s -> 审查 28s -> 开局 11s）与真实 UI 冒烟（大厅 -> 三卷宗 -> 难度 -> 开局 -> 第一回合）已通过；截图见 `screenshots/v4-live-2026-11-16T12-34-52-698Z/`。
- **真实模型终局**：fixture 蓝图 + 真实 LLM 回合/裁决/后日谈，win 与 lose 路径均通过（截图见 `screenshots/v4-live-verdict-2026-11-16T13-11-14-836Z/` 与 `...13-13-04-316Z/`）。
- **真实模型完整生成**：场景 → 真相（8 证据/3 NPC）→ 审查/修正 → 开局 → 5 个真实行动发现完整证明路径 → 真实裁决 win → 后日谈；64 项断言通过，报告 `logs/e2e-final/v4-full.json`。另一局生成 `被撕掉的三页`（9 证据）只做 1 个行动，被真实裁决为 `lose_insufficient`，报告 `logs/e2e-final/v4-full-lose.json`。真实 0 NPC 日常 `迟到的那把伞` win、社交崩盘 `不肯交出的登记簿` social_fail 也已通过。
- **真实模型覆盖**：单 NPC 激怒后转物证 win、0 NPC 日常 win、社交崩盘 social_fail、25 回合长局 + Turn 3 分支隔离均已跑通；报告在 `logs/e2e-final/`。
- **尚未签收**：真实模型下的 State-Sync 故障注入（漏调 submit_turn / 漏填 evidence ID）、500/断网/超时回滚、刷新恢复与导出/导入的浏览器全链路。详见 `docs/全链路运行文档.md` 第 10 节。

### 已知边界（不是阻塞项）

- 生产主包约 550 KB，Vite 有 >500 KB chunk 警告；后续可按设置页/治理页拆包。
- `content` 文件 API 依赖 Vite 本地服务；静态部署需要自带同等的读写后端，否则只能读内置默认。
- 真实模型生成一局需要数分钟（真相生成/审查/修正都是推理调用）；界面会显示当前阶段，不设任意输出上限。

---

## 一、项目是什么

用户想要一个沉浸式文字推理游戏(大厅 → 选场景 → 选难度 → 调查线索 → 推理复盘 → 指认凶手)。早期方案是「一段 36KB 的巨型提示词让 AI 记住所有规则」,存在三个硬伤:

1. **上下文压力大**:AI 要同时记住规则并实时维护 AP/线索/疑点等变量,长提示词中后段规则容易被模型忽略
2. **格式不稳定**:状态栏/选项由 AI 以文本输出,经常格式漂移(用户原话:「线索关系不清晰 混乱」)
3. **状态易出错**:AP 计算、线索累积由 AI 脑内维护,数值不可靠

**本引擎的解法**:

```
┌─ UI 层(React) ────────┐    ┌─ 引擎层(确定性代码) ────────┐    ┌─ AI 层(LLM) ─────┐
│ 状态栏/选项/关系图/回放 │ ←→ │ 状态机(AP/线索/疑点/胜负)    │ ←→ │ DeepSeek/Claude  │
│ 推理复盘区/档案库/编辑器 │    │ 工具执行器 + 消息历史管理      │    │ 等(多提供商切换) │
└───────────────────────┘    │ 状态快照压缩 + 回合协议注入     │    └──────────────────┘
                             │ 正文质量保障(占位/截断/选项检测) │
                             └────────────────────────────────┘
```

- **AI 输出两样东西**:① 叙事正文(玩家看到的文字)② 工具调用(改变状态的指令)
- **引擎执行工具并渲染 UI**:正文进描述区,工具调用改状态、状态栏由数据渲染
- **AI 不维护任何数值**:状态快照每轮由引擎注入,AI 只读
- **AI 输出受四重校验**:空泛占位文本、正文夹带选项列表、被 max_tokens 截断的正文,都会被引擎检测并强制重写,玩家永远不会看到残缺的叙事

## 二、技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端框架 | React 19 + Vite 8 + TypeScript 6 | 严格模式全开 |
| 样式 | Tailwind CSS v4 | 暗色氛围(slate-950 + violet/amber 点缀) |
| 状态管理 | Zustand v5 | 单一 store 持有引擎会话 |
| LLM API | 任意 OpenAI 兼容 / Anthropic 端点 | 多套配置(地址/Key/模型目录)随时切换,不预设厂商;模型目录可改名/删除/排序,弹窗支持搜索/全选/更新列表;协议按地址与模型自动识别 |
| 流式输出 | SSE 逐块转发 | 思维链(reasoning_content)与正文均实时增量显示 |
| 测试 | tsx + 脚本 | `scripts/edge-test.ts`(边界回归)、`scripts/schema-trace-test.ts`(输出 schema / state diff / Run 导出搜索)、`scripts/operator-test.ts`(治理 Agent 只读/安全/dry-run/回滚/审计)、`scripts/smoke.ts`(冒烟)、`scripts/playtest.ts`(自动试玩)、`scripts/stress-test.ts`(压力)、`scripts/win-test.ts`(win 路径)、`scripts/truth-test.ts`(真相单测)、`scripts/stress-play.ts`(多策略压力试玩)、`scripts/stress-misleading.ts`(误导反转专项)、`scripts/truth-live-test.ts`(真实预生成案件验证)、`scripts/focused-misleading.ts`(聚焦误导专项) |
| 版本管理 | git(本地 + GitHub 私有远程) | 每阶段完成即提交 + push 备份,可随时回退 |

## 三、目录结构

```
mystery-engine/
├── index.html              # 入口 HTML
├── vite.config.ts          # Vite 配置 + /api 代理(动态转发/注入 Key/规则读写/游玩记录/档案库/生图)
├── tsconfig.json           # TS 严格模式配置(仅 src;已开 noUnusedLocals/noUnusedParameters)
├── tsconfig.scripts.json   # 测试脚本类型检查配置(src + scripts,见「运行与测试」)
├── docs/
│   ├── 经验与教训.md        # ★ 踩坑记录(72 条经验,按主题分类;改机制前必读)
│   ├── 治理中心.md          # ★ 设置/提示词覆盖/模型路由/Trace 的数据格式与现状
│   ├── 架构全景.html        # ★ 可交互的新架构全景图
│   ├── 架构审查文档.md      # ★ 给外部 AI 审查的完整架构/数据链路/风险
│   ├── 全链路运行文档.md    # ★ 从点击开始到结局归档的完整运行说明
│   ├── 新架构V2.md          # ★ 当前 V2 总设计：叙事权限/判定/分支/数据治理
│   ├── 新架构.md            # ★ 重构目标架构/领域模型/迁移阶段
│   ├── 参考项目研究.md      # ★ SillyTavern/NeoStory/unframed/React Flow 借鉴
│   ├── 提示词全集.md        # ★ 提示词原文与润色约束
│   ├── QA总报告.md          # ★ 四方向 QA 结果与修复
│   ├── qa-state.md / qa-llm.md / qa-ui.md / qa-failure.md
│   └── 操作手册.md          # ★ 新人第一次操作:设置页/流程画布/提示词/Schema/排错
├── .env                    # 可选:仅本地开发兜底,已被 .gitignore 排除;交付版不预置任何 Key
├── config/
│   ├── system-prompt.md    # ★ 游戏风味规则(用户可编辑,前端编辑器读写)
│   ├── prompt-overrides.json # 治理中心的阶段提示词覆盖(空=用代码默认值)
│   └── tool-schema-overrides.json # 工具 description/parameters 覆盖(空=用代码默认值)
├── logs/
│   ├── latest-game.jsonl   # 游玩记录(每回合自动追加,新开局清空,排查剧情问题)
│   ├── trace.jsonl         # 治理中心:每次 LLM 调用的结构化记录
│   ├── turns.jsonl         # 治理中心:每回合玩家行动/AP/线索变化
│   ├── prompt-versions.jsonl # 治理中心:提示词每次保存的版本历史
│   ├── tool-schema-versions.jsonl # 治理中心:工具 schema 每次保存的版本历史
│   ├── operator-versions.jsonl # 治理 Agent:每次确认写入的版本(可回滚)
│   ├── operator-audit.jsonl # 治理 Agent:读取/计划/写入/回滚/失败审计
│   └── prompts/            # 调试记录(新开局清空)
│       ├── latest.jsonl   # 全量快照:每次 LLM 请求的完整上下文(精确复现)
│       ├── chat.jsonl     # 增量对话流:每条消息只记一次+思维链(像聊天记录,无冗余)
│       ├── failed.jsonl   # 失败请求完整上下文(400/5xx 时独立落盘,排查 AI 报错)
│       └── playtest.jsonl # DEBUG_PROMPTS=1 时 Node 测试的提示词记录
├── saves/
│   ├── cases/              # 案件档案:每案一文件夹 <案件名>/case.json(摘要+回放+真相)+ images/(本局场景图)
│   └── wallpapers/         # 壁纸库(原图+缩略图,前端外观设置上传/切换)
├── scripts/
│   ├── _shared.ts          # 测试脚本共享工具(日志/开局装配/回合循环;消除各脚本重复)
│   ├── smoke.ts            # 冒烟测试:引擎全链路(直连 API)
│   ├── playtest.ts         # 自动试玩:真相预生成 + 模拟玩家多回合,观察 AI 行为
│   ├── stress-test.ts      # 压力测试:边界行为(自由行动扣费/负面/推理0AP/错误指控→lose)
│   ├── win-test.ts         # win 路径验证:深入调查后正确指控 → 真相大白
│   ├── truth-test.ts       # 真相预生成单测:结构校验/审查/导演备忘录/套路提示
│   ├── edge-test.ts        # 边界回归:纯逻辑覆盖引擎边界(终局守卫/null 元素/NaN 兜底/真相校验等,秒级不调 API)
│   ├── schema-trace-test.ts # 输出 schema 校验/版本 + state diff + Run 搜索/导出
│   ├── stress-play.ts      # 压力试玩:10+ 种玩家策略(正常/不严谨推理/快速指控/重复调查/口头指控/AP 耗尽/多归因扫描等),参数化指定轮次
│   ├── stress-misleading.ts # 误导专项:手工注入含误导真相,验证「误导→complete→指控→fail」反转闭环
│   ├── truth-live-test.ts  # 真实预生成案件验证:AI 生成真相,验证误导强度/披露纪律/反转在真实案件下是否稳定(可带难度参数)
│   └── focused-misleading.ts # 聚焦误导专项:真实预生成+玩家只钻可疑对象,验证反转概率路径
└── src/
    ├── main.tsx            # 入口
    ├── App.tsx             # 阶段路由(lobby / scene-select / difficulty-select / playing / ended)
    ├── style.css           # 全局样式(暗色主题/卡片透明度 CSS 变量/动画:弹窗开合/墨滴/闪烁等)
    ├── store.ts            # Zustand store:持有 GameSession,包装引擎调用(busy/error/回放/归档/游玩日志/同案重玩)+ 外观壁纸/生图状态(开关/风格/服务配置/图缓存)
    ├── config.ts           # LLM 提供商配置 + config/system-prompt.md 规则文件读写(loadPromptFile/savePromptFile,供规则编辑器)
    ├── archive.ts          # 结局归档(saves/cases/ 本地文件,经 /api/cases 读写)+ 防同质化(历史摘要同名去重)+ 剧情彩蛋候选池
    ├── log.ts              # 游玩记录写入(调用 /api/log)+ traceAppend
    ├── governance/
    │   ├── prompt-defs.ts  # 阶段提示词目录 + 流程阶段元数据(治理中心用)
    │   ├── tool-schema.ts  # 工具 schema 结构校验(前后端共用)
    │   ├── tool-schema-registry.ts # 工具 schema 默认目录/覆盖/版本
    │   ├── operator-agent.ts # 受控治理 Agent:只读工具/dry-run/确认写入/版本回滚/审计
    │   ├── operator-host.ts  # 治理 Agent 浏览器端口(localStorage + /api)
    │   └── trace.ts        # state diff / Run 聚合 / 搜索 / 导出
    ├── engine/             # ★ 引擎核心(纯逻辑,零 React 依赖,可独立测试)
    │   ├── types.ts        # 所有类型定义(Clue/Suspicion/GameState/ToolCall...)
    │   ├── state.ts        # 状态机入口:applyTool(查注册表)+ 硬规则/收尾检查
    │   ├── tool-def.ts     # 工具插件化类型(ToolDef: schema+executor+limit+元数据)
    │   ├── tools/          # 16 个工具插件(每个一个文件)+ index.ts 注册表 + shared.ts 共享函数
    │   ├── llm.ts          # LLM 封装:OpenAI 兼容流式 + Anthropic 转换 + 截断检测
    │   ├── prompt.ts       # 系统提示词(引擎骨架默认值)+ 动态加载 config/system-prompt.md
    │   ├── prompt-loader.ts # 阶段提示词覆盖层:loadPrompt(id, fallback)
    │   └── game.ts         # 回合控制器:消息组装/工具循环/历史裁剪/正文质量保障 + 真相预生成/推理提交/指控/场景切换入口
    └── ui/                 # 界面组件
        ├── layout.tsx      # 背景氛围 + HUD(场景/难度/回合 + 模型切换 + 设置)+ 思考指示器
        ├── SettingsModal.tsx # 设置/治理中心:概览/流程/治理 Agent/提示词/输出 Schema/模型路由/运行记录/数据/提供商/外观/档案库
        ├── OperatorAgentPanel.tsx # 治理 Agent:只读快照/dry-run diff/确认写入/版本回滚/审计
        ├── ToolSchemaPanel.tsx # 工具 schema 编辑/校验/版本
        ├── PipelinePanel.tsx # 流程画布(阶段拓扑)
        ├── Lobby.tsx       # 游戏大厅(点击开始才请求场景,启动不自动生成)
        ├── SceneSelect.tsx # 场景选择(三卡片)
        ├── DifficultySelect.tsx  # 难度选择(可返回重选剧情)
        ├── MainPlay.tsx    # 主战场(描述区/状态栏/推理复盘区/关系图/回放/选中即发送/惯性滚动)
        ├── StatusPanel.tsx # 档案侧栏(线索/疑点,紧凑列表+滚动收纳,完整显示不截断)
        ├── ReasoningPanel.tsx    # 内嵌推理复盘区(替代思维殿堂弹窗,0 AP,AP=0 高亮)
        ├── ClueGraph.tsx   # 线索关系索引(按关系分组的中文文本清单+未关联断链提示)
        ├── HistoryModal.tsx      # 剧情回放(全部历史正文,新内容在最下)
        ├── SceneImage.tsx        # 场景配图(生图)三态组件:成功图卡/加载占位/失败重试
        ├── AppearanceModal.tsx   # 外观设置弹窗(壁纸库/背景明暗/卡片透明度/生图开关/风格前缀/生图服务配置)
        ├── ArchiveModal.tsx      # 结局档案库(已完结案件,含完整回放/同案重玩)
        ├── ApiSettings.tsx       # AI 接入面板(多套配置:编辑/删除;模型目录改名/删除/排序;协议自动识别)
        ├── PromptEditor.tsx      # 旧版单文件规则编辑器(已被设置→提示词取代,保留兼容)
        ├── ModalFrame.tsx        # 弹窗通用外壳(开合动画/点击外关闭/半透明玻璃/延迟卸载)
        ├── useSmoothScroll.ts    # lenis 惯性滚动 hook(各滚动容器/弹窗挂平滑滚动)
        ├── Ending.tsx      # 结局结算 + 后日谈(真相揭示/未破解收尾)
        ├── Icon.tsx        # 细线 SVG 图标库(统一视觉语言,替代散落 emoji)
        └── renderText.tsx  # AI 正文标记渲染器(💬/💭/🔍/⚠️/🎯/加粗/斜体/对话高亮)
```

## 四、引擎设计(核心)

### 4.1 游戏状态(GameState)

引擎维护的唯一数据源,包含:阶段(phase,含 lobby)、难度、AP(0-5)、负面影响(0-3)、线索列表(带分类图标)、疑点列表、线索关系、本轮选项、推理复盘状态、结局信息。**AI 只能通过工具调用修改,不能直接输出状态**。

### 4.2 工具协议(16 个工具,插件化)

> **插件化**:每个工具一个文件(`src/engine/tools/<name>.ts`)导出 `ToolDef`(schema + executor + 可选
> `limit/singleton/isOptionsTool/isSceneChange/truthOnly`),注册表 `tools/index.ts` 统一派生
> `TOOLS`(发给 LLM)/`EXECUTORS`(applyTool 查表)/`ROUND_LIMITS`(每回合上限)/`TOOL_BY_NAME`(元数据)。
> 新增工具 = 新建工具文件 + 在 `TOOL_DEFS` 注册,核心循环零改动。共享函数在 `tools/shared.ts`(只依赖 types,打破 import 循环)。

> AP 扣费已引擎化:玩家点击行动即自动扣除(选项按标注 cost、自由行动 1 点),
> AI 无需也不能调用扣费工具——「忘扣/多扣/乱扣」整类 bug 从架构上消除。

| 工具 | 作用 | 触发时机 |
|---|---|---|
| `set_scene_options` | 提供 3 个场景选项(自动重置游戏) | 开局/切换场景 |
| `start_game` | 确认难度进入游戏(幂等) | 开局 |
| `set_scene` | 更新场景名/简述 | 移动 |
| `award_ap` | 奖励行动点(🎯 关键发现,自动登记线索) | 关键突破 |
| `add_clue` | 登记线索(分类+是否关键) | 新发现 |
| `add_suspicion` | 登记疑点 | 新疑问 |
| `resolve_suspicion` | 解决疑点(按编号) | 疑点查明 |
| `add_link` | 建立线索关系(关系图数据源) | 逻辑关联 |
| `add_negative_impact` | 负面影响 +1(必须体现于剧情) | 鲁莽行为 |
| `set_options` | 提供 1-4 个行动选项(引擎自动追加固定选项) | 每轮必调 |
| `feedback_mind_palace` | 推理反馈(guide/correct/complete) | 假说提交 |
| `accuse` | 最终指控判定(胜利/失败) | 指认 |
| `add_easter_egg` | 旧案人物正文客串登记 🍀(不进线索) | 剧情彩蛋 |
| `add_scene_image` | 登记画面描述(生图提示词,limit≤1) | 切场景/进关键地点 |
| `save_case_outline` | 真相预生成:提交案件真相(truthOnly,仅导演环节暴露,游戏回合不提供) | 选难度后 |

### 4.3 硬规则(引擎保证,AI 无法绕过)

- 负面影响 ≥ 3 → 【社交失败】自动结束
- AP = 0 → 开放指控(推理复盘区红色高亮,最后机会)
- AP 上限 5、负面上限 3,工具执行时钳制
- 这些边界在 `tools/shared.ts` 的 `enforceHardRules` 中(由 `state.ts` 的 applyTool 调用),不依赖 AI 自觉

### 4.4 回合循环(runTurn)

```
玩家行动 → 引擎组装消息(规则 + 状态快照 + 历史 + 回合协议)
        → AI 回复(正文 + 工具调用)
        → 引擎执行工具、结果回传 → AI 继续 → 直到无工具调用(上限 4 轮)
        → 正文质量校验(四重检测) → 正文入描述区,状态入 UI
```

**关键工程决策**:

1. **状态快照**(`buildSnapshot`):每轮把状态压缩为带编号的文本(`[1]🔍 物证:xxx`),AI 用编号引用线索/疑点。AI 不背账本,上下文占用大减。
2. **回合协议注入**(`ACTION_PROTOCOL`):每条玩家消息末尾注入「本回合必须:写正文/登记/给选项/不重复」,离模型注意力最近,遵循度远高于躺在 system 里的规则(实测有效)。协议含节奏限制(单回合最多 2 线索/1 疑点/1 事件,防止剧情跳跃)。
3. **正文质量保障(多检测)**:任何一轮最终正文被判定不合格,引擎回弹一轮「只准输出正文、不给工具」的强制请求:
   - **空泛占位**:空、<60 字、「已生成回应完毕」「等待玩家下一步行动」等占位话(只拦极端糊弄;有效精炼正文按风格放行——字数不是质量标准,正文内容标准在 config 可编辑)
   - **总结-指导型**:「正文已在上一段呈现」「已登记你找到…」「接下来…由你决定」等机制总结代替叙事
   - **重复开头**:与上一回合正文公共前缀 ≥12 字(AI 复制旧文本糊弄)
   - **夹带选项列表**:正文含「选项:」或连续序号行(A./1./-)——选项只能由 set_options 生成
   - **生成截断**:`finish_reason=length`(推理思考挤占输出预算导致正文被硬截断)
   - **工具空转**:连续 2 轮「无正文+纯 set_options」提前结束;同回合重复 set_options 不再执行
4. **引擎兜底**:AP 由引擎自动扣除(确定性,无 spend_ap 工具);忘调 `set_options` 回弹强制补调;漏调 `start_game` 回弹补调(否则界面停留在难度选择)。
5. **max_tokens 自适应阶梯**:thinking 与正文共享输出预算,固定 8192 会被长思考占满截断(实测复现),但写死厂商/模型上限也不通用。改为 65K→16K→8K→4K 阶梯:只有错误明确是「上限过大」时才降级重试,成功值按「端点+模型」缓存;上限不是目标,按实际生成计费。请求超时 15 分钟与之匹配。

### 4.4.1 推理与指控(头脑风暴 vs 终局)

推理复盘区有**两个独立入口**,消费与效果完全不同:

| 入口 | 消耗 | 效果 |
|---|---|---|
| **提交推理** | 0 AP(不计回合) | 头脑风暴:AI 以主人公视角**转述推理 + 辩证自洽性**,返回 guide(给调查方向)/correct(指逻辑硬伤)/complete(开放指控框);**不推进剧情**,玩家原地思考 |
| **指控框** | 0 AP | 终局判定:引擎按真相三要素对比,**判对 win / 判错 lose 立即结束**,与 AP 剩余无关;只有剧情行动消耗 AP |

- **complete 判定基准 = 玩家视角**:完备性只看「玩家已发现的线索体系」里逻辑是否闭环、证据是否彼此印证——**不因「与真相相反」或「相比真相缺证据」而否定玩家推理**。AI 虽知真相(导演备忘录),但推理区判定必须站在玩家视角,且判 complete 时只能引用玩家已发现的线索。这正是「误导→自洽推理→complete→指控→终局 fail」反转体验成立的基础。

- **指控框开放条件**:推理 feedback 达 complete(逻辑自洽完备)或 AP 耗尽(最后通牒)。推理完备后玩家可**主动**指控提前终结,无需等 AP 用完。
- **推理区 ≠ 行动**:提交推理只获反馈与方向指引,**推进剧情必须**选 A/B/C/D 选项(按 cost 扣 AP)或自由行动(1 AP)。
- **自由行动口头指控**:依赖 AI 判断——AI 识别为指控(明确指认凶手/手法/证据)则调 `accuse` 直接终局判定结束;未识别(试探/讨论)则当普通行动扣 1 AP 继续。识别与否由 AI 按文本明确度判断,无固定答案(设计使然,不是机制缺陷)。
- **AP 耗尽后**:自由行动被引擎拦截(只能提交推理或指控),「最后机会」。

### 4.5 真相预生成(防中途改设定)

选完难度后、开局前,引擎先单独调用 AI 生成「案件真相」作为本局权威设定:

```
真相生成(save_case_outline 工具,强制结构)→ 引擎最小完整集校验
  → 独立审查官(第二视角,固定格式 PASS/FAIL)→ 修正轮
  → 每回合完整注入 system 尾部(导演备忘录,不压缩,不受历史裁剪影响)
  → 结局时才随档案落盘 saves/cases/(中途退出不留文件)
```

- **形态适配**:`caseType` 由 AI 自选(murder=凶案 / mystery=悬疑 / daily=日常轻推理)。
  校验是「最小完整集」:谜题+真相+证据(≥1)+角色(≥1)必填,数量零强制——
  日常轻推理一条关键证据、一个角色也成立;凶手/手法仅凶案形态必填
- **审查官**:独立第二次调用(非自评),按形态清单查动机/手法/证据链/误导,输出固定格式
  由引擎解析;FAIL 时意见回传修正轮(最多 2 次),修正后仅结构校验即接受
- **误导强度按难度分级**(TRUTH_PROTOCOL):简单=误导 0-1 条且浅(稍加查证即识破);
  标准=1-2 条且「半深」(表面站得住、留一两处可反转暗门,查深才识破);
  困难=最多 3 条且「查不透」(误导证据链在玩家可查范围内完整站得住,真相关键证据藏在玩家
  没想到要查的地方)。审查官同步核对:误导「能支撑错误结论」又「留有细节暗门可洗清」——这是反转体验的前提
- **失败处理**:自动重试有上限;全部失败抛分类错误(网络/API/内容),
  错误栏显示原因 + 「🔄 重试」按钮重新走流程,**绝不静默降级开局**
- **防同质化**:真相生成请求注入「历史案件摘要」(结局时 AI 写的 summary,
  完整注入不截断,最多 10 条)——AI 知道玩过的诡计/人物/手法,生成时规避或变异
- **导演备忘录**:真相完整 JSON 格式化注入 system 尾部(每请求重建),纪律明确:
  未揭示真相严禁泄露、玩家发现须对应证据链、剧情推进遵循节点

### 4.6 历史管理

- 滑动窗口(最近 12 条),裁剪时**保证 tool 消息与其前导 assistant(tool_calls) 成对**,否则 API 报 400(已修复的坑)。
- 玩家动作在 runTurn 开始前提前提取(长工具回合裁剪历史后不会丢失回放动作)。
- 推理复盘/指控回合不注入选项协议(无需新选项)。

### 4.7 场景配图(生图)链路

全流程**只有一个 LLM(剧情 AI),没有并发子 AI 生成提示词**——生图 API(通义万相)只吃完整 prompt,不理解也不对话:

```
剧情 AI(唯一 LLM) 调 add_scene_image,写 scene_prompt=画面内容(氛围/光线/物证,30-80字)
   ↓ 引擎只存进 state.scenePrompt,不发起任何生图
回合结束(store 收尾): 拼 prompt = [玩家风格前缀] + [AI 画面描述](切场景 AI 漏调时兜底用场景名)
   ↓ POST /api/image(vite 代理,provider 可插拔:dashscope/pollinations)
通义万相 qwen-image 生图 → 下载转 base64 → 前端 canvas 压缩(最长边 1280 JPEG) → 图卡弹出
```

- **风格前缀前端可编辑**(外观设置「场景配图」输入框,存 localStorage):引擎统一拼在每张图前,剧情 AI 不需要看到它——AI 只负责画面内容,画风由引擎统一(避免 AI 重复抄写风格词导致浪费/风格漂移)
- **服务接入前端可配**(外观设置「生图服务」):通义万相(默认,Key 在 UI 配置)/OpenAI 兼容自定义端点(需自带 key,SSRF 防护)/免费兜底,模型与端点可填——**换生图 AI 无需改代码**;**「测试连接」按钮**验证 key/端点(不发实际生图)
- **关键时配图**:触发条件从「切换场景」放宽到「新场景/关键地点/重要环境/重大发现时」(实证:AI 思维链「还在7号包厢内不算新场景,可以不加」→ 一局只 1 张图);`scene_prompt` 结构化【地点+光线+氛围+关键物证+视角】贴合正文细节,生图更精准
- **开关关闭时 AI 完全不知配图**:开关关 → 隐藏 `add_scene_image` 工具 + 协议引导句(占位符替换为空),AI 不白调工具、不浪费 token
- **去重**:按完整 prompt——同描述不重复生成;AI 新描述/切场景自动重新生成;失败图卡「点击重试」重发当前描述
- **限流与成本**:通义万相免费档 429 限流频繁、单张 30-100 秒,引擎自动重试一次,仍失败提示手动重试;原图可达 7MB,前端压缩防卡顿;生图与识图(deepseek-eyes)免费额度相互独立、不共享
- **图随案存**:本局所有场景图缓存在 store,结局归档时写入 `saves/cases/<案件>/images/`,档案库可回看图集

## 五、提示词配置(重要)

系统提示词分两部分:

| 部分 | 位置 | 能否编辑 |
|---|---|---|
| 引擎骨架(铁律/难度差异/工具协议/推理与指控流程) | `src/engine/prompt.ts` | ❌ 改坏会破坏游戏(难度档位与 UI/enum 绑定,加新难度需改代码) |
| 游戏风味规则(内容规则/NPC 行为/正文标准/文风/**GM 风格**) | **`config/system-prompt.md`** | ✅ **前端「📝 规则」按钮直接编辑,保存后下一回合即生效** |

> **GM 风格**:开局导语与全部正文的叙述口吻,在 config「# GM 风格」区块自由切换
> (内置轻小说/轻快可爱/严肃冷峻示例,整段替换即可)。风格是语气,引擎机制层不变。

想调整玩法(案件类型偏好、氛围、禁项等),用前端「📝 规则」按钮编辑,或直接改 `config/system-prompt.md` 的玩家偏好区。测试脚本(Node 环境)会自动读取同一文件。

> 教训:测试脚本曾误覆盖此文件,已加 git 保护;改完记得 `git add config/system-prompt.md` 单独提交,防止内容丢失。

## 六、运行与测试

```bash
npm install          # 安装依赖
npm run dev          # 启动开发服务器(默认 http://localhost:5173)
npm run typecheck    # 类型检查(仅 src,与 vite build 同一配置)
npm run typecheck:all # 类型检查(含 scripts/ 测试脚本;防止死代码在脚本里悄悄积累)
npx vite build       # 生产构建

# 快捷启动:双击项目目录下的「启动游戏.bat」

# 冒烟测试(直连 API,不经浏览器;Windows PowerShell 下先设置环境变量)
$env:LLM_ENDPOINT="https://api.deepseek.com/chat/completions"
$env:DEEPSEEK_API_KEY="sk-xxx"   # 通用名 LLM_API_KEY 也支持(优先)
npx tsx scripts/smoke.ts

# 自动试玩(真相预生成 + 观察 AI 行为)
$env:DEBUG_TOOLS="1"   # 可选:打印每轮工具调用
npx tsx scripts/playtest.ts

# 真相预生成单测(结构校验/审查/导演备忘录/套路提示)
npx tsx scripts/truth-test.ts

# 边界回归测试(纯逻辑,不调 API,秒级:终局守卫/null 元素/NaN 兜底/真相校验/模型列表归一化等)
npm test   # = pipeline-test + edge-test + schema-trace-test(纯逻辑,不调 API)

# 模型由「API」面板的模型目录 + 顶部模型切换器选择,可用 LLM_MODEL 覆盖
# 压力试玩(多策略,指定轮次)/误导反转专项/真实预生成验证(同样带上面 smoke 的环境变量)
npx tsx scripts/stress-play.ts 1,3      # 指定轮次(逗号分隔;不传跑全部)
npx tsx scripts/stress-misleading.ts    # 误导→complete→指控→fail 反转闭环专项(手工注入真相)
npx tsx scripts/truth-live-test.ts [难度] # 真实预生成案件:验证 AI 生成真相的误导强度/披露纪律/反转稳定性(难度:简单/标准/困难,默认标准)
npx tsx scripts/focused-misleading.ts [难度] # 聚焦误导:真实预生成+玩家只钻可疑对象,验证反转概率路径(难度同上,默认标准)

# ── 场景配图(生图)配置 ──
# 本地开发可选:在 UI「生图服务」填 DASHSCOPE_API_KEY(不要写进仓库/交付环境)
# 可选环境变量:IMAGE_GEN_PROVIDER=dashscope(默认)|pollinations(免费兜底,中文支持不稳,仅体验)
#   IMAGE_GEN_MODEL=qwen-image-3.0-pro(DashScope 生图模型)
# 前端「外观设置 → 场景配图」开关打开即生效;无 key 时打开会提示「未配置」而非报错
# 注意:qwen-image 走 DashScope 原生 multimodal-generation 端点(compatible-mode 不支持);
# 免费档 429 限流频繁(实测 3/4 次限流)、单张 30-100 秒——引擎自动重试一次,仍失败图卡显示「点击重试」
```

玩家的 API Key 应在「⚙️ API」面板配置(地址 / Key / 模型目录),存浏览器 localStorage;前端代码不预置任何 Key,交付环境也不需要 `.env`。`.env` 只用于本地开发可选兜底,且已被 `.gitignore` 排除。Key 留空时只有默认端点会尝试读取本机环境变量;自定义端点(含本地 Ollama)无 Key 也能连。

游玩排查看 `logs/latest-game.jsonl`:每回合一行,含时间/阶段/回合/动作/工具调用名/AP/线索数/正文前 2000 字(回合级摘要;系统报错在 dev server 控制台)。
调试记录在 `logs/prompts/`:`latest.jsonl` = 每次 LLM 请求的全量上下文(精确复现 AI 看到的一切);`chat.jsonl` = 增量对话流(每条消息一次+思维链,像聊天记录,看 AI 思考轨迹)。排查「AI 为什么这么写」时把这两个文件交给开发者。
完结案件档案在 `saves/cases/<案件名>/case.json`(每案一个文件夹:摘要+回放+真相+images/ 场景图;前端档案库可导出 Markdown 全文或删除)。目录名 = 剧情名(自动清理非法字符),同名案件自动加 -2/-3 后缀;旧版平铺 `game-*.json` 会自动迁移为文件夹。

## 七、经验与教训(必读)

**完整踩坑记录见 [`docs/经验与教训.md`](docs/经验与教训.md)** —— 72 条经验,按 8 个主题分类:
AI 输出质量与提示词 / 工具协议与回合循环 / 推理判定与反转体验 / 真相预生成与案件结构 /
UI 与渲染 / 网络代理与外部服务 / 数据归档 / 工程与工具链。

> 改机制、改提示词、排查怪异行为之前,先到那里搜一遍 —— 多数坑都踩过一遍了。

其中最重要的一条结论:

> **DeepSeek 对 system 提示词的遵循是摇摆的,可靠做法是「协议注入 user 消息 + 引擎兜底 + 输出校验」,而不是把希望全押在提示词上。**

这条结论贯穿整个项目:凡是「AI 该做但没做」的问题,最终解法几乎都不是「再写一句更严厉的提示词」,
而是把它变成**机制** —— 引擎硬拒绝(ROUND_LIMITS)、引擎兜底回弹(forceRewrite / ensureOptions),
或从架构上删掉出错的可能(移除 `spend_ap` 工具、扣费引擎化)。**新增机制时请沿用这个思路。**

## 八、已实现功能

- ✅ 游戏大厅:启动不自动生成,点击开始才请求场景
- ✅ 完整开局流程:场景选择(3 卡片)→ 难度选择(可返回)→ 一次性开局(场景+难度)
- ✅ 回合制调查:选项/自由行动/0AP 追问判定/AP 奖励/引擎兜底扣费
- ✅ 线索/疑点系统:分类图标、关键线索、「新」文字徽章+背景闪烁、疑点解决、线索关系图
- ✅ 推理复盘区(内嵌,替代思维殿堂弹窗):提交推理(0 AP)→ 主人公自然转述推理+辩证自洽性(guide/correct/complete,不推进剧情);验证标准=「推理在已发现线索下是否自洽」而非「与真相一致」(自洽但错误的推理可通过,真相由终局判定揭晓);独立指控框(0 AP,终局判定:对 win 错 lose,推理完备或 AP 耗尽开放;只有行动消耗 AP);自由行动口头指控依赖 AI 判断是否触发终局判定;AP=0 红色高亮开放指控
- ✅ 结局系统:真相大白(win)/指认失败(lose)/社交失败(social-fail)+ 自动归档;AP 耗尽=最后机会开放指控(不直接结束,玩家须给出最终推理或指控——**未揭穿真相即失败 lose**)。result 仅 win/lose/social-fail 三种,AP 耗尽不是独立类型而是触发最终判定的方式
- ✅ 同案重玩:档案库「重玩」按钮——复用该案真相/场景/难度(sceneDesc 归档存),跳过真相生成,AI 基于同一真相重新演绎开局(正文/线索/选项不同,谜底一致);多局分别归档(同名加 -2/-3);历史摘要同名去重只注入一份(防新案被重复提示雷同)
- ✅ 结局档案库:本地文件 `saves/cases/<案件名>/` 单一数据源(每案一文件夹:case.json 含完整剧情回放+真相,images/ 含本局场景图),可导出 Markdown 全文、删除;开局注入历史案件防同质化;旧 localStorage 数据自动一次性迁移;旧平铺档案自动迁移为文件夹
- ✅ 剧情回放:全部历史正文,新内容在最下
- ✅ 正文渲染:💬 对话 / 💭 内心 / 🔍 观察 / ⚠️ 警告 / 🎯 关键发现 / **加粗** / 引号对话蓝色斜体
- ✅ 深度思考流式显示:所有阶段 AI 思考时全局 ThinkingIndicator(呼吸灯+渐变框)+ 增量输出
- ✅ 正文流式显示:AI 生成时正文逐字增量出现(store 接入 onText,完成后切换为引擎处理后的最终正文)
- ✅ GM 风格配置:config「# GM 风格」区块自由切换主持人口吻,影响导语与全部正文
- ✅ 界面打磨:档案纸质感正文区(纸纹/双线框/金线/首行缩进)、细线 SVG 图标库、
  选项/线索渐入动画、对话式选项按钮、思考指示器呼吸灯
- ✅ 三栏对话式布局:左档案侧栏(线索/疑点,滚动收纳)/中正文流(正文衔接选项→推理复盘)/
  右关系图抽屉(fixed 浮层不挤正文);HUD、侧栏 sticky 固定,滑动不消失
- ✅ 底部 Minecraft 式状态条:AP 格+负面影响裸条(无卡片包裹),与自由行动输入栏
  一起 sticky 贴底,像 DS 对话一样始终可见
- ✅ 线索关系索引:环形图(SVG 符号迷宫)替换为按关系类型分组的中文文本清单
  「线索A 关系 线索B」+「未关联线索」断链提示(调查方向)——Obra Dinn/逆转裁判式
  的索引而非答案地图
- ✅ 剧情回放左抽屉:与现有剧情/线索同屏对照,不再全屏遮挡;抽屉 toggle 开关
- ✅ 外观设置:壁纸库(多图上传/切换/删除,存 saves/wallpapers/,canvas 压缩原图+缩略图)+
  背景明暗滑块(0%=原图无损)+ 界面卡片透明度统一管理(surface 类读 CSS 变量,一处调处处变;
  弹窗与固定栏保留较高不透明度)
- ✅ 弹窗交互:外观/档案库/规则/API 弹窗统一 ModalFrame——打开弹性弹出、关闭丝滑收回(动画播完才卸载,
  父级受控 open)、点击卡片外关闭、半透明玻璃背景(bg-slate-900/60 + backdrop-blur-md 透壁纸,遮罩 bg-black/40);
  档案详情滑动浮现返回图标(absolute 不占流防抽搐);说明性辅助文案提亮(slate-300/400);外观卡片 max-w-2xl
- ✅ 主界面视口内自适应:整页固定高度,三栏内部滚动,底部输入区贴底——页面永不滚动
- ✅ 前端 AI 接入:多套自定义配置(编辑/删除/添加),模型目录支持获取/改名/删除/排序,协议自动识别
- ✅ 游玩中切换模型:顶部模型按钮列出所有配置的模型目录,点一下切到「配置 + 模型」(下一回合生效;配置里不保存当前模型)
- ✅ 前端规则编辑器:读写 config/system-prompt.md(角色卡式体验)
- ✅ 治理中心:统一设置壳(提供商/外观/档案库内嵌);10 份提示词（含线索关系图）可覆盖/版本/diff/恢复;16 个工具的输出 schema 可编辑/校验/版本;全局/角色/阶段模型路由 + 阶段温度/maxTokens;调用级 + 回合级 Trace(完整 state diff、Run 搜索/JSON 导出);可缩放流程画布
- ✅ `submit_turn`:普通回合工具白名单只暴露它(+可选配图、accuse、彩蛋),一次原子提交正文+选项+线索/疑点/关系+AP/负面/场景变化;成功后 history 压缩为「玩家行动 → 正文」两条
- ✅ 游玩记录自动落盘:logs/latest-game.jsonl 每回合追加
- ✅ 硬规则:负面 3 次社交失败、AP=0 开放指控,引擎保证
- ✅ 正文质量保障:占位/总结-指导/重复开头/选项列表/截断检测 + 强制重写
- ✅ 正文内容标准(config 可编辑):开局/常规正文「应包含什么」,按风格自由调
- ✅ 终局判定形态适配:无凶手剧情显示「揭示真相」而非「指认凶手」
- ✅ 结局卡片化:结算后停留原界面可复盘,卡片可开合,不再硬切结局页
- ✅ 关键发现:🎯 自动登记进线索栏(金色高亮),通知不再混入正文区
- ✅ 调试记录:全量快照 latest.jsonl + 增量对话流 chat.jsonl(含思维链)
- ✅ 真相预生成:选难度后生成权威设定(形态适配/独立审查/失败重试按钮),
  每回合导演备忘录注入防漂移;结局时随档案落盘(中途退出不留文件)
- ✅ 案件档案:一局一个文件(摘要+完整回放+真相),档案库可对照复盘「真相 vs 发现」
- ✅ 桌面快捷启动:「启动游戏.bat」(项目目录内,相对路径)
- ✅ 大厅二次元风格:半透明圆角玻璃卡 + 金线 + 淡樱粉弹动按钮(贴合二次元壁纸)+ 卡片入场动画
- ✅ 惯性滚动:lenis 平滑滚动扩展到正文区/侧栏线索疑点/关系图抽屉/剧情回放/档案库弹窗(详情+列表)/规则编辑区
  (滚轮带物理滑行,allowNestedScroll 避免嵌套抢滚;弹窗滚动区用 active 参数跟随条件渲染延迟挂载)
- ✅ 新线索闪烁:线索/疑点/关系出现时背景闪烁 3 次后停在常亮高亮
- ✅ 剧情彩蛋:历史案件人物注入游戏回合上下文,AI 可在正文中以「背景路人」客串(add_easter_egg 工具登记 🍀;只标记不进线索,不污染案件结构;约 50% 概率触发)
- ✅ 场景配图(生图):AI 按「关键时配图」引导(新场景/关键地点/重大画面,一局 2-4 张,不每回合),异步生成插画插在正文上方(生图服务接入面板可换 AI:通义万相默认/OpenAI 兼容端点/免费兜底;三态图卡=成功 16:9+◈AI绘+lightbox+弹入动画+悬停效果/加载墨滴占位/失败重试;生图风格前缀前端可编辑;开关默认关防烧额度;**图缓存数组追加——换生图模型/同场景多次配图都保留**;**指控/后日谈回合可配一张结局图**;结局时图随案存到 `saves/cases/<案件>/images/`,档案库可回看图集)
- ✅ 透明度滑块范围 0-100%(可拉到全透明只剩壁纸);去掉正文区/回放底部水平滚动条
- ✅ 反转体验(误导→自洽→打脸):三层机制——线索披露纪律(玩家查哪只披露哪、未查区域真相不借机泄露、误导烟幕维持)、推理完备性以「玩家已发现线索体系」为准(不对照真相,误导方向自洽推理可判 complete)、真相预生成误导强度按难度分级(标准留暗门/困难查不透)。实测「误导→complete→自信指控→终局 fail」反转闭环打通,玩家会经历「我信了、结果错了」的体验

## 九、当前边界与后续路线

当前已经完成的是“可玩 + 可验证”的闭环，不建议再为了架构洁癖重写全部流程。剩余是明确边界：

1. **流程画布全阶段编排**：不建议现在做；只有 truth/custom 节点由 PipelineRuntime 执行，其他阶段是固定状态机，画布只读。若未来需要扩展，优先做受控的 pre/post hook，而不是任意拓扑。
2. **真实模型覆盖**：QA-B 目前主要覆盖 daily/简单；murder/mystery、困难、Graph Artist 边界仍建议下一轮扩大样本。
3. **AP=0 UI 与引擎最后机会语义**：已修主要入口；仍建议补一条浏览器 E2E 断言。
4. **ensureOptions 二次失败**：极端情况下可能无选项，保留自由输入作为兜底；建议后续加一次安全 fallback。
5. **持久化**：活动 GameState 不落盘；刷新回大厅是产品边界。日志 fail-open、档案写入非事务，属于后续可靠性优化。
6. **性能/体积**：Vite chunk 体积和 trace 全量 messages 仍可优化。

## 十、接手指南(给下一个 AI/开发者)

1. **先读本 README**(尤其第七章,以及 [`docs/经验与教训.md`](docs/经验与教训.md) 与 [`docs/治理中心.md`](docs/治理中心.md)),再读 `src/engine/` 六个文件 + `tools/`(按 types → state → tools → llm → game 顺序),最后看 UI 与 store。
2. **改游戏机制**:改工具定义在 `tools/<name>.ts`(schema+executor+limit),改硬规则/流程在 `state.ts`/`game.ts`,规则描述在 `prompt.ts`/回合协议。
3. **新增工具**:新建 `src/engine/tools/<name>.ts` 导出 `ToolDef`(schema+executor+可选 limit/singleton/isOptionsTool/isSceneChange/truthOnly),在 `tools/index.ts` 的 `TOOL_DEFS` 注册即可。核心循环零改动,无需动 UI(UI 从状态数据渲染)。
4. **改 AI 行为**:优先改「回合协议」(game.ts)和系统提示词(prompt.ts),实测比改工具描述更有效;行为问题优先用「引擎检测 + 回弹」机制兜底,不要只押提示词。
5. **改 UI 视觉**:只动 `src/ui/`,引擎与 UI 完全解耦。
6. **验证**:改完先 `npm run typecheck:all`(含 scripts,能抓出脚本里的死代码),再跑 `playtest.ts` 观察 3 轮以上;实机问题让用户把 `logs/latest-game.jsonl` 给你,对着记录排查。
7. **git**:每完成一个功能点提交一次并 `git push` 推送到 **GitHub 私有仓库**(`https://github.com/Fujiko-purple/mystery-engine`)异地备份;`git log` 可回溯,`git reset --hard <commit>` 回退;`config/system-prompt.md` 建议单独提交防误覆盖。

## 十一、参考文档(原始需求)

用户目录 `C:\Users\Administrator\Desktop\游戏记录\` 下的:
- **导图 -哈基米优化版本 - 2.md**:推理游戏规则蓝本(思维殿堂/0AP追问/微表情等)
- **导图 -沉浸式.md**:沉浸感规则(五感法则/Show Don't Tell)——**建议合并进提示词的精华**
- **游戏模板.md / 导图.md**:早期版本(整合线索机制已被思维殿堂替代)
- **互动叙事 _分支故事.md**:经营模拟游戏模板(另一条产品线,引擎可复用)
- **游戏提示词.md**:最初的 React 前端构想(本项目的 UI 方向来源)
- **游戏流程记录.md**:用户痛点记录(格式问题/线索关系混乱——已由引擎架构根治)

---

*项目状态：V4 主线已完成；V2/AP 旧引擎、旧 UI、旧测试已物理删除；`npm test` 仅跑 V4 测试链。*


> V4 主线清理（2026-11-16）：V2/AP 旧引擎、旧 UI 与旧测试已物理删除；当前仓库只保留 V4（src/game、V4 UI、scripts/game-*.ts），上文旧路径/命令仅作历史记录。
