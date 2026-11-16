# 复审报告:store / flow / UI 集成(55a560d,基线 3a9e9fb)

> **修复状态（2026-11-16）**：P1-1～P1-4 已在后续提交修复（导出读 FLOW_FILE、切场景先换 runId/补 RunRecord/保留 turnId、flow 事件身份修正、归档失败红色态）；P2 中已修 flow-only 统计、stage 标签、失败状态等。本报告保留原始审查证据。


> 审查者:独立代码审查子代理(只读,未修改任何源码)
> 审查对象:`mystery-engine` HEAD = `55a560d` `fix(journal): 修复分支串味/重复对话/损坏加载/提示词回灌/旧数据迁移/切场景 RunRecord;654 tests`
> 基线:`3a9e9fb` `feat(flow): 全流程 flow.jsonl 事件 + Run 视图展示;移除 verdictCriteria/V2 未实现字段`
> 实际比较范围:`git diff 3a9e9fb..55a560d`(含 `3438762` RunJournal 真源 + `55a560d` 修复)
> 重点文件:`src/store.ts`、`vite.config.ts`、`src/governance/trace.ts`、`src/ui/SettingsModal.tsx`、`src/ui/layout.tsx`(连带 `src/domain/checkpoints.ts`、`src/log.ts`、`src/archive.ts`、`src/ui/CaseTimelineModal.tsx`、`src/ui/ArchiveModal.tsx`)
> 日期:2026-11-16 · 环境:Windows / Node v22.23.2 / npm 10.9.8 / TypeScript 6.0.3 / Vite 8

---

## 一、结论

**整体可用,不阻断发布**:`npm test`(654 通过 / 0 失败 / 16 个脚本)、`npm run typecheck`、`npm run typecheck:all`、`npm run build`、`python scripts/qa_visual_v2.py`(50 张截图 / 0 页面错误)全部通过;55a560d 的两处核心修复(archive history 回到 `cur.history`、切场景 `ensureRun`)**方向正确且已生效**。

但 flow / Run 复盘链路仍有**取证精度**层面的硬伤:切场景会把「回合记录」与「产生它的 LLM 调用」拆到两个 Run;导出路径完全不含 flow 事件;flow 事件本身的 turnId/runId 在若干入口是错配的。这些问题不影响游戏可玩性,但会让「复盘/审计」在边界场景下给出错误结论。

**问题统计:P0 = 0,P1 = 4,P2 = 10,合计 14 项。**

| 级别 | 数量 | 主题 |
|---|---|---|
| P0 | 0 | — |
| P1 | 4 | 导出丢 flow;切场景 Run/turnId/checkpoint 断裂;flow 事件身份错配;归档失败显示「已归档」 |
| P2 | 10 | flow 漏记/无 end/失败不可区分;flow-only Run 空值;流程链路筛选口径;500 行窗口;detail 契约;clear 时序;文档缺口;渲染健壮性;死代码;档案 history 缺省 |

---

## 二、验证结果(全部实跑,非引用)

| 命令 | 结果 | 说明 |
|---|---|---|
| `npm test` | **654 通过 / 0 失败** | 16 个脚本;逐脚本汇总 `结果: N 通过 / M 失败` 累加得 654/0,与 README:14 声明的 654 一致 |
| `npm run typecheck` | 通过(exit 0) | `tsc --noEmit` |
| `npm run typecheck:all` | 通过(exit 0) | `tsc --noEmit -p tsconfig.scripts.json` |
| `npm run build` | 通过(486ms) | 仅剩 Vite 既有告警 `chunks larger than 500 kB`(index 631.05 kB / gzip 186.29 kB),非本次改动引入 |
| `python scripts/qa_visual_v2.py` | **50 张截图 / 0 errors** | 自起 dev server 后自动关闭;产物 `screenshots/qa-visual-v2/`、`screenshots/qa-visual-v2-audit.json`(均被 .gitignore 忽略);各页 `low=0`,HUD 单行无溢出。注意:该脚本对 `/api/*` 全量 mock,运行记录页只覆盖到空态 |

审查结束 `git status --porcelain` 为空(除本报告与临时日志;`.review-*.log` 命中 `*.log` 忽略规则),**未改动任何源码**。

---

## 三、P0

无。

