# QA-A 状态机 / 行动选项边界报告

- 日期：2026-11-15
- 任务：task-10 QA-A（状态机 / 行动选项边界）
- 仓库：mystery-engine
- 基线：61ec743（工作区含并行 QA 任务未提交改动；本报告不修改功能代码）
- 环境：Windows / Node v22.23.2 / npm 10.9.8
- 模型：**未调用真实 LLM**。本任务为确定性引擎边界测试，AI 响应通过 __setChatTransportForTest 注入；应用配置的 cn:deepseek-v4.1-flash 不参与本轮。
- 同目录并行报告：docs/qa-state-2.md（QA-A 引擎侧独立复核）、docs/qa-failure.md（QA-D 故障注入）；本报告与 qa-state-2 的关键结论一致，补充本轮独立探针与 UI/DOM 边界。

## 结论

**基线结论（15:00 快照）：未通过 QA 出口标准（FAIL）**。npm test 全绿，但 QA-A 专项当时发现 **2 个 P1**、**6 个 P2**、**2 个 P3** 边界缺口；核心问题是「切换场景」在中局完全失效并清空旧回放历史，以及 ended/lobby 后多个引擎入口仍能修改已结算状态。

**并行修复复测（15:07，工作区未提交 diff）**：另一并行 bugfix 已应用修复（game.ts / state.ts / award-ap.ts / set-options.ts / set-scene-options.ts / store.ts）。复测确认 switchScene 中局已恢复、unknown 行动被拒绝、ended 工具被拒绝、cost/amount 取整、超限选项拒绝；**P1 已清零**。仍残留 **5 个 P2**（playerAction lobby 未守卫、重复选项文本、singleton 失败占位、AP0 UI 不一致、档案重玩起始地点）和 **1 个 P3**（ensureOptions 二次失败无选项）。当前 QA-A 出口：**条件通过（P1 已清；P2/P3 待后续修复）**。下文矩阵与「关键复现」保留 15:00 基线证据，修复后复测见紧随其后的专节。

| 等级 | 基线数量 | 修复后复测 | 摘要 |
|---|---:|---:|---|
| P1 | 2 | **0** | 中局切换场景已恢复；ended 公共入口/applyTool 已加守卫（lobby 分支仍为 P2） |
| P2 | 6 | **5** | playerAction lobby 未守卫；重复选项文本 cost 歧义；set_options 失败占用 singleton；AP0 UI 与引擎语义不一致；档案重玩起始地点取结局地点 |
| P3 | 2 | **1** | 选项数量截断已改为拒绝；ensureOptions 二次失败后仍无选项 |

## 执行命令与结果

| 命令 | 结果 | 说明 |
|---|---|---|
| npm test | **通过（exit 0）** | 457 通过 / 0 失败：pipeline 84、edge 60、schema-trace 35、domain 56、graph 5、turn 48、context 53、operator 67、QA-D 49 |
| npm run typecheck | **通过（exit 0）** | tsc --noEmit，生产 src 无类型错误 |
| npm run typecheck:all | **通过（exit 0，复跑）** | 首次运行时被并行 QA 未跟踪脚本 scripts/_qa-ui.ts（及当时存在的 scripts/qa-llm.ts）的类型错误阻断（exit 2）；并行 scratch 清理后复跑通过。非本报告新增，也未修改 |
| npx tsx 临时探针（已清理） | 已执行 | 覆盖 AP0/奖励/负面/场景/重玩/选项 0-1/无选项/重复/未知/phase；关键结果见下表和缺陷复现 |
| npm run build | 未执行 | 现有 QA-D 报告记录已通过；本轮只做状态机/选项边界，不重复构建 |

说明：按本轮收尾要求，临时探针脚本已删除，未新增测试文件；缺陷复现片段见「关键复现」。npm test 中的 edge/turn 等既有测试覆盖了部分相邻边界，但没有覆盖 switchScene 中局和 ended 后入口。

## 并行修复复测（15:07）

