# UI E2E 验收:日夜主题 / 提示词顺序 / 档案库 / 案件版本 / 滚动

- 日期:2026-11-15
- 任务:只读浏览器 UI 验收,不修改功能代码
- 测试入口:Vite dev server + 无头 Chromium(CDP 真实鼠标/键盘/滚动事件)
- 视口:1440×960(桌面)
- 模型:**未调用真实 LLM**。通过浏览器 `import('/src/store.ts')` 注入确定性案件状态、20 条档案、24 个 checkpoint;仅用于 UI 交互验证。
- 基线:起始工作树为 `910e6f1`;测试期间存在并行任务未提交改动,以下结果对应测试时加载的工作树。

## 结论

**有条件通过。** 4 个指定区域中:

- 日夜主题切换/持久化:功能正常,但**日间主题存在明显对比度缺陷**。
- 提示词顺序:顺序正确,但有 2 个新阶段的列表标签未本地化。
- 档案库标题栏按钮:正常。
- 案件版本面板:正常;详情头部显示原始枚举 `turn_before`(显示层小问题)。
- 滚动:故事流跟随/回到最新、档案列表、案件版本快照列表均正常。

自动化交互检查共 28 项,27 项通过;唯一失败项是日间主题对比度探针(视觉确认,见问题 1)。控制台错误 **0**。

## 问题清单

### P1 — 日间主题下浅色文字对比度不足

- ID:UI-THEME-01
- 等级:P1(可读性/视觉可用性)
- 现象:切到日间主题后,关键线索、栏目标题、部分按钮/徽章仍使用亮色 accent,在米白背景上几乎不可读。截图 `desktop-light.png` 中:
  - 关键线索「一枚刻着编号的铜扣…」使用 `text-amber-100`,几近淡出;
  - 「调查板」「故事流」「线索图」等标题使用 `text-amber-200/90`;
  - HUD 难度、按钮等琥珀/紫色 accent 仍偏亮。
- 证据:日间主题截图为 `screenshots/qa-ui2/desktop-light.png`。计算样式示例:关键线索文字为 `oklch(0.962 0.059 95.617)`,所在面板背景约 `#fbf8f1`,对比度远低于 WCAG AA 4.5:1。
- 原因判断(静态观察):`src/style.css` 的 `html[data-theme='light']` 只覆盖了 `text-slate-100/200/300/400…` 等 slate 色;未覆盖 `text-amber-*`、`text-violet-*`、`text-green-*`、`text-red-*` 等 accent。关键线索使用 `text-amber-100`(`InvestigationBoard.tsx`),因此仍保留夜间亮色。
- 建议:在 light theme 中为 amber/violet 文字增加深色变体(例如 amber-700/800、violet-700),或统一用 `color-mix`/主题 token;同时检查 HUD、Graph 节点、Dock 按钮、设置页标题。**本轮未改功能代码。**

### P3 — 提示词页新阶段标签未本地化

- ID:UI-I18N-01
- 等级:P3(文案一致性)
- 现象:提示词列表左侧阶段副标题显示:
  - `judge_claim · judge-claim`
  - `clue_graph · clue-graph`
  其它阶段均显示中文,如「系统提示 · engine-skeleton」「场景生成 · scene-protocol」。截图 `screenshots/qa-ui2/desktop-settings-prompts.png`。
- 原因判断:`SettingsModal.tsx` 的 `STAGE_LABELS` 未包含 `judge_claim` / `clue_graph`。
- 影响:仅显示层,不影响提示词顺序/保存;建议补两条中文标签。

### P3 — 案件版本详情显示原始枚举

- ID:UI-CASE-01
- 等级:P3(文案一致性)
- 现象:案件版本面板中列表行显示「回合 1 · 行动前」,但点击后底部详情标题显示 `turn_before · 回合 1`,混用英文枚举。截图 `screenshots/qa-ui2/desktop-case-timeline.png`。
- 原因判断:`CaseTimelineModal.tsx` 详情标题直接使用 `selected.kind`。
- 影响:仅显示层;建议增加 `kindLabel(kind)` 映射,与列表一致。

## 通过项与证据

### 1. 日夜主题切换

| 检查 | 结果 | 证据 |
|---|---|---|
| 初始为夜间(`data-theme=dark`,按钮显示「日间」) | ✅ | body 背景约 `rgb(2, 6, 23)` |
| 点击切换日间 | ✅ | `data-theme=light`;localStorage `mystery-theme=light`;body 背景 `rgb(244, 240, 232)` |
| 日间切回夜间 | ✅ | `data-theme=dark`;localStorage `mystery-theme=dark` |
| 刷新后主题保持 | ✅ | reload 后仍为 dark/dark |
| 日间可读性 | ❌ | 见 UI-THEME-01;截图 `desktop-light.png` |
| 夜间视觉 | ✅ | `desktop-dark.png` |

