# QA-C:浏览器 UI / 交互验收报告

- 日期:2026-11-15(Asia/Shanghai)
- 范围:设置治理中心全部 tab、v2 / 经典界面、桌面 / 窄屏、流程只读/可编辑、Graph、Trace、治理 Agent、Dock、控制台错误
- 结论:**有条件通过**。桌面端与 v2/经典主界面全部通过;窄屏设置弹窗存在真实布局问题(见「失败项」),其余核心交互无控制台错误。
- 原则:本报告只记录 QA,不改功能代码。

## 1. 环境与模型

| 项目 | 值 |
|---|---|
| 仓库 | `C:\\Users\\Administrator\\Desktop\\游戏记录\\mystery-engine` |
| 运行方式 | Vite dev server + 无头 Chromium(CDP 真实鼠标/键盘事件) |
| 桌面视口 | 1440×960 |
| 窄屏视口 | launch 390×844(Chromium 窗口实际截图 478×690,仍低于 Tailwind `lg` 1024px 断点) |
| 浏览器 | Chromium(DSH 环境自带 Playwright 缓存) |
| 模型 | **未调用真实 LLM**。QA 通过浏览器动态 import `/src/store.ts` + `createInitialState()` 注入确定性案件状态;Trace 读取的是既有 `logs/trace.jsonl` / `logs/turns.jsonl`,截图中的模型名为历史记录里的 `deepseek-chat`。 |
| 数据副作用 | 流程编辑测试会临时写 localStorage,测试后已精确恢复原值;未写档案、未写 `saves/`、未改 `logs/`、未读 `.env`。 |

## 2. 命令与结果(最终工作树)

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | ✅ 通过 |
| `npm run typecheck:all` | ✅ 通过 |
| `npm test` | ✅ 退出码 0;9 个套件合计 **457 通过 / 0 失败**(pipeline 84、edge 60、schema-trace 35、domain 56、graph 5、turn 48、context 53、operator 67、qa-failure 49) |
| `npm run build` | ✅ 通过(Vite 打包成功;仅有既有的 configLoader / chunk-size 警告,非本次 UI 回归) |

说明:QA 用的临时浏览器驱动脚本已删除,未作为测试资产提交;最终工作树不包含临时脚本。

## 3. 覆盖矩阵

### 3.1 桌面端(1440×960)

| 检查项 | 结果 | 证据/说明 |
|---|---|---|
| v2 三栏(调查板 / 故事流 / 线索图)+ 底部 Dock | ✅ | 3 条线索、1 条疑点、2 条关系正常渲染;截图 `screenshots/qa-ui/desktop-v2.png` |
| 经典 MainPlay 切换 | ✅ | HUD「经典界面」切回 MainPlay;AP/turn/clues 状态前后一致 `{phase:playing, ap:3, turn:2, clues:3}`;截图 `desktop-classic.png` |
| 切回 v2 | ✅ | HUD「v2 调查板」恢复三栏 |
| Dock 行动选择 / 取消 | ✅ | 点行动出现「已选择」,取消后清除 |
| Dock 推理 / 指控 tab | ✅ | 点击后出现推理复盘内容,可切回「行动」 |
| Dock 自由输入 | ✅ | `#free-input` 可见 |
| Dock AP 状态 | ✅ | 显示 `3/5` 与负面影响点 |
| Graph 节点 / 关系 / 详情 | ✅ | 3 节点 · 2 关系;点击铜扣节点显示「边缘有新鲜刮痕」详情;截图 `desktop-graph.png` |
| 设置弹窗打开/关闭 | ✅ | 遮罩关闭正常 |

### 3.2 设置全部 tab(桌面端)

12 个 tab 全部可点击并渲染,内容长度均 > 700 字符:

| # | Tab | 检查结果 | 关键内容 |
|---:|---|---|---|
| 1 | 概览 | ✅ | 当前案件 / 当前模型 / 提示词覆盖 / 最近调用 |
| 2 | 操作手册 | ✅ | 「5 分钟上手」「设置页地图」 |
| 3 | 治理 Agent | ✅ | 「安全边界」「只读工具白名单」 |
| 4 | 流程 | ✅ | 「流程拓扑」「可执行区间」 |
| 5 | 提示词 | ✅ | 阶段提示词列表/编辑 |
| 6 | 输出 Schema | ✅ | 工具 schema 列表 |
| 7 | 模型路由 | ✅ | 「角色覆盖」/「阶段覆盖」 |
| 8 | 运行记录 | ✅ | Run / 调用记录 / 回合记录 |
| 9 | 数据 | ✅ | 「已归档案件」「提示词覆盖」 |
| 10 | 提供商 / 模型目录 | ✅ | 「AI 接入」 |
| 11 | 外观 | ✅ | 「外观设置」/壁纸 |
| 12 | 档案库 | ✅ | 「档案库」/完结案件 |

