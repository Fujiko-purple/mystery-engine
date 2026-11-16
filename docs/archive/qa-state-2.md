# QA-A 状态机 / 行动选项边界报告（state-2）

- 日期：2026-11-15
- 范围：行动选项 cost 0/1、AP=0、AP 奖励/回满、负面 0→3、切换场景、重开/档案重玩、phase 守卫
- 模型：**不调用真实 LLM**。QA-A 为确定性引擎边界测试，使用 `__setChatTransportForTest` 注入；应用模型 `cn:deepseek-v4.1-flash` 不参与本轮。真实模型内容一致性见 QA-B 报告。
- 分工：本报告（QA-A）负责引擎/状态机/选项边界；agent-12 负责浏览器 UI（`scripts/_qa-ui.ts`）及其 `scripts/_scratch-qa.ts` 场景探针。本报告引用其 switchScene 探针结果，不复跑浏览器 UI，不修改其脚本。
- 结论：**未通过 QA 出口标准**。`npm test` 全绿，但 QA-A 专项发现 **2 个 P1**（切换场景 playing 失效并丢历史；ended 后多个引擎入口仍可改状态）和若干 P2/P3 边界缺口。未改任何功能代码，仅新增本报告。

---

## 一、执行命令与结果

| 命令 | 结果 | 说明 |
|---|---|---|
| `npm test` | **通过（exit 0）** | edge 60/60、schema 35/35、domain 56/56、graph 5/5、turn 48/48、context 53/53、operator 67/67、QA-D 49/49；全部 0 失败 |
| `npm run typecheck` | **通过（exit 0）** | `tsc --noEmit`，src 无类型错误 |
| `npm run typecheck:all` | **失败（exit 2）** | 失败均来自未跟踪的 QA scratch 脚本，不是 src 功能代码：`_qa-ui.ts` 使用浏览器相对路径 `/src/store.ts`；`_scratch-qa.ts/_scratch-qa2.ts/_scratch-qa3.ts/_scratch-qa5.ts/_scratch-store2.ts/qa-llm.ts` 有未使用变量或错误导入。未修改这些文件。 |
| `npx tsx scripts/_scratch-qa.ts` | 已运行 | agent-12 探针：`switchScene playing => phase=playing, sceneOptions=0, clues=1, ap=3`；`switchScene ended => phase=ended, sceneOptions=0, ending=true`。与 QA-A 结论一致：场景切换在 playing/ended 均 no-op。 |
| `npx tsx -`（内联 QA-A 探针） | 已运行 | 31 项通过 / 17 项失败；其中 C1/C2 的失败是测试判据把“调用次数=2”误算失败（AP 实际正确），B2 的失败是第 5 个选项被静默丢弃；其余为下述真实边界缺口。未落盘为测试文件（遵守“停止新增测试”）。 |
| `npx tsx -`（store `doSwitchScene` 探针） | 已运行 | `phase=playing, sceneOptions=0, messages=2, history=1, lastText='(AI 未产生有效回复,请重试)'`；旧消息被清空、旧 history 被错误文本替换。 |
| `npx tsx -`（`replayArchive` 探针） | 已运行 | 同案重玩通过：`phase=playing, caseName=旧案, sceneName=旧书店, ap=5, clues=0, truth=true, evidenceDiscovered=0, history=1`，正文正常。 |

> 说明：`typecheck:all` 的失败是 QA 并行产生的 scratch 文件造成的工具链噪音；`npm run typecheck` 已确认 src 通过。若 CI 要求 `typecheck:all`，需先清理/隔离这些未跟踪脚本（不属于本轮 QA-A 功能修复）。

---

## 二、边界结论摘要