---

## 四、P1

### P1-1 导出 Run / 导出全部**完全不含 flow 事件**,且与文档承诺冲突,同一按钮两条路径 schema 不一致

- 位置:`vite.config.ts:397-431`(尤其 `:407-409`)、`src/governance/trace.ts:176`、`src/ui/SettingsModal.tsx:973-982`
- 现象:`GET /api/runs/export` 只读 `TRACE_FILE` + `TURNS_FILE`:`const calls = readLines(TRACE_FILE); const turns = readLines(TURNS_FILE); const allRuns = buildRuns(calls, turns)` —— `buildRuns` 的第三个参数 `flow` 默认 `[]`,而 `FLOW_FILE`(`vite.config.ts:30`)只被 `GET /api/flow`(`:456`)、clear(`:555`)、append(`:571`)使用,**导出路径从未读它**。
- 证据(纯函数探针,已删除临时脚本):

  ```ts
  // buildRuns([callOld], [turnRec]) 不带 flow
  (4) export-path events count = 0
  ```

  而 UI 的降级路径 `createRunExport(run)`(`SettingsModal.tsx:980`)经由 `...run` 会**带上** events。也就是说:后端可用时导出的 JSON `run.events` 恒为 `[]`;后端 404/异常时反而有 events。
- 文档冲突:`docs/全链路运行文档.md:495` 写「**flow 事件只保留最近 500 条**:旧事件不参与界面视图;**需要长期审计仍要导出/归档**」——但导出恰恰丢掉 flow 事件,该承诺目前无法兑现。
- 影响:交给 AI/审计者复核的 `mystery-run-*.json` 里没有 scene_select / difficulty_select / truth_generate / opening / archive / branch 这些关键状态迁移;同一 Run 在 UI 与导出物中内容不一致。
- 建议:`/runs/export` 增加 `readLines(FLOW_FILE)` 并 `buildRuns(calls, turns, events)`;顺手在 `RunExport` 里显式声明 `events` 已包含(或加 `flowEventCount` 便于校验);补一条断言「导出物 events 数量 == 全量 flow 行数(按 runId)」。

### P1-2 切场景后:回合记录与产生它的 LLM 调用**分属两个 Run**,新 Run 无 checkpoint / 无 manifest / turnSeq 未重置,`switchBranch` 切回该分支会静默失效

- 位置:`src/store.ts:1030-1050`(`doSwitchScene`)、`src/engine/game.ts:1556-1569`(`switchScene` → `runTurn('scene_generate')`)、`src/engine/game.ts:120-125/457`(`beginTurn`)、`src/engine/tools/set-scene-options.ts:50`、`src/store.ts:380-409`(`turnAppend`)、`src/domain/checkpoints.ts:330-339`(`ensureRun`)、`src/store.ts:987-989`(`switchBranch`)
- 现象与证据链(按执行顺序):
  1. `doSwitchScene` 在 `session.runId` 仍是**旧值**时调用 `switchScene`,内部 `runTurnInner` → `beginTurn(session,'scene_generate')` 写入 `state.turnId = "<旧 runId>:scene_generate:<turnSeq>"`,随后 `chatCompletion` 用 `runId=旧 / turnId=旧` 写 `logs/trace.jsonl`(`src/engine/llm.ts:465-469`)。
  2. `set_scene_options` 执行器返回 `{...createInitialState(), phase:'scene-select'}`;而 `createInitialState()`(`src/engine/tools/shared.ts:97-125`)**没有 turnId 字段** → 切换完成后 `state.turnId` 变为 `undefined`。
  3. 回到 `doSwitchScene`:`s.session.runId = "r<时间戳36进制><4位随机>"`(新 runId)、`ensureRun(...)`,然后返回;wrap 收尾用**新** `session.runId` + **已丢失的** `turnId`、`turn=0` 写 `turns.jsonl`。
  4. 结果:同一个「切换场景」动作 → LLM 调用落在**旧 Run**,回合记录落在**新 Run** 且没有 turnId,两者无法 join。探针复现:

  ```ts
  const turnRec = { runId:'rNew', turn:0, phase:'playing' }              // 新 run 的回合记录(无 turnId)
  const callOld = { runId:'rOld', turn:3, turnId:'rOld:scene_generate:4', ... } // 产生它的调用
  (2) rNew.turns= 1 rNew.calls= 0 actionTurns= 0 status= abandoned
  ```

  5. `ensureRun` 只 `push({ runId, manifest: null, checkpoints: [] })`:**不 attachRunManifest、不 append 任何 checkpoint**。所以切场景后新 Run 在「案件版本」里是 0 快照(`CaseTimelineModal.tsx:57` 计数不变),而 `switchBranch` 取 `branch.runs[branch.runs.length-1]` → `run.checkpoints[last]` 为 `undefined` → `if (!cp) return`(`store.ts:988-989`)**静默无反应**(UI 按钮点了没变化,见 `CaseTimelineModal.tsx:55`)。
  6. `turnSeq` 未重置(它不是 `newSession()`),所以新 Run 的第一个 turnId 序号接着旧局递增。因 runId 已换,turnId 仍唯一,但 `turnSeq`/`turnCount` 语义已分叉。