截图:`desktop-settings-pipeline.png`、`desktop-settings-agent.png`、`desktop-settings-trace.png`、`desktop-settings-agent-dryrun.png`。

### 3.3 流程只读 / 可编辑

| 检查项 | 结果 | 说明 |
|---|---|---|
| 流程画布显示 10 个节点与可执行区间 | ✅ | 第 3–5 节点(truth_generate / truth_review / truth_revise)为可执行区间 |
| 状态机节点只读 | ✅ | 点击「场景生成」显示「固定状态机 · 不可编排」,不出现「绑定提示词」编辑区 |
| Runtime 节点可编辑 | ✅ | 点击「真相生成」显示「绑定提示词」「绑定模型」「进入条件」「执行后分支」「复制阶段/删除阶段」 |
| 编辑写入 localStorage | ✅ | 修改显示名后 `mystery-pipeline-topology` 出现「真相生成 QA」 |
| 编辑恢复 | ✅ | 测试后恢复原 localStorage,UI 不再显示测试名 |
| 新增/重排控件 | ✅ | 「＋ 新增可执行阶段」「恢复默认」可见;Runtime 节点 ↑/↓/⧉/× 控件存在 |

截图:`desktop-settings-pipeline.png`。

### 3.4 Graph / Trace / 治理 Agent

| 检查项 | 结果 | 证据 |
|---|---|---|
| Graph fallback 渲染 | ✅ | 3 节点/2 关系;桌面与窄屏都可渲染;节点点击详情正常 |
| Graph Artist 按钮 | ⚠️ 未实测真实调用 | 未配置模型,未点「AI 重排关系图」;当前显示程序 fallback 布局,属于预期降级 |
| Trace Run 视图 | ✅ | 截图显示 **Run (4)**;Run 详情含 8 回合/4 调用;导出/刷新按钮可见 |
| Trace 调用记录 | ✅ | **调用记录 (33)**;可切换 |
| Trace 回合记录 | ✅ | **回合记录 (11)**;可切换 |
| Trace 自动断言 | ⚠️ 测试脚本误报 | 自动化正则转义错误导致 `desktop.trace.loaded-data` 断言读到 -1;截图与人工核对均显示数据已加载,不是产品失败 |
| 治理 Agent 只读快照 | ✅ | 安全边界/白名单可见;统计卡片:提示词 10、Schema 16、提供商 0、模型 0(新浏览器无本地模型配置) |
| Agent dry-run | ✅ | 点「预览变更（dry-run）」显示「无变化 / 阶段「真相审查」保持继承,没有变化」,未写入;截图 `desktop-settings-agent-dryrun.png` |
| Agent 确认/回滚 | ⚠️ 未执行 | 只读快照与 dry-run 已通过;未点「确认写入」,避免改本地配置 |

### 3.5 窄屏(478×690 实际截图;<1024px)

| 检查项 | 结果 | 说明 |
|---|---|---|
| v2 单栏 + 三页签 | ✅ | 调查板 / 故事流 / 线索图页签可见;默认故事流 |
| 调查板页签 | ✅ | 切到调查板出现线索搜索框 |
| 线索图页签 | ✅ | 切到线索图显示 3 节点/2 关系 |
| Dock 默认折叠 | ✅ | 显示「展开 ▸」,操作区隐藏 |
| Dock 展开/收起 | ✅ | 展开后出现行动按钮与 `3/5`;收起恢复 |
| 经典界面 | ✅ | 显示 MainPlay 的自由行动输入;无横向溢出 |
| 经典/v2 状态一致 | ✅ | `{phase:playing, ap:3, turn:2, clues:3}` 不变 |
| 设置窄屏 | ❌ | 见失败项:侧栏固定 192px 挤压内容,出现横向溢出/文字被裁切 |
| 设置关键 tab 可点 | ✅ | 概览/治理 Agent/流程/运行记录/外观/档案库可切换(内容被挤压但仍渲染) |