| 等级 | 问题 | 结论 |
|---|---|---|
| **P1** | 切换场景（playing）无效且丢历史 | 用户确认“切换场景”后，`set_scene_options` 因 playing 守卫拒绝；`switchScene` 变成 no-op，但 `store.doSwitchScene` 已先清空 messages/runId，随后把错误正文写入 history。 |
| **P1** | ended 后 phase 守卫不完整 | `playerAction` / `mindPalaceSubmit` / `accuse` 会把 `lastText` 清空；`playerAction` / `accuse` 还会把 `turnCount` +1。`set_scene` / `set_options` / `submit_turn` / `award_ap` / `add_negative_impact` 在 ended 后仍可改状态。UI 有 disabled 兜底，但引擎入口不设防。 |
| **P2** | cost 小数未被夹到 0/1 | `set_options` 与 `submit_turn` 的 `cost:0.5` 保留 0.5；`playerAction` 会扣 0.5，AP 变 2.5；`award_ap` 的 `amount:1.5` 让 AP 变 4.5。 |
| **P2** | 未知行动文本绕过 AP | `playerAction('不在选项里的文本')` 不匹配任何选项、也没有“自由行动:”前缀，`autoChargeAp` 判 cost=0，AP 不扣。 |
| **P2** | 选项数量静默截断 | `set_scene_options` 传 4 个场景 → ok，只保留 3 个；`submit_turn` 传 5 个自定义选项 → ok，只保留 4 个，均不报错。 |
| **P3** | switchScene ended | ended 后 `switchScene` no-op；UI 已禁止 ended 操作，但引擎没有明确错误/重开语义。 |
| **P3** | AP=0 时 cost=0 选项也被全局拦截 | `playerAction` 的 AP0 守卫先于选项匹配执行，0 费追问也无法进行；若产品语义是“AP0 只能推理/指控”，则属预期，报告为待确认。 |

---

## 三、可选边界矩阵（实测）

