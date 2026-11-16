# mystery-engine Playwright 浏览器交互回归

- 日期：2026-11-16（Asia/Shanghai）
- 仓库：C:\Users\Administrator\Desktop\游戏记录\mystery-engine
- HEAD：09434ed（fix(E2E): final-call 路由/判定原因/动态AP/移动HUD与对比度 + QA报告）
- 方式：Playwright CLI 0.1.20，Chrome channel，headless，桌面视口 1440×900
- 入口：http://localhost:5173/
- 范围：只读 UI 回归；未修改功能代码，未保存提示词、档案或案件状态
- 模型：未调用模型。浏览器未配置 LLM，且在页面上对 **/api/chat/completions、**/api/anthropic/messages 做 abort 安全网；实际 modelRequests = []。未调用官方 DeepSeek，也无需使用 wb2api。

## 1. 执行命令

    # 1) 打开命名会话（Chrome channel）
    playwright-cli -s=qa open http://localhost:5173/ --browser=chrome --idle-timeout=0

    # 2) 执行完整只读交互（截图由脚本内 page.screenshot 写入 screenshots/qa-playwright/）
    playwright-cli -s=qa run-code --filename=C:\Users\Administrator\AppData\Local\Temp\mystery-qa-playwright\qa-flow.js

    # 3) 会话检查
    playwright-cli -s=qa list

说明：Playwright CLI 的 daemon 在当前 DSH 执行环境中会随单次命令结束而退出，因此上述 open + run-code 在同一执行批次内完成；run-code 使用页面内 Vite 模块注入只读测试夹具（见第 3.3、3.4 节），不写接口、不改代码。

## 2. 覆盖结果

| 项目 | 结果 | 证据 |
|---|---|---|
| 大厅 | 通过 | 标题「推理游戏引擎」；按钮「日间 / 选择模型 / 案件版本 / 设置 / 开 始 游 戏」完整；初始 data-theme=dark |
| 设置 | 通过 | 打开设置成功；12 个页签顺序：概览、操作手册、治理 Agent、流程、提示词、输出 Schema、模型路由、运行记录、数据、提供商 / 模型目录、外观、档案库 |
| 提示词顺序 | 通过 | 提示词列表 11 项，顺序见 2.1；首项编辑区正常加载（2327 字符） |
| 日/夜主题切换 | 通过 | dark → light → dark；data-theme 与 localStorage[mystery-theme] 均同步；日间 body 背景 rgb(244, 240, 232)；日间设置页截图正常 |
| 档案库 | 通过 | 档案库显示 1 个完结案件；《闭馆前的最后一班》/ 真相大白 / 标准 / 5 回合 / 线索 8（关键 5）；详情含「案件真相(本局权威设定)」、导出全文、删除 |
| 案件版本 | 通过 | 版本弹层显示「原始分支」（2 个快照）与「分支 2 · 从回合 1 分支」（2 个快照）；可打开检查点详情（回合 1 · 响应后） |
| 最终指控入口 | 通过 | 行动 Dock 2/5 → 推理 / 指控 → 「我现在就要最终指控(随时可以)」→ 输入 → 「整理主张」→ 「请确认系统理解的指控」确认卡 |
| 页面错误 | 通过 | pageerror = []；console error = [] |
| 模型调用 | 通过（未触发） | modelRequests = []；未触达官方 DeepSeek |

### 2.1 提示词顺序（DOM 实测）

1. 引擎骨架 / GM 人设（engine-skeleton）
2. 游戏规则 / 玩家偏好（gm-rules）
3. 场景生成协议（scene-protocol）
4. 真相生成协议（truth-protocol）
5. 真相审查官（truth-review）
6. 开局正文（start-game-prompt）
7. 行动回合协议（action-protocol）
8. 推理复盘（reasoning-prompt）
9. 最终指控判定（judge-claim）
10. 最终指控（accuse-prompt）
11. 线索关系图（clue-graph）

该顺序与 src/governance/prompt-defs.ts 的 PROMPT_ORDER 一致，覆盖系统提示 → 场景 → 真相 → 开局 → 回合 → 推理 → 终局 → 线索图的数据流顺序。

## 3. 详细记录

### 3.1 大厅 / 主题