工作区 git diff 显示以下功能修复（不属于本 QA 报告作者，未由本报告修改）：

- src/engine/game.ts：
  - switchScene 先置 phase=scene-select，再调用 scene_generate（修复 QA-01）。
  - playerAction 增加 ended 守卫与「未知行动不在选项/自由行动前缀」拒绝（修复 QA-02 ended、QA-04）。
  - mindPalaceSubmit / accuse 增加 ended 守卫（修复 QA-02 ended）。
  - opening 阶段工具白名单收紧为 start_game/set_options/add_clue/add_suspicion/add_scene_image/add_easter_egg。
- src/engine/state.ts：applyTool 在 ended 仅允许 add_scene_image（修复 QA-02 的底层污染）。
- src/engine/tools/award-ap.ts：amount 增加 Math.round（修复 QA-03 的奖励小数）。
- src/engine/tools/set-options.ts：cost 增加 Math.round，并对 options.length > 4 直接拒绝（修复 QA-03/QA-09）。
- src/engine/tools/set-scene-options.ts：非 3 个场景直接拒绝（修复 QA-09）。
- src/store.ts：doSwitchScene 改为 switchScene 成功后才清 messages/runId/history，失败保留旧局（修复 QA-01 的 store 侧丢历史）。

复测结果（确定性注入，无真实模型）：

    switchScene playing -> phase=scene-select, scenes=3, clues=0, ap=5, caseName=''
    store.doSwitchScene playing -> phase=scene-select, scenes=3, clues=0, ap=5, history=0, messages=0
    playerAction('未知选项') -> calls=0, turn=0, ap=5, warning='该行动不在当前选项中…'
    applyTool(ended,'add_clue') -> ok=false
    award_ap amount=1.5 -> AP 3→5（整数，舍入为 2；不再出现 4.5）
    set_options 5 个 -> ok=false('选项最多 4 个')
    set_scene_options 4 个 -> ok=false('场景必须正好 3 个')

仍失败/待修（复测）：

    playerAction(lobby,'自由行动:x') -> calls=2, phase=lobby, turn=1, lastText=正文
    set_options 重复文本 [cost1,cost0] -> 保留两项；playerAction('重复') 按第一条扣 1 AP
    set_options 首次非法 -> singleton 已占位，同回合合法重试仍被拒
    AP0 + cost0 选项/自由输入 -> UI 可点，引擎返回最后机会警告（语义不一致）
    replayArchive -> 起始 sceneName 仍取 entry.sceneName（结局地点）
    AI 连续两次漏 set_options -> options=0（自由输入可继续）

> 说明：本节复测与上文 15:00 基线矩阵可能对同一 ID 给出不同结果；以本节为当前工作区状态，上文保留原始缺陷证据。

## 状态机基线

阶段定义（src/engine/types.ts）：

    lobby -> scene-select -> difficulty-select -> playing -> ended

- startGame：difficulty-select -> playing；start_game 在 playing 幂等、ended 拒绝。
- playerAction：playing 调查回合；AP=0 时只允许推理/最终指控。
- mindPalaceSubmit：playing 内提交推理（0 AP、不计回合）。
- accuse：终局判定 -> ended（win/lose/social-fail）。
- set_scene：只更新当前地点，不改变案件名 caseName。
- switchScene：应重置为 scene-select 并重新生成 3 个场景（当前失败，见 QA-01）。
- finishGame：phase=ended、options 清空、写 ending。
- 档案重玩：newSession + 预置 caseTruth + phase=playing + startGame，不重新生成真相。

## 边界矩阵（15:00 基线实测；修复后复测见上节）