| ID | 场景 | 期望 | 实际 | 结论 |
|---|---|---|---|---|
| A1 | `set_options` cost 0/1/2/-1 | 0/1/1/0 | 0/1/1/0 | 通过 |
| A3 | `set_options` cost=0.5 | 只允许 0/1 | 0.5 | **失败** |
| A4 | `set_options` cost=NaN | 兜底 1 | 1 | 通过 |
| A5 | `set_options` null/空文本 | 保留有效项、不崩 | ok，1 个有效项 | 通过 |
| A6/A7 | 空数组 / 全无效 | 拒绝 | 拒绝 | 通过 |
| B1 | `submit_turn` 传 5 个选项 | schema 上限 4；应拒绝或明确提示 | ok，截断为 4 个 action | **部分失败（静默截断）** |
| B2 | `submit_turn` cost 0.5/2/-1 | 0/1/0 | 0.5/1/0 | **失败（0.5）** |
| B3 | `submit_turn` options 非法 + clues | 原子回滚，不写线索 | ok=false，clues 仍 1 | 通过 |
| B4/B5 | 正常 1 选项 / 空正文 | 成功 / 拒绝 | 成功 / 拒绝 | 通过 |
| C1 | `playerAction` cost=0 | AP 3→3 | AP 3（调用 2 次，判据误报） | 通过（AP） |
| C2 | `playerAction` cost=1 | AP 3→2 | AP 2（调用 2 次，判据误报） | 通过（AP） |
| C3 | `playerAction` cost=0.5 | AP 整数、只允许 0/1 | AP 2.5 | **失败** |
| C4 | 未知文本行动 | 拒绝或扣 1 AP | AP 3→3，未扣 | **失败（绕过）** |
| C5 | AP0 + cost0 选项 | 若为“最后机会”语义可全局封锁 | 拦截，lastWarning 正确 | 通过（语义待确认） |
| C7 | AP1 + cost1 → 0 | 触发 accuseAvailable | ap=0, accuseAvailable=true | 通过 |
| D1 | award_ap AP4 +2 | AP5，关键线索 | AP5，关键线索 | 通过 |
| D2 | award_ap AP5 +2 | 不溢出、无 +0 文案 | AP5，无 +0 | 通过 |
| D3 | award_ap amount=1.5 | AP 整数/夹到 1 | AP4.5 | **失败** |
| D4 | award_ap amount=abc | 兜底 +1 | AP4 | 通过 |
| D5/D6/D7 | checkApExhausted AP0 / AP 恢复 / complete | 开/复位/保持 | 全部符合 | 通过 |
| E1 | 负面 2→3 | social-fail，选项清空 | phase=ended, social-fail, options=0 | 通过 |
| E2 | 负面已 3 再调用 | 拒绝且不变 | ok=false，neg=3，playing | 通过 |
| E3 | ended 后 add_negative_impact | 拒绝/不变 | ok=true，neg 1→2，ending 保留 | **失败（缺 phase 守卫）** |
| F1/F2 | set_scene_options playing/ended | 拒绝且保留旧局 | 拒绝，线索/AP/案件名/ending 保留 | 通过 |
| F3 | set_scene_options lobby | scene-select/3 场景/AP5 | 通过 | 通过 |
| F4 | set_scene_options 4 个 | 应拒绝（schema max 3） | ok，截断 3 | **部分失败（静默截断）** |
| G1 | start_game ended | 拒绝、不复活 | 拒绝，ended | 通过 |
| G2 | start_game playing | 幂等，AP/负面/案件名不变 | 通过 | 通过 |
| G3 | start_game scene-select | playing/AP5/负面0/保留 caseName | 通过 | 通过 |
| G4 | start_game 非法难度 | 拒绝、phase 不变 | 通过 | 通过 |
| H1 | switchScene playing | scene-select/3 场景 | phase=playing, scenes=0, clues=1, ap=3 | **失败（P1）** |
| H2 | switchScene ended | 明确重开或明确拒绝 | phase=ended, scenes=0, 无错误 | **部分失败（无明确语义）** |
| H3/H4 | switchScene scene-select/difficulty-select | 接受并生成 3 场景 | 通过 | 通过 |
| I1 | playerAction ended | 不改 turnCount/正文 | turn 5→6，lastText='' | **失败（P1）** |
| I2 | mindPalaceSubmit ended | 不改正文/谋殿 | lastText=''，mode 原样 | **失败** |
| I3 | accuse ended | 不改 turnCount/正文/结局 | turn 5→6，lastText='' | **失败（P1）** |
| I4 | set_scene ended | 拒绝/不改场景 | ok=true，sceneName 改“新地” | **失败** |
| I5 | set_options ended | 拒绝/不改选项 | ok=true，options=4 | **失败** |
| I6 | submit_turn ended | 拒绝/不新增线索 | ok=true，clues=1 | **失败** |
| J1 | store doSwitchScene（playing） | 重置场景、保留/清理正确 | phase=playing, scenes=0, messages=2, history=1, lastText=错误文本 | **失败（P1，见下）** |
| J2 | replayArchive（同案重玩） | 预置 truth/phase=playing/AP5/线索0 | phase=playing, caseName=旧案, ap=5, clues=0, truth=true, evidenceDiscovered=0, 正文正常 | 通过 |

---

## 四、关键复现

### P1-1：切换场景在 playing 失效，并丢旧历史

复现（引擎层）：

```ts
const s = newSession()
s.state = { ...createInitialState(), phase: 'playing', caseName: '旧案', ap: 3,
  clues: [{ id: 'c1', category: '物证', text: '旧线索', isKey: false, isNew: false }] }
__setChatTransportForTest(async () => reply('新的卷宗摊开。', [call('set_scene_options', { options: scenes })]))
await switchScene(s)
// 实际：phase=playing, sceneOptions=0, clues=1, ap=3
// 期望：phase=scene-select, sceneOptions=3, 旧局状态清空
```

原因链：
- `src/engine/tools/set-scene-options.ts:32` 对 `phase === 'playing' || 'ended'` 直接拒绝，提示“要重开请使用切换场景入口”。
- `src/engine/game.ts:1405` 的 `switchScene` 直接调用 `runTurn('scene_generate')`，没有先把 phase 切到 scene-select/difficulty-select，因此被同一守卫拒绝。
- `src/store.ts:635-638` 的 `doSwitchScene` 在调用 `switchScene` **之前**执行 `s.session.messages = []` 并换 `runId`；switchScene no-op 后，旧局消息已丢，随后 `wrap` 把 `(AI 未产生有效回复,请重试)` 写入 history。