- 初始：data-theme=dark，HUD 显示「日间」按钮。
- 点击「日间」：data-theme=light，localStorage[mystery-theme]=light，body 计算背景 rgb(244, 240, 232)。
- 日间设置弹层：正常渲染，无 pageerror/console error。
- 点击「夜间」：data-theme=dark，localStorage[mystery-theme]=dark。
- 主题切换未重启会话，未丢失当前页面状态。

### 3.2 档案库

- 实例来自磁盘真实档案：saves/cases/闭馆前的最后一班/case.json（只读）。
- 列表：1 个完结案件；结果 真相大白；5 回合；8 线索；关键线索 5。
- 详情：打开成功；显示完整案件摘要与「案件真相(本局权威设定)」；操作按钮「导出全文」「删除」可见；未点击导出/删除。

### 3.3 案件版本

由于当前浏览器会话没有真实运行产生的 checkpoint，使用页面内只读夹具在 localStorage / 内存中建立 QA 版本夹具：

- 案件：QA 版本夹具（truth 复用真实档案《闭馆前的最后一班》）
- 原始分支：开场（AP 5 / 0 线索）、回合 1 · 响应后（AP 4 / 0 线索）
- 分支 2：由「回合 1 · 响应后」分出，包含 分支起点 · 回合 1、回合 2 · 响应后
- 弹层显示：原始分支 / 当前 / 2 个快照，分支 2 / 从回合 1 分支 / 2 个快照
- 点击 回合 1 · 响应后 后，底部检查点详情正常展开（正文：档案柜第三层有一封没有署名的信）。
- 未点击「切换到此分支」「从这里分支」，避免改动当前状态。

### 3.4 最终指控入口

使用页面内只读会话夹具（复用真实档案 truth；6 条已发现线索；AP 2/5）：

1. 点击 推理 / 指控 页签；
2. 点击「我现在就要最终指控(随时可以)」；
3. 输入：我认为这不是亡魂作祟，而是林知夏与陈砚为了转移闭架库旧书所做的安排；关键依据是纸条笔迹、钥匙归属和消防通道记录。
4. 点击「整理主张」；
5. 出现 **「请确认系统理解的指控」** 确认卡，含 指认 / 结论 / 引用证据 三项。

**限制**：本次未配置模型，因此 prepareAccusation 走确定性 JudgmentEngine fallback，确认卡的 引用证据 显示「未引用已发现证据」，未完全识别 显示原始主张全文。这是无模型 fallback 的预期行为，不是 UI 崩溃；真实 AI 解析质量未在本轮验证。未点击「提交裁决」，避免写结局。

## 4. 错误

- pageerror：0
- console error：0
- modelRequests：0（没有任何 /api/chat/completions 或 /api/anthropic/messages 请求）
- 未观察到空白页、弹层裁切或页面脚本异常。

## 5. 截图索引（screenshots/qa-playwright/）

| 文件 | 内容 |
|---|---|
| 01-lobby-dark.png | 大厅，夜间主题 |
| 02-settings-overview.png | 设置概览，12 页签 |
| 03-prompt-order.png | 提示词页签 + 11 项提示词顺序 + 首项编辑区 |
| 04-lobby-light.png | 大厅，日间主题 |
| 05-settings-light.png | 设置弹层，日间主题 |
| 06-lobby-dark-restored.png | 切回夜间主题 |
| 07-archive-list.png | 档案库列表（1 个完结案件） |
| 08-archive-detail.png | 档案详情（摘要 + 案件真相） |
| 09-case-versions.png | 案件版本（原始分支 + 分支 2） |
| 10-case-version-detail.png | 检查点详情（回合 1 · 响应后） |
| 11-final-accusation-entry.png | 最终指控输入入口 |
| 12-final-accusation-confirm.png | 「请确认系统理解的指控」确认卡 |

机器可读审计：screenshots/qa-playwright/audit.json

## 6. 结论

大厅、设置 12 页签、提示词顺序、日/夜主题切换、档案库列表/详情、案件版本树/检查点详情、最终指控入口均可正常打开和交互；全程无 pageerror / console error，无模型请求。唯一需要说明的是最终指控确认卡使用无模型 fallback，AI 解析质量与真实证据 pill 未覆盖。