| ID | 场景 | 期望 | 实际 | 结果 |
|---|---|---|---|---|
| A1 | AP=0，checkApExhausted | accuseAvailable=true、ap=0、最后机会文案 | 全部满足 | 通过 |
| A2 | AP=0，非 playing 阶段 | 不开放指控 | lobby/scene-select/difficulty-select/ended 均 false | 通过 |
| A3 | AP 恢复/complete | 非 complete 复位；complete 保持 | 均满足 | 通过 |
| A4 | AP=0，playerAction 调查 | 不请求 AI、不增回合、给警告 | calls=0、turn 不变、警告正确 | 通过 |
| A5 | AP=0，mindPalaceSubmit | 仍可推理，0 AP/不计回合 | mode=complete、ap=0、turn=0 | 通过 |
| A6 | AP=0，accuse | 仍可终局结算 | phase=ended、win | 通过 |
| B1 | award_ap AP3 +1 | AP4、lastReward 含 +1、登记关键线索 | 全部满足 | 通过 |
| B2 | award_ap +99 / +1.5 / NaN / -3 | 钳到 maxAp；1.5 应为整数；NaN 兜底 1；负数不扣 | +99→5；**+1.5→4.5**；NaN→4；-3→4 | B2 部分失败（QA-03） |
| B3 | award_ap AP 满 | 不溢出、无 +0、关键线索仍登记 | 全部满足 | 通过 |
| B4 | AP=0 奖励回填 | AP1、非 complete 解除指控闩锁 | 全部满足 | 通过 |
| B5 | 同回合 1→0（自由行动）→1（奖励） | 最终 AP1，不误触发 AP 耗尽 | 全部满足 | 通过 |
| C1 | 负面影响 2→3 | social-fail、phase=ended、options 清空 | 全部满足 | 通过 |
| C2 | 负面已达上限再调用 | 拒绝、不叠加 | ok=false、neg=3 | 通过 |
| C3 | submit_turn 带负面 2→3 | 原子提交、social-fail、保留同批线索 | 全部满足 | 通过 |
| C4 | submit_turn options 非法 + 负面/线索 | 整批回滚 | 负面/线索/选项均未写 | 通过 |
| C5 | ended 后 add_negative_impact | 应拒绝/不变 | ok=true、neg 0→1 | C5 失败（QA-02） |
| D1 | set_scene_options lobby | scene-select、3 场景、状态重置 | 全部满足 | 通过 |
| D2 | set_scene_options scene-select | 可重新生成 3 场景 | 通过 | 通过 |
| D3 | set_scene_options playing/ended | 拒绝且旧局不变 | 拒绝、线索/AP/phase/ending 保留 | 通过 |
| D4 | set_scene 移动地点 | 只改 sceneName/sceneDesc，caseName 不变 | 全部满足 | 通过 |
| D5 | switchScene playing | scene-select、3 场景、清空旧局 | phase=playing、scenes=0、clues=1、ap=3、旧选项仍在 | **失败（QA-01，P1）** |
| D6 | switchScene scene-select | 接受并生成 3 场景 | 通过 | 通过 |
| D7 | store.doSwitchScene playing | 重置场景/状态，不丢旧历史 | phase=playing、scenes=0、messages=2、history=1、错误正文 | **失败（QA-01，P1）** |
| E1 | replayArchive 带 truth | phase=playing、复用 caseName/难度/truth、AP5、clues0、evidence[]、lastJudgment=null | 全部满足 | 通过 |
| E2 | replayArchive 无 truth | no-op、不请求 AI | 同 state 引用、busy=false | 通过 |
| E3 | replayArchive 生成阶段 | 只走 opening，不重新生成真相 | stages 全部为 opening | 通过 |
| E4 | 重玩起始地点 | 应为原局开局地点 | 取 entry.sceneName（结局地点） | 观察项（QA-08） |
| F1 | set_options 空数组/[null]/空文本 | 拒绝且不崩溃 | 全部拒绝 | 通过 |
| F2 | set_options 1 个有效选项 | ok，4 个总选项（1 行动+3 固定） | 通过 | 通过 |
| F3 | set_options cost 0/1/2/-1/NaN | 0/1/1/0/1 | 0/1/1/0/1 | 通过 |
| F4 | set_options cost 0.5 | 只允许 0/1（应取整） | 0.5 | **失败（QA-03，P2）** |
| F5 | submit_turn options 0/1 | 0 拒绝；1 成功（4 总选项） | 全部满足 | 通过 |
| F6 | set_options 5 个 / set_scene_options 4 个 | schema 上限外应拒绝或明确提示 | ok，静默截断为 4 / 3 | 部分失败（QA-09，P3） |
| G1 | AI 漏调 set_options | 引擎回弹补调，选项非空 | options=4、ap=4、turn=1 | 通过 |
| G2 | AI 连续两次漏调 | 不崩溃；无选项时仍有自由输入 | options=0、ap=4、turn=1 | 通过（边界见 QA-10） |
| H1 | 同回合两次 set_options | 只采纳第一组 | 第一组生效 | 通过 |
| H2 | 第一次 set_options 非法、第二次合法 | 第二次应能恢复 | options=0，第二次被判「本回合已调用过」 | **失败（QA-06，P2）** |
| H3 | 重复选项文本（cost 1 与 0） | 去重或按 id 以所属 cost 扣费 | 保留两条；按 text 命中第一条，AP5→4 | **失败（QA-05，P2）** |
| H4 | submit_turn 同 turnId 重复 | 幂等、不重复线索 | 全部满足 | 通过 |
| I1 | 未知/过期行动文本 | 拒绝或扣 1 AP | ap=5 不变、turn=1 | **失败（QA-04，P2）** |
| I2 | 自由行动前缀 | 扣 1 AP | ap5→4 | 通过 |
| I3 | 未知工具 | 返回错误不崩溃 | ok=false | 通过 |
| J1 | start_game ended | 拒绝、不复活 | 全部满足 | 通过 |
| J2 | start_game playing / 非法难度 | 幂等/拒绝 | 全部满足 | 通过 |
| J3 | playerAction lobby | 应拒绝（不请求 AI、不改状态） | calls=2、phase=lobby、turn=1、lastText 有正文 | **失败（QA-02，P1）** |
| J4 | playerAction ended | 完全 no-op | calls=0，但 turnCount 0→1、lastText 清空 | **失败（QA-02，P1）** |
| J5 | accuse ended | 拒绝、不覆盖结局 | ok=true、title 改为「指认失败」、summary 被覆盖 | **失败（QA-02，P1）** |
| J6 | mindPalaceSubmit ended | 拒绝、不请求 AI、不清正文 | calls=1、lastText 清空 | **失败（QA-02，P1）** |
| J7 | 同批 accuse 后 add_clue/start_game/set_options | 同批剩余工具全部拦截 | 全部拦截，clues 不变、options=0、phase=ended | 通过 |
| J8 | 批次终局后 add_scene_image | 允许（后日谈配图） | 设计允许；本轮未单独断言 | 待 UI 验证 |
| J9 | 阶段工具白名单 turn | 4 个工具 | accuse,add_easter_egg,add_scene_image,submit_turn | 通过 |
| J10 | 阶段工具白名单 reasoning | 1 个工具 | feedback_mind_palace | 通过 |
| J11 | 阶段工具白名单 accuse | 2 个工具 | accuse,add_scene_image | 通过 |
| J12 | 阶段工具白名单 scene_generate | 1 个工具 | set_scene_options | 通过 |
| J13 | opening 不暴露 truthOnly | 不含 save_case_outline | 不含，含 start_game/set_options | 通过 |
| J14 | applyTool 直接在 ended 调工具 | 建议拒绝（防御深度） | add_clue/award_ap/set_options/set_scene/add_negative_impact 均 ok | 观察项（QA-02 补充，P3） |