- 影响:切场景这一高频操作会(a)在 Run 视图里表现为「本回合 0 调用」+ 状态 `abandoned`(默认被「只看有效对局」隐藏);(b)让案件版本树里最新 Run 空白;(c)让「切换到此分支」失效且无提示。
- 建议(按性价比排序):
  1. 在 `switchScene` 之前先换 runId(或让 `switchScene` 接受 runId),保证 `beginTurn` 生成的 turnId 属于新 Run;更稳妥的是让 `set_scene_options` 用 `{...createInitialState(), turnId: state.turnId, phase:'scene-select'}` 保留 turnId(或由引擎在工具重置后回填)。
  2. `ensureRun` 之后立刻 `attachRunManifest(makeRunManifest(runId, state.caseTruth))` 并 append 一个 `kind:'opening'`(或新增 `kind:'scene'`)的 checkpoint,让新 Run 有锚点;`switchBranch` 的空 run 情况给出可见提示而不是静默 return。
  3. `doSwitchScene` 里补 `s.session.turnSeq = 0`(与新 Run 对齐),并补一条 `flow('scene_switch','ok',{fromRun,toRun})`(见 P2-1)。

### P1-3 flow 事件身份错配:`start` 事件带的是**上一回合**的 turnId;`branch` 事件挂在**旧 runId** 上

- 位置:`src/store.ts:51-66`(`flow()` 读 `current.state.turnId` / `current.runId`)、`src/store.ts:912`、`:924`、`:939`、`:1011`(start 事件)、`:952-955`(`branch/created`)、`:983-1004`(`branch/switched`)、`src/engine/game.ts:457`(`beginTurn` 发生在引擎内部)
- 现象 A(turnId 落后一回合):`act()` 先 `flow('turn','start',{action})`,再 `wrap(... playerAction ...)`;`beginTurn` 只在 `runTurnInner`(`game.ts:457`)里执行。因此 `turn/start`、`reasoning/start`、`accuse/start` 写下的 `turnId`/`turn` 都是**上一回合**的值,而对应的 `…/end`(在 `task.finally` 里触发)是新回合的值 → **同一对事件 turnId 不一致**。
- 现象 B(runId 错配):`branchFromCheckpoint` 在 `checkpointStore.forkBranch`(`:953`)与 `runId = branch.runs[0].runId`(`:954`)之前就写了 `flow('branch','created')`;`switchBranch` 同样在 `:1003` 换 `runId` 之前写 `flow('branch','switched')`。`buildRuns` 按 `runId` 分桶(`trace.ts:190-195`),于是「新分支已创建」的事件落在**它要离开的旧 Run** 上,新 Run 反而没有任何 branch 事件。
- 复现:开一局 → 打 2 回合 → 从第 1 回合快照建分支;在治理中心运行记录里展开旧 Run 的 flow 事件,可见 `分支创建`;切到新 Run 则一条 flow 事件都没有。
- 影响:按 turnId/runId 做归因(未来做「单回合 flow 时间线」或多源 join)会拿到错位数据;当前 UI 只平铺展示,所以问题被掩盖。
- 建议:把 `flow()` 的身份来源显式化——给 `flow()` 增加可选 `{runId, turnId, turn}` 覆盖参数;start 事件在 `playerAction` 之后(或由引擎在 `beginTurn` 后回调)再写,或写 `status:'start'` 时用「即将进入的回合」语义并在文档里注明;branch 事件改为在 `forkBranch`/`runId` 赋值之后写(必要时两条:`branch/forked` 用旧 runId、`branch/entered` 用新 runId)。