### 2. 提示词顺序

按数据流顺序的 11 项实际顺序与预期完全一致:

```text
engine-skeleton → gm-rules → scene-protocol → truth-protocol → truth-review
→ start-game-prompt → action-protocol → reasoning-prompt → judge-claim
→ accuse-prompt → clue-graph
```

- 列表项数量:11/11 ✅
- 点击最后一项 `clue-graph` 能切换到「线索关系图」编辑区 ✅
- 仅有 `judge_claim` / `clue_graph` 阶段标签未本地化(UI-I18N-01)
- 截图:`screenshots/qa-ui2/desktop-settings-prompts.png`

### 3. 档案库标题栏按钮

注入 20 条档案后打开「设置 → 档案库」:

- 标题正确显示「档案库(20 个完结案件)」✅
- 列表可滚动:列表容器 `scrollHeight=2693 / clientHeight=627` ✅
- 点击「档案测试案 1」进入详情后,标题栏按钮全部出现:
  - `← 返回档案库` ✅(点击后回列表)
  - `导出全文` ✅(存在且可点击;未实际下载,避免产生文件)
  - `删除` ✅(存在;未点击,避免触发 confirm/删除)
- 设置内嵌档案库没有独立「关闭」按钮,由设置弹窗外层关闭;符合当前 `ArchivePanel` 嵌入方式,未判定为缺陷。
- 截图:`screenshots/qa-ui2/desktop-archive-list.png`、`screenshots/qa-ui2/desktop-archive-detail.png`

### 4. 案件版本面板

- HUD 显示「案件版本」按钮,点击打开模态 ✅
- 显示「原始分支」「当前」「24 个快照」✅
- 快照列表可滚动:模态内滚动容器 `scrollHeight=2044 / clientHeight=589` ✅
- 点击「回合 1 · 行动前」显示底部详情与「收起」✅
- 每行「从这里分支」按钮存在 ✅(未点击,避免修改本地 checkpoint 树)
- 截图:`screenshots/qa-ui2/desktop-case-timeline.png`

### 5. 滚动行为

| 区域 | 检查 | 结果 |
|---|---|---|
| v2 故事流 | 14 段回放时滚动容器溢出 `1787/422` | ✅ |
| 故事流自动跟随 | 滚到顶部触发「↓ 回到最新」,点击后回到底部 | ✅ |
| 档案库列表 | 20 条时列表独立滚动 `2693/627`;设置内容区不重复滚动(`723/723`) | ✅ |
| 案件版本面板 | 24 个快照时列表滚动 `2044/589` | ✅ |
| 全局 | 控制台无滚动相关错误 | ✅ |

截图:`screenshots/qa-ui2/desktop-story-scroll.png`

## 控制台

桌面 1440×960 全程(主题切换、提示词、档案库、案件版本、滚动):**0 条 console.error / window.error / unhandledrejection**。

## 边界 / 未覆盖

- 未调用真实 LLM;案件、档案、checkpoint 均为注入夹具,不代表真实内容长度/图片资源场景。
- 仅桌面 1440×960;未测 390/768 窄屏下的主题与档案库标题栏换行。
- 「导出全文」「删除」「从这里分支」「重跑」等会写文件/改数据的操作只验证按钮存在与可点,未实际确认副作用。
- 日间主题截图是基于 v2 主界面;设置弹窗/档案库详情在日间主题下大概率同样受 accent 对比度影响(同一 CSS 覆盖层),但未逐页截图。
- 未修改任何功能代码;临时浏览器脚本已删除。

## 截图路径

- `screenshots/qa-ui2/desktop-dark.png` — 夜间主题
- `screenshots/qa-ui2/desktop-light.png` — **日间主题(问题 1 证据)**
- `screenshots/qa-ui2/desktop-settings-prompts.png` — 提示词顺序与未本地化标签
- `screenshots/qa-ui2/desktop-archive-list.png` — 档案库列表
- `screenshots/qa-ui2/desktop-archive-detail.png` — 档案库标题栏按钮
- `screenshots/qa-ui2/desktop-case-timeline.png` — 案件版本面板/详情
- `screenshots/qa-ui2/desktop-story-scroll.png` — 故事流滚动