## 关键复现

### QA-01（P1）中局「切换场景」no-op，并清空旧历史

引擎层：

    const s = newSession()
    s.state = { ...createInitialState(), phase: 'playing', ap: 3,
      caseName: '测试案', sceneName: '测试地',
      clues: [{ id: 'c1', category: '物证', text: '旧线索', isKey: false, isNew: false }] }
    __setChatTransportForTest(async () => reply('新的卷宗摊开。',
      [call('set_scene_options', { options: scenes })]))
    const st = await switchScene(s)
    // 实际：phase=playing, sceneOptions=0, clues=1, ap=3, caseName 不变
    // 期望：phase=scene-select, sceneOptions=3, clues=0, ap=5，旧案名清空

store 层 doSwitchScene 实测：

    phase=playing
    sceneOptions=0
    messages=2
    history=1
    archived=false
    options=['旧选项', '🔄 切换场景(重置游戏)']
    lastText='(AI 未产生有效回复,请重试)'

原因链：

- src/engine/tools/set-scene-options.ts:31-34 对 phase 为 playing/ended 直接拒绝，并提示「要重开请使用切换场景入口」。
- src/engine/game.ts:1405-1415 的 switchScene 直接调用 runTurn(... 'scene_generate')，没有先把 phase 切到 scene-select/difficulty-select，因此被同一守卫拒绝；多轮重试后正文质量兜底写成错误提示。
- src/store.ts:629-643 的 doSwitchScene 在调用 switchScene 之前就清空 session.messages、换 runId，随后 wrap 把失败文本写入 history，导致旧回放丢失。