### P1-4 归档**失败**的 Run,在「流程链路」里显示为已归档(绿色 ✓)

- 位置:`src/ui/SettingsModal.tsx:763-764`;数据来源 `src/store.ts:448` `flow('archive', saved ? 'ok' : 'failed', …)`
- 现象:`const archived = stage === 'archive' ? run.turns.some(t => !!t.ending) || run.calls.some(c => c.stage === 'accuse') || stats.events > 0 : false` —— `stats.events > 0` 把 `archive/failed` 也算作「已归档」;只要玩家走到过指控(`accuse` 调用),即使 `saveArchiveEntry` 返回 null(写盘失败,`store.ts:446-455` 会把 `archived` 设为 false 并弹错),链路里仍是绿色 ✓。
- 影响:复盘时会把「本局档案没有落盘」误判成「已归档」,正好掩盖 `store.ts:453-454` 特意提示的丢失风险。
- 建议:`archived` 判定改为「存在 `archive/ok` 事件」优先,退化时才用 `ending`/`accuse` 推断;并在 chip 上区分三态(未归档 / 已归档 / 归档失败),失败用红色。

---

## 五、P2

### P2-1 flow 事件漏记:切场景 / 同案重玩 / HumanGate 恢复 / `doAccuse` 无事件;`judge_claim` 无 end;失败回合仍写 `end`

- 位置:`src/store.ts:1030-1050`(`doSwitchScene` 无任何 flow)、`:1052-1085`(`replayArchive` 无)、`:832-867`(`resumeTruth` 成功后只经 `completeTruthSetup` 记 `opening`,没有 `truth_generated`)、`:1021-1027`(`doAccuse` 无事件)、`:939`(`judge_claim/start` 无对应 end)、`:917/:929/:1016`(`end` 事件在 `task.finally` 里无条件写,`wrap` 已把异常吞进 `store.error`,`store.ts:476-478`)
- 证据:`grep flow(` 全部 12 个调用点中,只有 turn / reasoning / accuse 成对;`judge_claim` 只有 start。
- 影响:`docs/全链路运行文档.md:491` 列出的阶段里,`branch` 有、切场景与重玩没有;失败回合在 flow 里看起来「正常结束」,复盘时无法区分「这回合失败过」。文档 `:500` 也说「归档事件有 archive 状态」——失败态其实存在,唯独回合级缺失。
- 建议:`doSwitchScene`/`replayArchive`/`resumeTruth` 各补一对事件;给 `wrap` 增加失败回调(或在 `act` 的 `finally` 里读 `error`/`busy` 结果)写 `turn/failed`;补 `judge_claim/end:{matched,confidence}`。

### P2-2 只有 flow 事件的 Run:`startTs/endTs` 为空、`stages` 为空、状态 `abandoned` → 「选完场景就退出」的局在 Run 视图不可见且时间显示 `—`

- 位置:`src/governance/trace.ts:201-202`(`const all = [...bucket.calls, ...bucket.turns]` 才参与 `tsList`)、`:221-223`(`models/stages` 只来自 calls)、`:205-210`(`status` 只看 turns 数量)、`src/ui/SettingsModal.tsx:913/936`(`hideShortRuns` 默认 true,过滤 `abandoned`)、`:736/1046/1053`
- 证据(探针):`(1) flow-only runs = [{…,"startTs":"","endTs":"","caseName":"","stages":[],"status":"abandoned"}]` —— 即使带着 2 条事件,`startTs/endTs` 仍是空串,`stages` 为空。
- 影响:选场景/选难度后刷新或退出的局,Run 卡片显示「未命名案件 · 0 调用 · — · 无阶段」;若取消勾选「只看有效对局」会以未命名案件出现;勾选时完全不可见(而它的 flow 事件实际写进了 `logs/flow.jsonl`)。
- 建议:`buildRuns` 里让 events 的 `ts` 参与 `startTs/endTs`,`stages` 合并 events 的 stage;给「只有 flow 事件」的 Run 一个 `status:'pending'|'aborted'` 而不是 `abandoned`,或允许事件推导 `caseName`(scene_select 的 extra 已带 `caseName`,只是落在顶层,见 P2-5)。