截图:`mobile-v2.png`、`mobile-dock.png`、`mobile-classic.png`、`mobile-settings-pipeline.png`。

## 4. 控制台错误

| 视口 | console.error / window.error / unhandledrejection |
|---|---|
| 桌面 1440×960 | **0 条** |
| 窄屏(<1024px) | **0 条** |

所有设置 tab 切换、流程编辑/恢复、Agent dry-run、Trace 切换、Dock 操作、v2/经典切换期间均未产生控制台异常。

## 5. 失败项

### F1(真实 UI 缺陷,中优先级)窄屏设置弹窗横向溢出

- 复现:窄屏(<1024px)打开「设置」→ 任意内容较多的 tab(如「流程」)。
- 现象:设置弹窗侧栏固定 `w-48`(192px),弹窗宽度约 96vw;右侧内容区只剩约 182px,流程拓扑/提示词等控件被裁切,页面出现横向溢出。截图 `mobile-settings-pipeline.png` 可见「流程拓扑」标题与选项文字被挤压。
- 影响:窄屏下治理中心基本不可用;主游戏 v2/经典本身正常。
- 建议(未在本轮改代码):设置弹窗在窄屏改为上下结构/抽屉侧栏,或 `aside` 在 `lg` 以下折叠为顶部 tab;至少给内容区 `min-w-0` + 横向滚动/`flex-col`。
- 归类:**产品 UI 问题,不是测试环境问题**。

### F2(测试脚本误报,非产品问题)Trace 数量正则

- 自动化断言 `desktop.trace.loaded-data` 解析 `Run (\d+)` 失败,返回 -1/-1/-1;实际截图显示 Run (4)、调用 (33)、回合 (11),界面数据已加载。
- 原因:QA 临时脚本在页面 eval 中正则转义层级错误。
- 处理:人工核对截图,记为 **PASS**;临时脚本已删除,不影响产品。

## 6. 边界与未覆盖

- **真实模型**:未调用 LLM,未验证真实开场/回合生成、Graph Artist AI 重排、Agent 写入后的版本/回滚、真实延迟与 token 成本。
- **浏览器**:仅 Chromium headless;未测 Firefox/Safari、真实 iOS/Android 设备、触屏手势/软键盘。
- **设置窄屏**:因 F1,只验证了 6 个关键 tab 的“可渲染/可切换”,未逐项操作 12 个 tab 的复杂控件。
- **提供商/档案库**:只验证渲染,未做新增/删除/上传/导出等写操作,避免污染本地配置与文件。
- **Trace**:使用既有历史日志(可能来自前序真实模型调用),不是本轮新生成。
- **流程编辑**:验证了显示名写入与恢复;未实际点击「确认」类破坏性操作,未验证跨刷新持久化后的执行语义(已有纯逻辑 pipeline 测试覆盖)。
- **窄屏实际宽度**:CDP 启动参数 390×844,但 Chromium 最小窗口导致截图为 478×690;仍低于 `lg` 1024px,移动布局逻辑成立,但严格 375/390px 设备建议后续用设备模拟再测。

## 7. 证据文件

截图目录:`screenshots/qa-ui/`(该目录在 `.gitignore` 中,仅本地产物)

- `desktop-v2.png` — v2 三栏
- `desktop-classic.png` — 经典 MainPlay
- `desktop-dock.png` — Dock 行动/推理
- `desktop-graph.png` — 线索图节点详情
- `desktop-settings-pipeline.png` — 流程只读/可编辑
- `desktop-settings-agent.png` / `desktop-settings-agent-dryrun.png` — 治理 Agent 快照/dry-run
- `desktop-settings-trace.png` / `desktop-settings-trace-turns.png` — Trace Run/回合
- `mobile-v2.png` / `mobile-dock.png` / `mobile-classic.png` — 窄屏基础界面
- `mobile-settings-pipeline.png` — **F1 横向溢出证据**

## 8. 最终判断

- 桌面端:✅ 通过。v2/经典、全部设置 tab、流程只读/可编辑、Graph、Trace、治理 Agent、Dock 均正常;控制台 0 错误。
- 窄屏主游戏:v2/经典、三页签、Dock 展开收起均正常;控制台 0 错误。
- 窄屏设置:❌ 存在 F1 布局缺陷,建议单独立项修复,不影响本轮桌面验收。