影响：玩家确认「切换场景」后，案件不重置、旧正文/回放被清掉，旧选项仍在但场景不换；属于用户可见的数据/交互缺陷。

建议（功能修复，本轮不改）：switchScene 入口先把 phase 置为 scene-select（或让 scene_generate 阶段在 playing 下放行 set_scene_options），并把 messages/runId/history 清理移到 set_scene_options 成功之后。

### QA-02（P1）ended/lobby 公共入口缺 phase 守卫

确定性注入，无真实模型：

| 调用 | 实际 |
|---|---|
| playerAction(lobby, '自由行动:x') | calls=2、phase=仍 lobby、turnCount=0→1、lastText=正文 |
| playerAction(ended, '自由行动:x') | calls=0，但 turnCount=0→1、lastText 清空 |
| mindPalaceSubmit(ended, '再来一次') | calls=1、lastText 清空；ending 保留 |
| accuse(ended, '错') | ok=true、ending.title 变「指认失败」、summary 被覆盖 |
| applyTool(ended, add_clue/set_options/award_ap/set_scene/add_negative_impact) | 全部 ok=true，状态被改 |

原因：

- src/engine/game.ts:894-900 的 playerAction 只有 ap<=0 守卫，没有 phase 守卫。
- src/engine/game.ts:910-933 的 mindPalaceSubmit 在 runTurn 结束后无条件走 retryWithTools，即使 phase=ended 仍会请求 AI。
- src/engine/tools/accuse.ts 没有 phase 守卫，finishGame 会覆盖 ending。
- runTurnInner 在 src/engine/game.ts:425 只以 if (phase === 'ended') break 阻止新的模型请求，但循环结束仍走 finishTurn；底层 applyTool 对多数工具没有 phase 白名单。

影响：UI 目前用 disabled 兜底，正常点击不可达；但脚本、存档恢复、快捷调用或未来入口可污染已结算状态，和「终局后不可再改」的状态机语义不一致。建议公共入口统一加 phase !== 'playing' 守卫；applyTool 层增加 ended 只允许 add_scene_image 的只读白名单。

### QA-03（P2）cost / amount 小数导致 AP 小数

    set_options cost 0.5 -> 保留 0.5
    playerAction 选中 cost 0.5 -> AP 3 → 2.5
    award_ap amount 1.5 -> AP 3 → 4.5

原因：src/engine/tools/set-options.ts:42-46 使用 clamp(c, 0, 1)，clamp(0.5,0,1)=0.5；award-ap.ts:25 使用 clamp(raw,1,maxAp-ap)，同样不取整。影响 AP 显示、checkApExhausted（只判 <=0）与 UI 格子。建议 cost 只允许 0/1：c >= 1 ? 1 : 0（或 Math.round/floor 明确舍入）；amount 同样取整。