### P2-3 「流程链路」筛选口径与文档不符:只筛「全部 LLM 调用」列表,不筛回合时间线;无调用的阶段按钮不可点;两个 stage 缺中文标签

- 位置:`src/ui/SettingsModal.tsx:709`(`visibleCalls = stageFilter ? …`)、`:810-875`(回合时间线未使用 `stageFilter`)、`:765`(`filterable = stats.calls > 0`)、`:769-770`(`disabled={!present || !filterable}`)、`:42-58`(`STAGE_LABELS` 无 `difficulty_select`/`branch`)
- 现象:点「真相生成」只改变下方「全部 LLM 调用(3 / 12)」;回合时间线里该阶段的调用仍然全显示。`scene_select`/`archive` 这类只有 flow 事件的阶段按钮是绿的但 `disabled`,点了没反应(`onClick` 里 `filterable ? … : null` 直接清空筛选)。flow 事件列表里 `difficulty_select`、`branch` 显示为英文原文。
- 文档冲突:`docs/全链路运行文档.md:487` 与 `docs/治理中心.md:29` 均写「可点击筛选阶段」,未说明筛选范围仅限调用列表。
- 建议:或让 `stageFilter` 同时过滤时间线内每回合的调用(以及可选的 flow 事件),或在 chip 的 `title`/文档中写明「筛选只作用于调用列表」;给 `difficulty_select`/`branch` 补中文标签。

### P2-4 三个日志文件各自截断最近 500 行后再拼装 Run → 跨窗口的 Run 会出现「有回合无调用/耗时 0」

- 位置:`vite.config.ts:434-451`(`/turns` 500)、`:454-467`(`/flow` 500)、`:470-493`(`/trace` 500)、`src/ui/SettingsModal.tsx:919-933`(`Promise.all` 后 `buildRuns`)
- 影响:长局/多局后 trace 先被截断时,Run 视图中每回合 `callsOf` 为空、`turnDuration` 为 0、调用数为 0;而「导出」读全量文件——于是**界面与导出物对同一 Run 的回合耗时/调用数不一致**,排查时容易误判「这回合没调模型」。
- 建议:三份读取用同一游标/同一时间窗(`?since=` 或统一 `limit` 后按 `runId` 补齐);或让 `/runs` 端点服务端聚合(`buildRuns` 已在 `vite.config.ts` 引入,直接提供 `GET /api/runs` 即可),界面不再自己拼。

### P2-5 `TraceFlowEvent.detail` 契约与实现不符:富信息被平铺到顶层,UI 也从不展示

- 位置:`src/governance/trace.ts:76-84`(声明 `detail?: Record<string, unknown>`)、`src/store.ts:54-62`(`…extra` 直接展开到顶层)、`src/ui/SettingsModal.tsx:778-791`(只渲染 `ts/stage/status`)
- 现象:`action`、`caseName`、`difficulty`、`archiveId`、`checkpointId`、`branchId`、`claim`、`result` 等全部是 flow 行的**顶层字段**,没有任何一行写 `detail`;按类型读 `event.detail` 的消费方永远拿到 `undefined`。
- 影响:文档/类型承诺的「detail」字段是空的;UI 里 flow 只能看到时间+阶段+状态,看不到「玩家做了什么动作」「归档到哪个 id」等真正有审计价值的内容。
- 建议:二选一——(a) `flow()` 改为 `detail: extra` 并把 `TraceFlowEvent` 真正对齐;(b) 保留平铺但删掉 `detail` 声明,并在 RunDetail 的事件项里展开顶层 `detail`(折叠 `JSON.stringify`)。

### P2-6 clear 时序:`init()` 里 `void logClear()` 未 await,且新开局会清空 trace/turns/flow,与「完整导出读全量文件」的文档暗示冲突

