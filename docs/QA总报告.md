# QA 总报告（四方向）

> 基线：Phase 6 完成后的 QA 轮；详细分报告见 qa-state.md、qa-state-2.md、qa-llm.md、qa-ui.md、qa-failure.md。
> 原则：测试工程师视角，覆盖全流程、行动选项、边界、故障注入。

## 结果

| 方向 | 报告 | 结论 |
|---|---|---|
| QA-A 状态机 / 行动选项 | docs/qa-state.md、docs/qa-state-2.md | 发现 P1，已修 |
| QA-B 真实模型内容 / 真相 | docs/qa-llm.md | 发现 P1，已修；内容覆盖仍需扩展 |
| QA-C 浏览器 UI / 交互 | docs/qa-ui.md | 发现移动端设置溢出，已修 |
| QA-D 故障注入 / 持久化 | docs/qa-failure.md | 49 项通过，无新增产品失败 |

## 已修复

1. **切换场景 playing 失效**
   - switchScene 先进入 scene-select；store 成功后才清空 messages/runId；失败保留旧局。
2. **ended 后入口不完整**
   - playerAction、mindPalaceSubmit、accuse、switchScene 加 phase 守卫；
   - applyTool 在 ended 后拒绝除 add_scene_image 外的状态工具。
3. **cost/amount 小数**
   - set_options cost 四舍五入并 clamp 0/1；
   - award_ap amount 四舍五入。
4. **未知行动绕过 AP**
   - 不是当前选项且无自由行动前缀 → 拒绝并提示。
5. **选项/场景数量静默截断**
   - 超过 4 个选项、非 3 个场景直接拒绝。
6. **opening 工具白名单**
   - 只允许 start_game / set_options / add_clue / add_suspicion / add_scene_image / add_easter_egg；禁止 submit_turn 覆盖开场。
7. **移动端设置侧栏溢出**
   - 侧栏在 <lg 隐藏，改为顶部 Tab 下拉 + 关闭按钮。
8. **重复选项文本 / singleton 失败占用**
   - set_options 拒绝重复文本；singleton 只有成功执行后才标记。
9. **档案重玩起始地点**
   - 重玩回到案件原始地点，不再沿用结局地点。
10. **smoke 测试路径**
   - 先选场景并 generateTruth，再 startGame，和真实入口一致。

## 测试门禁

- npm run typecheck：通过
- npm run typecheck:all：通过
- npm test：487 通过 / 0 失败
  - pipeline 84、edge 60、schema-trace 35、domain 56、graph 5、turn 48、context 53、operator 67、QA-D 49
- npm run build：通过

## 已知边界

- QA-B 真实模型只覆盖 daily/简单单样本；murder/mystery、困难、Graph Artist 真实调用仍建议下一轮补。
- 真实模型 smoke 已改为先 generateTruth，避免测试脚本按 lobby 路径误判。
- 活动 GameState 不落盘，刷新回大厅；日志 fail-open。
- 档案写入非事务，进程写到一半崩溃未注入。