### QA-04（P2）未知/过期行动文本免费推进

    playerAction(s, '已经过期的未知选项') // options 中没有该文本
    // 实际：turn=1、ap=5（未扣 1）

原因：src/engine/game.ts:601-608 的 autoChargeAp 只识别「自由行动:」前缀和 options.find(o.text === action)?.cost ?? 0；未知文本命中 0。影响：任何旧选项/错误调用可免费推进回合，绕过 AP 经济。建议：不匹配且非自由行动前缀时拒绝，或统一按 1 AP。

### QA-05（P2）重复选项文本导致 cost 歧义

    set_options options=[{text:'重复行动',cost:1},{text:'重复行动',cost:0}]
    // 保留两条 action 选项；playerAction('重复行动') 按 text 命中第一条，扣 1 AP

UI 以 option.text 作为选中值（ActionDock.tsx:72、MainPlay.tsx:80 附近），没有用 option.id；同名选项无法区分，第二条 cost=0 永远不会生效。固定选项文本也可能与 AI 行动文本重名（makeOptions 无条件追加）。建议 set_options 对 text 去重（保留第一条或合并），UI 改用 option.id 选择，autoChargeAp 按 id 扣费。

### QA-06（P2）set_options 失败占用 singleton，合法重试被误拒

    // 同一 AI 响应：[set_options([]), set_options([{text:'本应生效'}])]
    // 实际：第一组校验失败；第二次返回「本回合已调用过」，整个回合 options=0

原因：src/engine/game.ts:474-482 在调用 executor 之前就 singletonUsed.add(call.name)，失败调用也占名额；ensureOptions 回弹仍受同一 singleton 限制。影响：AI 偶发先给空选项时，本轮无法补救，玩家只能自由输入。建议只有在 executor 成功后才标记 singleton，或失败时释放名额。

### QA-07（P2）AP=0 时 UI 与引擎语义不一致

引擎：playerAction 在 ap<=0 时拦截所有调查行动（src/engine/game.ts:894-899），包括 cost=0 的选项和自由输入。

UI：ActionDock.tsx:168 与 MainPlay.tsx:195 附近只按 busy/ended/cost > ap 禁用，未按 ap<=0 禁用 cost=0 行动；自由输入也未在 ap=0 时禁用。玩家看到可点的 0 费选项/输入框，点击只得到「行动点已耗尽」警告，不会推进回合。

如果产品语义确实是「AP0 只能推理/指控」，UI 应把 AP0 下所有 action/free 入口置灰并引导到推理页；如果允许 0 费追问，引擎应豁免 cost=0。当前是语义不一致，不是纯引擎 bug。

### QA-08（P2）档案重玩起始地点取结局地点

ArchiveEntry.sceneName 的注释是「结局发生时的地点」（src/archive.ts:25-28），而 replayArchive（src/store.ts:651-657）把它直接写入新局的 sceneName/sceneDesc。玩家原局中若用 set_scene 移动过，重玩会从终点地点开局；档案没有保存开局地点字段，无法恢复。影响重玩叙事一致性。建议档案新增 startSceneName/startSceneDesc（或明确重玩从结局地点开始的产品文案）。

### QA-09（P3）选项数量静默截断

    set_scene_options 传 4 个 -> ok，保留 3 个（slice(0,3)）
    set_options / submit_turn 传 5 个 -> ok，保留 4 个（slice(0,4)）

schema 已声明 maxItems，但 executor 不拒绝超限。调用方无法知道被丢弃。建议超限直接返回错误，避免静默丢数据。

### QA-10（P3）ensureOptions 二次失败后无选项

AI 第一次漏调 set_options，ensureOptions 回弹一次；若回弹仍无工具，回合仍以 options=0、turn+1、AP 扣 1 结束。UI 显示「等待 AI 给出本轮行动选项…」，但自由输入仍可用，不崩溃。属于可降级但无法强制 AI 的边界；建议给玩家明确的「重试/自由行动」提示，或合成仅含固定选项的兜底。

## 通过的边界（摘要）

