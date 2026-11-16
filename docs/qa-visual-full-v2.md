# mystery-engine 视觉巡检报告（第二轮 · qa-visual-full-v2）

- 日期：2026-11-16
- 范围：UI 复测 + 上一轮两个 P1 修复（移动端 HUD 换行 / 夜间弱化文字对比度）
- 环境：本地 Vite dev server（worktree，127.0.0.1:5173），Microsoft Edge headless（Playwright 1.58）
- 桌面视口：1440×900 DPR1
- 移动视口：390×844 DPR2（isMobile/hasTouch）
- 主题：夜间 `data-theme=dark` / 日间 `data-theme=light`
- 截图：`screenshots/qa-visual-v2/`（50 张）
- 机器审计：`screenshots/qa-visual-v2-audit.json`

## 1. 方法

复用上一轮的页面内 Vite 模块注入方案：通过 `/src/store.ts`、`/src/engine/game.ts` 注入固定案件（雾港旧灯塔）、档案与检查点夹具；所有 `/api/*` 在浏览器侧只读 mock，不调用真实模型、不写本地存档。本轮新增 v2 行动 Dock「推理 / 指控」页签的点击路径，覆盖最终指控确认卡。

## 2. 截图索引（50 张）

### 桌面 · 夜间 / 日间各 21 张

- `{dark|light}-01-lobby.png`
- `{dark|light}-02-scene-select.png`
- `{dark|light}-03-difficulty-select.png`
- `{dark|light}-04-v2-three-column.png`
- `{dark|light}-05-classic.png`
- `{dark|light}-06-settings-01-overview.png` … `{dark|light}-06-settings-13-versions.png`（13 页签）
- `{dark|light}-07-archive-list.png`
- `{dark|light}-08-archive-detail.png`
- `{dark|light}-09-case-timeline.png`
- `{dark|light}-10-accuse-confirm.png`

### 移动端 390×844 · 夜间 / 日间各 3 张

- `mobile-390x844-{dark|light}-01-lobby.png`
- `mobile-390x844-{dark|light}-02-v2.png`
- `mobile-390x844-{dark|light}-03-settings.png`

## 3. 修复项

### 3.1 移动端 HUD 换行（上一轮 P1）

- 现状：`src/ui/layout.tsx` 的 HUD 在 390px 下由 `flex-wrap` 换成多行，实测高度约 216px；「案件版本 / 经典界面」被压成 47×95px 竖排按钮，主内容从 y≈242 才开始。
- 修复：
  - HUD 移动端改为 `flex-nowrap` + 单行；次要信息（案件名副标题、难度徽章、回合数、AI 思考中）在小屏隐藏，桌面 `sm:` 恢复。
  - 模型选择器移动端只显示图标，隐藏模型名；各按钮内边距在移动端收窄。
- 复测：390×844 下 6 张移动截图 HUD 均为 `rows=1`，高度 49–54px；`docW=390`，无横向滚动。

### 3.2 夜间弱化文字对比度（上一轮 P1）

- 现状：`text-slate-500/600` 的 9–12px 辅助文字在深色卡片上低于 4.5:1。
- 修复：`src/style.css` 夜间主题覆盖 `text-slate-500 → #a8b3c4`、`text-slate-600 → #94a3b8`；本轮同时把日间 `text-slate-400/500/600` 提升到 `#5f584e`，并补齐 `text-yellow-*` / `bg-emerald-950` 的日间主题覆盖。
- 复测：50 张截图 `lowCount=0`（审计按 4.5:1 阈值统计正文/小字），夜间最小可读比 4.7+；日间普通文字最小 4.55+。

## 4. 覆盖结果

| 项目 | 结果 |
|---|---|
| 大厅 / 场景选择 / 难度选择 | 两主题桌面与移动端均正常 |
| v2 三栏 + 行动 Dock | 两主题正常；移动端单栏、HUD 单行 |
| 经典界面 | 两主题正常，无横向滚动 |
| 设置 13 页签 | 两主题逐页点击并截图；无 pageerror / console error |
| 档案库列表 / 详情 | 夹具 1 个完结案件；结果徽标、真相摘要、回放、按钮可见 |
| 案件版本 | 原始分支 + 1 个响应后快照；分支/切换按钮可见 |
| 最终指控确认卡 | 两主题 1440×900 均完成「推理 / 指控」页签 → 输入 → 整理主张 → 确认卡截图 |
| 移动端 390×844 | 大厅 / v2 / 设置弹层均截图；HUD 单行、无横向滚动 |
| 空态 / 禁用态 | 设置未配置模型、档案无图、行动不可用等状态可见 |

## 5. 机器审计

- 截图：50
- pageerror / console error：0
- 横向溢出：0（所有截图 `document.documentElement.scrollWidth === innerWidth`）
- 低对比度文本：0
- 移动端 HUD：`{rows:1, height:49–54, width:358}`
- 审计文件：`screenshots/qa-visual-v2-audit.json`

## 6. 剩余限制

1. 夹具只覆盖 1 个案件、1 个检查点、1 条档案；多结果（win/lose/social-fail）、多分支、空档案未逐一截图。
2. 未验证真实模型返回、真实生图、真实模型列表等外部服务；最终指控确认卡的判定内容来自 mock SSE。
3. 大厅装饰性背景文字仍有极低对比度元素（审计 `lowCount` 不计入），属于氛围装饰，不影响信息阅读。
4. 移动端页面总高在部分页面仍需少量纵向滚动；HUD 压缩后首屏已能看到故事流。

## 7. 结论

**复测通过。** 上一轮两个 P1（移动端 HUD 换行、夜间弱化文字对比度）已修复并由 50 张新截图 + 审计 JSON 验证；桌面/移动、夜间/日间核心页面无脚本错误、无横向滚动、无低对比度正文。