- 位置:`src/store.ts:600`(`void logClear()`)、`src/log.ts:8-18`、`vite.config.ts:549-556`(一次清 6 个文件,含 `FLOW_FILE`、`TRACE_FILE`、`TURNS_FILE`)、`docs/治理中心.md:170`(「完整导出会自动读取全量文件,但搜索不覆盖更早记录」)
- 现象:(a) clear 与并发的 `flow()/logAppend()/traceAppend()` 都是 fire-and-forget `fetch`,没有顺序保证;上一局结尾的 `flow('turn','end')`/`flow('archive')` 理论上可能落在 clear 之后,残留在新局的 `flow.jsonl` 顶部(会生成一个 `abandoned` 幽灵 Run)。(b) 只要点「开始游戏/再来一局」,上一局的 trace/turns/flow 即刻被清空——「全量文件」其实只等于「本局」。
- 影响:复盘/追责上一个 Run 只能靠事先导出;文档没有明说「新开局清空」,读者会以为历史还在文件里。
- 建议:`init()` 里 `await logClear()` 后再启动新局(或把 clear 改成「按 runId 归档轮转」:`flow-<runId>.jsonl`);至少在 `docs/治理中心.md:38-49` 的数据表与 `全链路运行文档.md:495` 注明「新开局清空」。

### P2-7 文档缺口:`logs/flow.jsonl` / `GET /api/flow` 未进治理中心与操作手册,AGENTS.md 也未同步

- 位置:`docs/治理中心.md:38-49`(数据表无 `logs/flow.jsonl`)、`:51-66`(接口清单无 `GET /api/flow`、无 `append-flow`)、`:29`(运行记录功能行无 flow/流程链路)、`docs/操作手册.md:181-195`(运行记录与导出无 flow,文件位置只列 trace/turns/prompt-versions)、`AGENTS.md` 治理中心段(Trace 只写 trace.jsonl/turns.jsonl);对照 `docs/全链路运行文档.md:491`(已写 flow.jsonl)
- 影响:接手者按治理中心/操作手册排查时不知道有 flow 文件与端点;AGENTS.md 是后续 AI 的必读入口,缺 flow 会让下一轮改动漏掉这条链路(本次审查的 store/UI 就是靠它串起来的)。
- 建议:三处各补一行:`logs/flow.jsonl`(全流程事件,最近 500 条,新开局清空)、`GET /api/flow`、`POST /api/log {action:'append-flow'}`;AGENTS.md 治理中心段的 Trace 行加 `flow.jsonl`。

### P2-8 渲染健壮性:flow/trace/turns 数据无 schema 校验,单个类型错误行会让「运行记录」白屏(全局无 ErrorBoundary)