store 实测结果：

```json
{
  "phase": "playing",
  "sceneOptions": 0,
  "messages": 2,
  "history": 1,
  "archived": false,
  "calls": 5,
  "lastText": "(AI 未产生有效回复,请重试)"
}
```

影响：玩家点击“切换场景”并确认后，当前案件不换场景，旧正文/回放被清掉，界面只得到错误提示；属于 P1 数据/交互缺陷。

建议：`switchScene` 入口先把 phase 置为 `scene-select`（或允许 `scene_generate` 阶段绕过 playing 守卫），再调用模型生成 `set_scene_options`；`doSwitchScene` 不要提前清消息/runId，等 `set_scene_options` 成功后再清理。该修复涉及功能代码，本轮不改。

### P1-2：ended 后多个入口仍能改状态

实际（确定性注入，无模型请求）：

| 调用 | 结果 |
|---|---|
| `playerAction(s, '自由行动:再查一次')` | 无 AI 调用，但 `turnCount 5→6`，`lastText` 从“旧结局正文”变空 |
| `mindPalaceSubmit(s, '再来一次推理')` | 无 AI 调用，但 `lastText` 变空，`mindPalace` 原样 |
| `accuse(s, '再来一次指控')` | 无 AI 调用，但 `turnCount 5→6`，`lastText` 变空，ending 仍是 win |
| `set_scene(s, ...)` | ok=true，ended 后场景名被改 |
| `set_options(s, ...)` | ok=true，ended 后 options 被写成 4 个 |
| `submit_turn(s, ...)` | ok=true，ended 后新增 1 条线索 |
| `add_negative_impact(s, ...)` | ok=true，ended 后 neg 1→2 |
| `award_ap(s, ...)` | ok=true，ended 后新增关键线索（AP 受 maxAp 限制） |

原因：`runTurnInner` 在 `src/engine/game.ts:425` 只以 `if (phase === 'ended') break` 阻止新的模型请求，但循环结束后仍走到 `finishTurn`（`countTurn` 时 +1，`lastText` 覆盖为空）；底层 `applyTool` 对大部分工具没有 phase 守卫。

影响：UI 目前靠 `ended` disabled 兜底，但任何脚本/存档/快捷调用都能污染已结算状态；与“终局后不可复活/不可再改状态”的状态机语义不一致。

建议：`playerAction/mindPalaceSubmit/accuse/switchScene` 入口统一加 `phase !== 'playing'` 守卫；`applyTool` 层增加“ended 仅允许 add_scene_image/只读”白名单，或让各工具显式声明允许的 phase。该修复涉及功能代码，本轮不改。

### P2-1：cost 小数未被夹到 0/1

`src/engine/tools/set-options.ts:42-46` 使用 `clamp(c, 0, 1)`，`clamp(0.5,0,1)` 仍为 0.5；`submit_turn` 复用 `set_options`。

实测：

```json
{
  "set_options": [0.5, 1, 1, 1],
  "playerAction_cost0.5": { "ap": 2.5 },
  "submit_turn": [0.5, 1, 0, 0]
}
```

影响：AP 可出现小数，`checkApExhausted` 只在 `ap <= 0` 触发；玩家可能多出半回合，UI 的 AP 格子按整数渲染也会失真。

建议：`cost` 先 `Math.round` 或显式 `c === 1 ? 1 : 0`；`award_ap.amount` 同样先取整。

### P2-2：未知行动文本绕过 AP

```ts
await playerAction(s, '不在选项里的文本') // s.state.ap=3, options 中无此文本
// 实际 ap=3，未扣
```

`autoChargeAp` 只识别“自由行动:”前缀和精确选项文本，其他文本 cost=0。UI 正常不会发未知文本，但引擎 API 无校验；恶意/错误调用可免费推进。

