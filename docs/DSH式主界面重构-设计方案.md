# DSH 式主界面重构 · 设计方案（待确认）

- 状态：草案，等你点头后按 §9 的里程碑开工。
- 对照 Demo：\`demo/dsh-shell.html\`（纯静态、可交互，含大厅 / 新案件 / 对局三视图与两套选项方案）。
- 基线：2026-11-20 当前版本。

## 1. 范围

### 做

1. **UI 层整体重构**：\`App.tsx\`、\`Game.tsx\`、\`Hud.tsx\`、\`Screens.tsx\`、\`ArchiveModal.tsx\`、\`Modals.tsx\`、\`ProcessPanel.tsx\`、\`StoryReviewModal.tsx\` 的容器与导航方式、\`style.css\` 的 token 体系。
2. **一个新机制：自定义案件**（玩家给定场景，跳过 \`scene_generate\`，直接进真相预生成）。见 §7。

### 不做

- \`domain/ engine/ runtime/\` 的业务逻辑、状态机、六工具、校验层、格式修复。
- 存储格式（IndexedDB 的案件/分支/journal/checkpoint）与导出 JSON 结构。
- 提示词语义（自定义案件复用现有 \`truth-protocol\` / \`truth-review\`，不改提示词）。
- 三份卷宗链路的数据设计（字段、生成方式、换一批、避重）——**完全保持现状**，只换视觉。

### 一句话

> 除了「自定义案件」是新增功能，其余都是前端美化与信息架构重排，业务代码零改动。

## 2. 目标形态

三视图，共用同一个侧栏：

\`\`\`
┌──────────────┬───────────────────────────────────────────────┬────────────┐
│ 案件档案      │ 案件 · 分支 · 状态 · 警戒    [卷宗][过程][时间线] │  右侧 dock │
│ ＋ 新案件     ├───────────────────────────────────────────────┤  （可收起） │
│              │                                               │            │
│ ▾ 高速车厢    │   正文直接铺在背景上（衬线 15.5/1.98，760px）    │            │
│   · 根分支    │                                               │            │
│   · 第5轮     │                                               │            │
│   · 第7轮 ◀   │   ── 你现在可以 ──                              │            │
│              │   1 蹲下检查暗格门框与锁孔                       │            │
│ 大厅 / 设置   ├───────────────────────────────────────────────┤            │
│              │ [1][2][3][4] 自由行动…          gemini-4  [执行] │            │
└──────────────┴───────────────────────────────────────────────┴────────────┘
\`\`\`

| 项 | 值 | 依据（DSH 实测） |
| --- | --- | --- |
| 侧栏宽 | 264px（可收起为 0） | 280px |
| 侧栏行高 | 30px | 32px |
| 顶栏 | 42px，一行 | ~44px |
| 正文列 | 760px 上限，22–30px 内边距 | 无卡片，铺满 |
| 右侧 dock | 300px，默认收起 | 底部面板 221px，默认隐藏 |
| 底部输入 | 46px（只有输入行） | 输入卡约 120px |
| 断点 | ≥1400px dock 推挤正文；<1400 覆盖；<1080 侧栏变抽屉 | — |

## 3. 颜色与字体

### 3.1 颜色 token（夜间，采样自 DSH 实际渲染）

| token | 值 |
| --- | --- |
| \`--bg\` 正文底 | \`#151517\` |
| \`--bg-side\` 侧栏底 | \`#1b1b1c\` |
| \`--bg-hover\` | \`#232324\` |
| \`--bg-active\` | \`#2c2c2e\` |
| \`--text\` | \`#f2f3f5\` |
| \`--text-2\` | \`#adb2b8\`（= DSH \`--dsh-boot-label-tertiary\`） |
| \`--text-3\` | \`#7d8187\` |
| \`--line\` | \`rgba(255,255,255,.08)\` |
| \`--line-strong\` | \`rgba(255,255,255,.14)\` |
| \`--accent\` | \`#4d6bfe\`（DSH 链接实测 \`#7aaaff\`） |
| 剧情暖色 | \`#d9a55a\`（只用于对话竖线、警戒） |

### 3.2 日间

用 DSH 自己的 boot 变量：\`#0f1115 / #61666b / #81858c\`，分隔线 \`rgba(0,0,0,.1)\`，底色 \`#ffffff\`（正文）/ \`#f7f7f8\`（侧栏）。

> 说明：DSH 的完整调色板是运行时注入的 \`--dsw-alias-*\`，打包产物里没有默认值表。夜间是像素采样，日间按 token 语义复刻。要逐值一致，需要把 DSH 切一次日间模式截图核对（不改你的设置，看一眼就行）。

### 3.3 字体

- UI：系统无衬线（\`-apple-system / Segoe UI / PingFang SC / Microsoft YaHei\`），11–13px。
- 正文：衬线（\`Noto Serif SC / SimSun\`），15.5px / 1.98，首行缩进 2em，对话用 2px 暖色左竖线。

### 3.4 壁纸

沿用现有：可导入、可调亮度。新增一层与底色同色的 scrim（壁纸开时 \`--bg\` 约 86% 不透明），保证正文可读。参数模型照 DSH \`skin-center-active.json\` 的 \`backgroundOpacity / backgroundBlur* / bubbleOpacity\`。

## 4. 文件清单

### 新增

| 文件 | 作用 | 预估 |
| --- | --- | --- |
| \`ui/shell/AppShell.tsx\` | 三区骨架、侧栏收起、dock 开合 | 120 行 |
| \`ui/shell/Sidebar.tsx\` | 品牌行、新案件、导航、案件树容器、底部设置/主题/壁纸 | 180 行 |
| \`ui/shell/CaseTree.tsx\` | 案件 → 分支树、状态点、当前/生成中 | 140 行 |
| \`ui/shell/case-tree.ts\` | 纯函数：排序、状态派生、树展开路径 | 90 行 |
| \`ui/shell/StatusLine.tsx\` | 原 HUD 的信息条 | 80 行 |
| \`ui/shell/Composer.tsx\` | 输入行 + 1–4 快捷键 + 模型 chip | 120 行 |
| \`ui/shell/Dock.tsx\` | 右侧面板容器 + tab | 90 行 |
| \`ui/shell/CommandPalette.tsx\` | ⌘K（可选，M5） | 120 行 |
| \`ui/views/LobbyView.tsx\` | 大厅（文档式） | 120 行 |
| \`ui/views/NewCaseView.tsx\` | 新案件三步（含自定义案件表单） | 260 行 |
| \`ui/story/StoryView.tsx\` | 故事流（从 Game.tsx 拆出） | 260 行 |
| \`ui/story/StoryEntry.tsx\` | 单个回合：元信息、气泡、正文、hover 操作 | 140 行 |
| \`ui/story/ActionsBlock.tsx\` | 文档内行动列表（方案 A） | 60 行 |

### 改造

| 文件 | 现在 | 之后 |
| --- | --- | --- |
| \`App.tsx\`(124) | 模态开关堆栈 + 三 phase 分支 | 视图路由（lobby / newcase / game）+ 常驻 Modal 宿主 |
| \`Game.tsx\`(676) | 三栏 grid + Dock + Story + Notebook + Scene | 拆成 StoryView / ActionsBlock / Composer；Notebook/Scene 搬进 dock |
| \`Hud.tsx\`(208) | sticky 顶栏 + 8 按钮 + 设置弹窗宿主 | 拆 StatusLine + RuntimeActions；设置弹窗移到 shell |
| \`Screens.tsx\`(216) | 大厅卡片 / 候选卡片 / 难度卡片 | LobbyView / NewCaseView 的三个 step |
| \`ArchiveModal.tsx\`(198) | 模态框列表 | 内容并入侧栏树 + 「案件详情」dock 页；导入导出保留在侧栏底部菜单 |
| \`Modals.tsx\`(491) / \`ProcessPanel.tsx\`(343) / \`TimelineParts.tsx\`(208) | 模态弹窗 | dock 内 tab（内容基本不动，换外壳与滚动容器） |
| \`shell-store.ts\`(232) | theme / fontScale / readingFocus / wallpaper | 加 \`sidebarCollapsed\`、\`dockTab\`、\`dockOpen\`、\`view\`；\`readingFocus\` 退场（默认就是专注） |
| \`style.css\`(562) | card-alpha / cinema-panel / surface | 换成 token + 排版刻度；删 \`--card-alpha\`、\`.cinema-panel\`、\`.surface\` |
| \`SettingsPanels.tsx\`(1560) | 外观页含卡片透明度 | 外观页换成「密度 / 行宽 / 壁纸 scrim」，其余 tab 不动 |
| \`store.ts\`(1142) | — | 加 \`casesRevision\` + \`bumpCases()\`；加 \`startCustomCase(input)\` |

### 不改

\`domain/\`、\`engine/\`、\`runtime/\`（除 controller 里新增一个自定义案件入口函数）、\`scripts/game-*.ts\` 的断言语义、提示词 md。

## 5. 对局视图

### 5.1 侧栏

- 顶：品牌 + 收起按钮；「＋ 新案件」；导航（大厅 / 导入 / 设置）。
- 中：案件树。案件行 = 案件名 + 分支数；展开后分支行 = 状态点 + 标题 + 回合数。
- 状态点：进行中灰、已破案绿、生成中蓝（脉冲）、当前分支 \`--bg-active\` 高亮。
- 生成发生在别的分支时，该分支行保持蓝色脉冲，当前分支不显示加载（沿用 \`busyBranchId\`）。
- 底：主题、壁纸、存储占用、更多。

### 5.2 正文

- 每个回合：元信息行（阶段 · 第 N 回合 · 模型耗时 · 模型）→ 玩家气泡（右）→ 正文（衬线）。
- hover 才出现：改写、从这里分支、重新生成。
- 对话行、独白、现场描述沿用现有 \`renderAiText\` 的四种标记。
- 滚到底部跟随；离底时右下出现「↓ 回到最新」。

### 5.3 选项（方案 A，已确认）

- 4 个行动渲染在**最新一回合正文末尾**，标题「你现在可以」，行式，带 1–4 数字。
- **只渲染最新回合的选项**；历史回合不渲染（玩家选了什么，下一回合开头已体现）。
- 生成中不渲染选项（状态已失效）。
- 离底时右下浮「↓ 4 个行动」药丸，点击回底。
- 数字键 1–4 填入输入框，Enter 发送。
- 底部输入框左侧保留 1–4 小方块做快捷键提示。

### 5.4 Composer

单行：\`[1][2][3][4] 输入框 … 模型 chip [执行]\`。生成中禁用并显示「等待…」。

### 5.5 Dock

四个 tab：卷宗（证据/笔记/疑点/人物分段）、现场（位置/风险/在场人物）、过程（原 ProcessPanel）、时间线（原 TimelineModal）。复盘与结局仍走整页阅读器（\`StoryReviewModal\` / \`EndingModal\`），因为它们本身就是长文阅读。

## 6. 大厅

- 文档式，无卡片：标题 → 一句话介绍 → 「继续上次调查」行 → 最近案件（3–5 行）→ 「新案件」按钮。
- 「继续上次调查」保持**普通行**（40px），不做大块：侧栏已经能直接点案件，大块会重新变成卡片感。可选微调：标题加粗 + 右侧「继续 →」。
- 生成中禁止返回大厅（沿用现状）。

## 7. 新案件

三步都在同一页文档里完成，不弹窗。

### 7.1 第 1 步：来源（两个入口）

\`\`\`
( ) 随机三份卷宗      —— 原链路：scene_generate 生成 3 份候选
( ) 我来定场景        —— 新机制：跳过 scene_generate，直接进真相预生成
\`\`\`

随机链路的信息与字段完全不变（案件名 / 场景 / 描述 / 题材 / 玩家入口 / 换一批 / 避重），只把三张卡改成三行。

### 7.2 第 2 步：三份卷宗 / 自定义表单

**随机**：三行候选，字段与现在一致；选中即 \`chooseScene(index)\`。

**自定义**：

| 字段 | 必填 | 限制 | 用途 |
| --- | --- | --- | --- |
| 案件名 | 否 | ≤20 字 | \`caseName\`；留空用场景名 |
| 场景名 | 是 | 2–20 字 | \`sceneName\` |
| 场景描述 | 是 | 20–300 字（建议 80–150） | \`sceneDesc\`，进 \`truth-protocol\` 的「场景描述」 |
| 你的身份 | 否 | ≤80 字 | \`playerHook\`；留空则真相阶段按「未记录」兜底 |
| 题材基调 | 否 | ≤20 字 | \`genreHint\`；留空显示「自定义」 |

提交后：

\`\`\`
buildCustomSceneOption(input) → SceneOption
  → session.state = { ...state, phase:'scene-select', sceneOptions:[option] }
  → chooseScene(0)                       // 复用现有函数，不改状态机
  → phase: 'difficulty-select'
  → chooseDifficulty(...)                // 原链路
  → truth_generate → truth_review → truth_revise? → opening
\`\`\`

### 7.3 跳过的东西

- **不调用** \`scene_generate\`，过程面板不会出现「生成场景候选」，也不会有 \`set_scene_options\` 校验。
- 不触发场景候选数量/玩家入口两条校验。
- 其余阶段、校验、修复、journal、checkpoint 全部照旧。

### 7.4 兼容与回顾

- \`chooseScene\` 会写 \`scene_select\` journal 事件（含 \`sceneDesc\`），剧情回顾能显示自定义场景。
- 检查点里的 \`sceneOptions\` 携带这一条自定义项，旧档读取逻辑不变（\`mapSceneOptions\` 兼容）。
- 导出 JSON 无新字段，导入到旧版本也不会崩（旧版本只是看不到「自定义」标记）。

### 7.5 提示词影响

**不需要改提示词**。\`truth-protocol\` 的 user message 已经接收案件名/场景/描述/题材/玩家入口；\`playerHook\` 为空时已有「（未记录，按场景与描述自行设计调查入口）」的兜底。

### 7.6 边界与风险

- 玩家在描述里直接写「凶手是 X」→ 真相阶段会照抄，等于自证。处理：表单提示「不要写凶手/真相，只写你看到的现场」；不过程序过滤（语义判断归模型），truth-review 的零剧透契约兜底。
- 自定义案件不计入「三份候选」的避重列表（\`sceneRejects\`），因为它不来自 \`scene_generate\`。
- 长描述会占用 truth 阶段上下文，硬上限 300 字。
- **可选增强（不在本期）**：一句话 → 让 AI 补全成结构化场景（走一次 \`scene_generate\` 单候选调用）。先做无模型调用的表单版，简单、确定、免费。

## 8. 交互与状态

- 快捷键：⌘K 命令面板（M5）、1–4 选行动、⌘↩ 发送、Esc 关 dock、\`[\` \`]\` 切分支。
- 生成中：输入禁用、选项隐藏、顶栏显示「生成中 12s」+ 取消；其他分支生成只显示一行提示。
- 结束态：行动区变收尾区（重新生成后日谈 / 使用结局摘要），裁决入口隐藏。
- 失败：沿用 toast + 失败卡重试。
- 移动端：侧栏抽屉、dock 全宽覆盖、正文 15px。

## 9. 里程碑

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| M0 ✅ | 静态原型（Demo） | 三视图可点、日夜/壁纸/选项切换正常 |
| M1 | \`AppShell\` + \`Sidebar\` 壳，现有 Game 塞进正文区，Hud 塞进 StatusLine | dev 能玩、live 脚本用现有选择器通过 |
| M2 | 案件树进侧栏，\`casesRevision\`；ArchiveModal 退化为详情；导入导出搬侧栏 | 新建/切换/删除/导入后侧栏即时更新 |
| M3 | 正文去卡片 + 行动方案 A + Composer 单行 | 长局滚动、选项、快捷键、生成中锁定 |
| M4 | 大厅 / 新案件（含自定义案件）/ 难度三步 | 自定义案件能跳过 scene_generate 完成一局 |
| M5 | 卷宗/现场/过程/时间线进 dock；Hud 移除；⌘K | 所有原入口可达，无功能丢失 |
| M6 | 设置外观页、移动端、明暗、文档与脚本同步 | 全量检查绿 |

每一步独立提交、独立可回退。

## 10. 风险与回滚

1. **自动化钩子**：\`scripts/game-live-*.ts\` 依赖 11 个 \`data-*\`（\`data-game-busy\`、\`data-game-cancel\`、\`data-game-notice\`、\`data-message-action\`、\`data-story-user\`、\`data-action-loading\`、\`data-turn-rail\`、\`data-turn-rail-item\`、\`data-timeline-*\`、\`data-branch-*\`、\`data-case-chip\`）。重构必须保留或同步改脚本。
2. **长局性能**：现在靠 \`memo(Game)\`；拆分后要保证侧栏/dock 重渲染不带故事流。
3. **主题对齐**：日间是复刻值，需要一次 DSH 日间截图核对。
4. **信息可达性**：常驻栏取消后，卷宗/现场必须能一键到达（dock 图标 + 快捷键 + 新证据红点）。
5. **回滚**：UI 层改动集中，M1–M5 每步单独 commit，出问题整段 revert 不影响业务代码。

## 11. 验收清单

- \`npm run typecheck:all\` / \`npm test\`（22 脚本）/ \`npm run build\` 全绿。
- 手测：大厅继续、新案件（随机三份 / 自定义）、难度、开场、行动、分支、改写、重生成、复盘、时间线、卷宗、过程、裁决、结局、导入导出、日夜、壁纸、窄屏。
- 自定义案件专项：不出现 \`scene_generate\` 过程条目；checkpoint 的 \`sceneOptions\` 含自定义项；剧情回顾能显示；导出再导入不崩。
- 文档同步：\`docs/README.md\`、\`docs/全链路运行文档.md\`、本文件状态改为「已实施」。

## 12. 待确认

1. 大厅「继续上次调查」保持普通行（推荐），还是做成更大的主按钮块？
2. 自定义案件先做**表单版（无模型调用）**，确认？
3. 右侧 dock 默认收起（推荐），还是默认打开卷宗？
4. 三份卷宗保持现有字段与信息量（已确认，仅换视觉）——如无异议按此执行。

## 附录 A：Demo 里已经验证过的东西

- 侧栏 264px / 行 30px / 顶栏 42px / 正文 760px 的密度。
- 夜间 \`#151517\` + \`#1b1b1c\` 的可读性，日间白底。
- 行动方案 A（文档内、只留最新）与方案 B（单行 chip）的对比。
- 壁纸 + scrim 后可读性。
- 大厅、新案件三步、三份卷宗列表的文档式布局。