- 位置:`src/ui/SettingsModal.tsx:784`(`event.ts ? event.ts.slice(11,19) : '—'`,假定 `ts` 是 string)、`:920-926`(直接 `as TraceFlowEvent[]` 强转)、`src/governance/trace.ts:166-169`(`timeOf` 用 `String(...)` 防御,说明作者知道 `ts` 可能不是字符串)`;`grep -r "ErrorBoundary|getDerivedStateFromError" src` = **0 处**
- 复现:手工把 `logs/flow.jsonl` 的一行改成 `{"ts":1794800000000,"runId":"r1","stage":"turn","status":"end"}`(合法 JSON) → 运行记录页渲染时 `event.ts.slice is not a function`,整棵设置弹窗卸载;读取端只按行 `JSON.parse` 容错(`vite.config.ts:456-459`),不做字段类型校验。
- 影响:本地日志/证据被手工编辑、旧版本格式漂移、或未来字段改名时,复盘面板直接不可用(而不是降级显示)。
- 建议:在 `buildRuns` 里把 flow 事件归一化(`ts: typeof === 'string' ? … : ''`、`stage/status: String()`),UI 侧统一用 `String(event.ts ?? '')`;给设置弹窗加一个最小 ErrorBoundary,保证面板级崩溃不清空整页。

### P2-9 死代码 / 未使用导出:`doAccuse`、`traceClear`、`CheckpointStore.getJournal`

- 位置:`src/store.ts:1021-1027`(`doAccuse`:UI 侧 `grep doAccuse src/ui` 无命中,只有 `prepareAccusation`+`doAccuseReview` 在用)、`src/log.ts:76-86`(`traceClear` 无调用,clear 走 `logClear`)、`src/domain/checkpoints.ts:357-359`(`getJournal` 经 55a560d 撤销 journal 投影后,src 内无调用方,仅 `scripts/checkpoint-test.ts` 使用)
- 影响:`doAccuse` 是唯一「无 flow 事件」的指控入口(P2-1),留着容易被未来 UI 误用,重蹈漏记;另外两个是噪音。
- 建议:删除 `doAccuse` 或补齐 flow 事件并注明「给脚本/兼容用」;删除 `traceClear`;`getJournal` 标注为 `@internal / 测试专用`。

### P2-10 档案回放假设 `history` 一定存在(`ArchiveModal`),缺字段的旧档案会抛错

- 位置:`src/ui/ArchiveModal.tsx:53`(`for (const h of a.history)`)、`:251`(`selected.history.map(...)`);写侧 `src/store.ts:431` `history: [...cur.history]`(格式本身正确)
- 现象:`ArchiveEntry.history` 在类型上是必填,但档案来自磁盘 JSON(`/api/cases` 原样返回),手改/极旧档案缺字段时 `for…of undefined` 直接抛错;无 ErrorBoundary → 档案库整页空白。
- 建议:`const history = Array.isArray(a.history) ? a.history : []`,并在读取端为旧档案补默认值(与 `evidenceDiscovered` 的处理一致)。

---

## 六、已确认无问题点(逐条对应 6 个核查项)

1. **flow 事件没有重复。** `act`/`submitHypothesis`/`doAccuseReview` 各有 busy 守卫(`store.ts:911/923/1010`),每个动作恰好一对 start/end;`flow('archive')` 被 `cur.archived` 幂等守卫包住(`store.ts:413`),不会一局多次;`truth_generated` 只在真相真正生成后写(`store.ts:813`),HumanGate 暂停/失败路径不会误记(暂停时 `store.ts:804-811` 提前 return);`chooseDifficulty` 重试会重记 `difficulty_select` 属预期语义。
2. **archive history 恢复为 `cur.history` 是正确的修复。** 55a560d 撤销了 3438762 的「journal 投影」写法(那份实现取 `checkpointStore.getJournal(caseInstanceId)`,是**案件级**日志,会把其他分支的正文一起写进档案,且强行 `reward/warning: null`)。现在:`store.ts:431` 用 `cur.history`,其条目在 `store.ts:348-359` 写入时携带 `reward/warning`;`TurnEntry`(`archive.ts:10-16`)本就含这两列;展示端 `ArchiveModal.tsx:257-258` 也会渲染。**当前分支语义**:`history` 在 `init`(:599)、`doSwitchScene`(:1047)、`switchBranch`(:1004)、`branchFromCheckpoint`(:970)处整体重置/重建,因此归档时只含当前分支。另注:分支切换后重建的 history 的 `reward/warning` 为 `null`(快照里没有这两项),属可接受损失,建议在文档里注一句。
3. **`ensureRun` 确实修复了 RunRecord 缺失。** `checkpoints.ts:330-339` 在 `appendCheckpoint` 抛 `Run 不存在`(`:394-395`)之前补齐,单测覆盖 `scripts/checkpoint-test.ts:136-143`(「切场景后新 runId 有 RunRecord,可继续 append」)已通过。**遗留问题**:见 P1-2(无 manifest/无 checkpoint/静默 switchBranch)与 P2-1(无 flow 事件)。
4. **正常回合的 turnId 归因正确。** `turnAppend`(`store.ts:380-409`)与 `traceAppend`(`llm.ts:465-469`)在同一回合内取同一个 `state.turnId`,RunDetail 的 `callsOf`(`SettingsModal.tsx:701-706`)按 turnId 精确匹配,能正确列出「本回合调用」与耗时。**旧数据兼容**:无 turnId 的旧 turns 记录回退按 `call.turn === turn.turn` 匹配,探针验证有 turn 号的旧回合只命中对应调用(`(3) legacy turn callsOf-> 1`),不会被 `turn=undefined` 的 opening 调用污染。**纯 flow 的 Run / 切场景跨 Run 的情况**才是问题(P1-2、P2-2)。
5. **flow 文件/证据不会造成 XSS,也不会被误当玩家输入。** `grep -r "dangerouslySetInnerHTML|innerHTML" src` = **0 处**;flow/trace/turns 内容全部经 JSX 文本插值渲染(React 自动转义);`logs/flow.jsonl` 只被 `SettingsModal.tsx:922` 读取,不入 prompt、不入 archive、不进 `buildHistoryTopics`;写端 `/api/log` 有 localhost Origin 白名单(`vite.config.ts:86-91`),读取端 `/api/flow` 返回 `application/json`。**残留风险**仅为「无大小/结构校验」(见 P2-8),不构成 XSS。
6. **上下文占用显示与文档一致。** `layout.tsx:90-117`:分母取 `getLlmConfig('turn').models[].contextWindow`,缺失时回退 `128_000`,`title` 已注明「按当前请求消息估算;仅展示占用,不限制输出」——与 `docs/全链路运行文档.md:524-528` 的「分母优先 context_length,没有元数据按 128k 参考」逐字吻合;分子来自 `session.lastContextStats`(`game.ts:240`,失败回滚 `:365-374`)。**复盘入口**(`layout.tsx:142-151`)也确认可用:点击设置 `settingsTab='trace'`,`SettingsModal.tsx:76` 的 `useEffect(() => { if (open) setTab(initialTab ?? 'overview') }, [open, initialTab])` 会在打开时同步到运行记录页(不是只读首帧 props)。

---

## 七、限制与未覆盖

- **未跑真实模型 E2E**:本轮只做静态审查 + 纯函数探针 + 现有测试;P1-2 的完整链路(切场景 → `trace.jsonl`/`turns.jsonl` 的 runId/turnId)是基于代码路径推演 + 探针复现的,建议用 `wb2api`(`docs/qa-e2e-final-signoff.md` 同一套)跑一次「切场景 → 再行动 1 回合」,然后直接看两个 jsonl 的行内容确证。
- **`qa_visual_v2.py` 对 `/api/*` 全量 mock**:运行记录页只覆盖空态,没有覆盖 P1-4/P2-2/P2-3 相关的有数据视觉(本报告结论来自代码与探针,不来自截图)。
- **未审查范围**:`src/domain/checkpoints.ts` 的 journal/journalSeq 重写细节(与本轮 checklist 相邻但属另一份 `docs/review-journal-2026-11-16.md` 的范围,该报告由同一批提交产出);`vite.config.ts` 的 LLM 代理/生图/壁纸端点未逐行复核。
- 临时产物:`.review-*.log`(命中 `*.log` 忽略)、`screenshots/qa-visual-v2/`(已忽略);`git status --porcelain` 为空,除本报告外无任何工作区改动,源码零改动。

---

## 八、附:探针脚本与输出(可复现)

临时脚本 `.review-probe.ts`(运行后已删除,未入库):

```ts
import { buildRuns } from './src/governance/trace'
// (1) 只有 flow 事件的 Run
const runs1 = buildRuns([], [], [
  { ts: '2026-11-16T10:00:00.000Z', runId: 'rA', stage: 'scene_select', status: 'selected' },
  { ts: '2026-11-16T10:00:01.000Z', runId: 'rA', stage: 'difficulty_select', status: 'selected' },
])
// (2) 切场景:turn 记录 runId=新 run,调用 runId=旧 run
const turnRec = { ts: '2026-11-16T10:00:02.000Z', runId: 'rNew', turn: 0, phase: 'playing' }
const callOld = { ts: '2026-11-16T10:00:02.500Z', runId: 'rOld', turn: 3, turnId: 'rOld:scene_generate:4', stage: 'scene_generate', durationMs: 1200 }
// (3) 旧回合(无 turnId)回退按 turn 号匹配
// (4) 导出路径 buildRuns(calls, turns) 不带 flow
```

输出:

```text
(1) flow-only runs = [{"runId":"rA","calls":[],"turns":[],"events":[2 条],"startTs":"","endTs":"","caseName":"","sceneName":"","difficulty":"","models":[],"stages":[],"totalDurationMs":0,"status":"abandoned"}]
(2) rNew.turns= 1 rNew.calls= 0 actionTurns= 0 status= abandoned
(3) legacy turn callsOf-> 1 ; undefined-turn calls= 1
(4) export-path events count = 0
```

复现命令:`npx tsx .review-probe.ts`(在 `mystery-engine/` 下;`trace.ts` 为纯函数,无 DOM 依赖)。