建议：`playerAction` 对不匹配选项且不由“自由行动:”开头的文本拒绝，或统一按 1 AP 处理。

### P2-3：选项数量静默截断

- `set_scene_options` 4 个场景 → ok，保留 3 个（`slice(0,3)`）。
- `submit_turn` 5 个自定义选项 → ok，保留 4 个（`set_options` 内 `slice(0,4)`）。

Schema 已声明 maxItems，但运行时没有拒绝；调用方无法知道被丢弃。建议在 executor 层对超限直接返回错误，避免静默丢数据。

### P3：switchScene ended 无明确语义

agent-12 的 `scripts/_scratch-qa.ts` 实测 `switchScene ended => phase=ended, sceneOptions=0, ending=true`；UI 的 `ActionDock/MainPlay` 在 ended 时已 `return`，当前不会触发，但引擎入口没有明确“已结束不能重开”的错误。建议与 Phase 守卫统一。

### P3：AP0 + cost0 选项

`playerAction` 的 AP0 守卫先于选项匹配，0 费追问也返回“行动点已耗尽”。若产品语义确实是“AP0 只能推理/指控”，这是预期；若允许免费追问，需要把 cost=0 从全局 AP0 守卫中豁免。待产品确认。

---

## 五、通过的边界（摘要）

- `set_options` cost 0/1/2/-1 → 0/1/1/0；NaN → 1；null/空文本不会崩。
- `submit_turn` 原子性：options 非法时 clues/evidence/options 均不写入（B3 通过）。
- `submit_turn` 正常提交、空正文拒绝（B4/B5 通过）。
- `playerAction` cost0 不扣 AP、cost1 扣 1 AP；AP1→0 触发 `accuseAvailable`。
- `award_ap` AP4+2→5、AP5 不溢出且仍登记关键线索；NaN 兜底。
- `checkApExhausted` AP0 开、AP 恢复非 complete 复位、complete 保持。
- 负面 2→3 立即 `social-fail`，选项清空；已达上限再调用拒绝。
- `set_scene_options` playing/ended 拒绝且保留旧局；lobby 接受并重置。
- `start_game` ended 拒绝、playing 幂等、scene-select 正确初始化、非法难度拒绝。
- `switchScene` scene-select/difficulty-select：接受并生成 3 个新场景。
- 同案重玩：`replayArchive` 预置 truth、`phase=playing`、`AP=5`、`clues=0`、`evidenceDiscovered=0`，开局正文正常（J2 通过）。

---

## 六、结论与下一步

1. **QA-A 不能出口**：P1 的 `switchScene playing` 和 ended 后状态污染必须先修；两者都有确定性复现，不依赖真实模型。
2. `npm test` 全绿、`npm run typecheck` 全绿；`typecheck:all` 的失败只来自未跟踪 QA scratch 脚本，建议在 CI 中排除/清理 `scripts/_*.ts`，或在 QA 收尾时统一移除。
3. 修复后至少重跑：
   - `npm test`
   - `npm run typecheck`
   - 本报告的 H1/H2/I1-I6/J1/J2 边界矩阵
   - agent-12 的浏览器 UI 切换场景探针（`scripts/_qa-ui.ts` / `_scratch-qa.ts`）
4. 本轮未修改任何功能代码；仅新增本报告。

---

## 七、与 agent-12 的分工边界

- **QA-A（本报告）**：引擎层 `applyTool` / `playerAction` / `switchScene` / `checkApExhausted` / 选项/AP/负面/phase 守卫的确定性测试。
- **agent-12**：浏览器 UI（`scripts/_qa-ui.ts`）与 `scripts/_scratch-qa.ts` 场景探针；本报告引用其 `switchScene playing/ended` 结果作为交叉验证，未修改其文件。
- 本报告中的 `doSwitchScene` store 探针是 QA-A 为确认“消息/回放丢失”补做的引擎侧最小复现；未扩展到浏览器点击、截图、控制台错误等 QA-C 范围。