- AP0：指控闩锁、最后机会文案、非 playing 不触发、AP 恢复复位、complete 保持；playerAction 不请求 AI/不增回合/警告；0 AP 推理与指控可用。
- 奖励：AP 正常递增、maxAp 钳制、NaN 兜底、满 AP 不溢出且无 +0、关键发现线索登记、AP0 回填解除闩锁（complete 保持）、同回合 1→0→1 不误触发。
- 负面：2→3 立即 social-fail、options 清空、stats 保留；已达上限拒绝；submit_turn 原子提交与失败回滚。
- 场景：set_scene_options lobby/scene-select 正常；playing/ended 守卫拒绝且旧局不变；set_scene 只改地点不改案件名；switchScene scene-select 可换一批场景。
- 档案重玩：phase=playing、caseName/难度/truth 复用、AP5、clues0、evidence[]、lastJudgment null、options4、只走 opening、不重新生成真相；无 truth no-op。
- 选项：空数组/[null]/空文本拒绝；1 个有效选项成功并自动补 3 个固定项；cost 0/1/2/-1/NaN 钳制；submit_turn 0/1 选项行为正确。
- 无选项：AI 漏调时 ensureOptions 能补调成功（options=4、AP/回合不变）。
- 重复：同回合两次 set_options 第一组生效；submit_turn 同 turnId 幂等。
- phase：start_game ended 拒绝、playing 幂等、非法难度拒绝；同批 accuse 后 add_clue/start_game/set_options 全部拦截；阶段工具白名单符合预期（turn 4 个、reasoning 1 个、accuse 2 个、scene_generate 1 个、opening 不含 save_case_outline）。

## 未覆盖 / 限制

- 未执行真实 LLM smoke / playtest / 浏览器点击 E2E；UI 结论来自 ActionDock/MainPlay/ReasoningPanel 静态检查与引擎注入，不代表实际 DOM 事件/焦点行为。
- 未测移动端布局与通知渲染；未测生图（add_scene_image）终局例外路径。
- 档案重玩测试使用 localStorage/fetch 桩与注入传输，未读写真实 saves/cases 文件；文件系统层面的档案故障见 QA-D 报告。
- AP cost 0.5 / amount 1.5 为直接引擎探针；未在 UI 中输入小数（UI 的 schema enum 只给 0/1，但模型可绕过）。
- typecheck:all 复跑已通过；首次失败来自并行 QA 未跟踪脚本（scripts/_qa-ui.ts 及当时的 qa-llm.ts），不是 src，清理后已复跑。
- 本报告不修改功能代码；临时探针脚本已清理，未新增测试文件。

## 建议的下一步

1. 修复 QA-01（P1）：switchScene 中局重置与 store 清理顺序；修复后必须验证旧回放不丢、新场景 3 个、AP/线索/案件名重置。
2. 修复 QA-02（P1）：playerAction/mindPalaceSubmit/accuse 统一 phase 守卫；applyTool 层增加 ended 工具白名单。
3. 修复 QA-03/04/05/06（P2）：cost/amount 取整、未知文本拒绝或计费、选项 text 去重或按 id 选择、singleton 成功后再标记。
4. 产品确认 QA-07（AP0 cost0 语义）；修复 QA-08（档案起始地点）与 QA-09/10（截断/兜底提示）。
5. 修复后重跑：npm test、npm run typecheck、npm run typecheck:all（清理并行 scratch 后）、本报告 A-J 边界矩阵与 qa-state-2 的 H1/H2/I1-I6/J1/J2。
6. 将本报告中的 QA-01/02/03/04/05/06 固化为永久回归测试（下一轮 bugfix 任务，不在本轮新增测试）。

## 文件

本轮交付：新增 docs/qa-state.md（本报告）。未修改任何功能代码；未新增永久测试文件；临时探针脚本已删除。工作区中 package.json、docs/qa-failure.md、docs/qa-state-2.md、scripts/qa-failure-test.ts 等属于并行 QA 任务，本报告未改动。
