# RunJournal 数据层重构审查报告（目标提交 3438762）

> **修复状态（2026-11-16）**：P0-1/P0-2/P0-3、P1-1～P1-5 已在 `55a560d` 及后续提交修复；回归断言已补入 `scripts/checkpoint-test.ts`（28 项）。本报告保留原始审查证据。


- 审查对象：`3438762 feat(journal): RunJournal 文本真源 + checkpoint journalSeq;archive 从 journal 投影;642 tests`
- 基线：`3a9e9fb`（`git diff 3a9e9fb..3438762`，7 文件 +167/-12）
- 重点文件：`src/domain/checkpoints.ts`、`src/store.ts`（journal/archive 接入）、`scripts/checkpoint-test.ts`
- 审查方式：只读代码审计 + 独立探针脚本（临时文件已删除，未改任何源码）+ 官方命令验证
- 审查时间：2026-11-16

## 0. 结论

**方向正确，但当前实现不能上线。**「append-only 文本日志 + 持久化清空 messages + 加载时从 journal 重建」在**单分支线性局**里成立，也确实把落盘体积压到旧方案的 ~5%；但重建结果与 live 快照在 5 条真实可达链路上**不等价**（跨分支串味、真实重复对话丢失、开局前引擎提示词回灌、空正文回合错配、旧数据回填回合号全错），其中 2 条会造成**静默的数据丢失/污染**；档案（archive）投影还丢掉了 `reward/warning` 字段并混入未玩分支的正文。

另外发现 1 条**与本提交无关的既有缺陷**（切场景换 runId 但 Branch 下没有对应 RunRecord，导致之后每次回合末 `appendCheckpoint` 抛错、归档被跳过），它会让本次新增的 journal/分支数据在该场景下直接停止生长，必须一起处理，否则 journal 的「唯一文本真源」在切场景后是空话。

**问题计数：P0 = 3，P1 = 5（含 1 条既有缺陷），P2 = 7，合计 15。**

## 1. 验证命令与结果（实测）

| 命令 | 结果 |
| --- | --- |
| `npx tsx scripts/checkpoint-test.ts` | **16 通过 / 0 失败**，exit 0 |
| `npm run typecheck` | 通过（tsc --noEmit，exit 0） |
| `npm run typecheck:all` | 通过（tsconfig.scripts.json，exit 0） |
| `npm test` | **16 个脚本，合计 642 通过 / 0 失败**，exit 0（与提交信息/README 的 642 一致） |

结论：现有测试全绿，但**全部 15 个问题都不在现有断言覆盖内**（见第 6 节）。

## 2. P0 问题（数据丢失 / 静默污染）

### P0-1 一条损坏的 case 记录会清空**全部**案件，并被下一次写入永久覆盖
- 位置：`src/domain/checkpoints.ts:186-210`（`loadFromStorage`）、`:212-229`（`persist`）
- 原因：`try` 覆盖**整个 for 循环**（186→209），而本提交在循环体内新增了三层嵌套遍历 `:197-205`。逐项校验只检查到 `Array.isArray(b.runs)`（`:195`），**没有校验 `run.checkpoints` 是数组**，于是 `for (const checkpoint of run.checkpoints)` 直接抛 `TypeError`；该异常被外层 `catch {}` 吞掉，**循环中断，后面的记录全部不再加载**，且无任何日志/UI 提示。随后任意一次 `persist()` 只写 `[...this.cases.values()]`（内存里已缺记录），把丢失**永久写回 localStorage**。
- 与基线的差异：`3a9e9fb` 的同类代码只做字段校验后 `this.cases.set`，逐项 `continue`，不会因某条记录抛错；**这个「一条坏记录杀死全部档案」是本次新增嵌套遍历引入的回归。**
- 证据（探针，临时脚本已删除）：
  - 损坏记录排在**后面**：`载入后案件数 = 1`（期望 2），好案件侥幸保住，坏记录被静默丢弃。
  - 损坏记录排在**前面**：`载入后案件数 = 0`；再新建一局触发 persist 后 `存储案件名 = ['新案件']`，`好案件是否还在 = false` —— **原始档案被永久覆盖**。
- 建议修复：
  1. 把 `try/catch` 收敛到**每条 case 内部**，坏记录 `continue` 并计数；
  2. 校验 `Array.isArray(run.checkpoints)`（可顺带校验 `checkpointId/branchId/runId` 为字符串）；
  3. `persist()` 增加防御：若 `this.cases.size === 0` 而 storage 里原有非空数组，拒绝写入并报错（防「加载失败 → 写空 → 全灭」）；
  4. 加载失败计数暴露到 UI（至少 console.warn），不要静默。

### P0-2 子分支重建时会混入**父分支 fork 之后**的回合（跨分支串味）
- 位置：`src/domain/checkpoints.ts:160-171`（`messagesFromJournal`）、`:275-296`（`appendJournal`）
- 原因：`seq` 是**全案件全局递增**的（`:284`），而重建只用两个条件过滤：`entry.seq <= checkpoint.journalSeq` **且** `chain.has(entry.branchId)`（`:164`）。`branchChain`（`:150-158`）只回答「是不是我的祖先」，**不回答「这条记录是不是在 fork 点之前产生的」**。父分支在 fork 之后继续走回合时，新条目 seq 更大但仍满足 `<= 子分支 checkpoint.journalSeq`、且父分支在链上 → **被错误并入子分支消息**，且顺序按全局 seq 交错。
- 可达性：`CaseTimelineModal` 提供「切换到此分支」（`src/ui/CaseTimelineModal.tsx:55`）→ 切回父分支继续玩 → 刷新页面 → 再切回子分支即触发。
- 证据（探针 P1）：父分支 P 走 T1 → 从 T1 fork 出 C → C 走 C-T1 → 切回 P 走 P-T2 → C 再走 C-T2；重载后 C 的 checkpoint：
  ```
  ["【行动】玩家:看钟","P-T1 钟停在十点","【行动】玩家:开窗","C-T1 窗外下雨",
   "【行动】玩家:开抽屉","P-T2 抽屉有钥匙","【行动】玩家:下楼","C-T2 楼下有人"]
  ```
  即 **C 的 8 条消息里混进了 2 条它从没玩过的 P-T2**（断言「子分支 messages 仅 4 条 = false；是否混入 P-T2 = true」）。`branchFromCheckpoint` 会把它 `transcriptFromMessages`（`src/store.ts:979`）继续喂给模型 → 剧情线被污染。
- 建议修复：不要用全局 `seq` 做分支隔离。可选：
  1. journal 条目加 `parentSeq`（写入时记录「本分支 fork 点对应的 seq」），重建时从当前分支向根递归，每层只取 `(forkSeq_子, 本层自身的 upperSeq]` 区间；
  2. 或 forkBranch 时把 `forkSeq` 写进 `BranchRecord`，过滤条件改为按 lineage 逐层截断；
  3. 或最简单：把 journal 改成**按分支本地序号**（`localSeq`）+ 每条记录 `branchId`，重建时按 lineage 顺序拼接（父分支全部 ≤ fork 点，再拼自己）。

### P0-3 以 `(player, body)` 去重会**静默删除真实重复对话**
- 位置：`src/domain/checkpoints.ts:280-283`（`if (journal.some((entry) => entry.player === pair.player && entry.body === pair.body)) continue`）
- 原因：去重键是**全文 + 全局 journal**，既不分分支、也不分回合、不分 checkpoint。设计意图是「同一段正文已在父分支出现过就别重复写」，但「同一玩家输入 + 同一 AI 正文」在真实对局里完全可能合法出现：玩家重复点同一选项/连点「继续」，或模型对同一输入给出固定短回复（`（沉默）`、`钟停在十点。`、引擎兜底句等）。一旦命中，**该回合不会写进 journal，而 checkpoint 的 messages 在持久化时已被清空 → 重载后这一回合永久消失**，且全程无任何报错。
- 证据（探针 P2）：两回合都是「继续 → （沉默）」：
  ```
  第1回合 append 后 messages=2, journal=1
  第2回合 append 后 messages=4, journal=1        ← 第 2 回合没进 journal
  重新加载后: 回合1 len=2, 回合2 len=2（两回合正文完全相同且都只有 1 回合内容）
  ```
  即第 2 回合的 4 条 live 消息，重载后变成 2 条。
- 建议修复：幂等键换成「结构性身份」而不是文本：`(branchId, turnNumber, kind, checkpointId)`，或只在**同一次 appendJournal 的多条 pair 之间**去重；跨 checkpoint 的重复必须保留。

## 3. P1 问题（功能回归 / 明显缺陷）

### P1-1 档案 `history` 投影退化：丢 reward/warning、混入未玩分支、混入开局前引擎提示词、回合号乱序
- 位置：`src/store.ts:431-441`（本提交唯一一处 store.ts 逻辑改动）
- 问题分解：
  1. **丢字段**：`reward: null, warning: null` 硬编码。旧路径 `src/store.ts:349-358` 写的是 `st.lastReward/lastWarning`；`src/ui/ArchiveModal.tsx:56-57`、`:257-258` 会用它们渲染与导出。这正好**重新引入**了 `src/engine/state.ts:63-69` 注释里明确记录过的坑（「否则回放/归档的历史条目永远拿不到当轮的奖励与警告（实测 reward 恒为 null）」）。
  2. **混入未玩分支**：`getJournal(caseInstanceId)`（`checkpoints.ts:269-272`）返回**整个案件所有分支**的条目，没有任何 branch/run 过滤。玩子分支到结局时，档案里会出现父分支的后续回合（探针 P6 中 `开抽屉 / P 分支:抽屉有钥匙` 出现在 `【最终指控】` 之后）。
  3. **顺序错**：按全局 `seq` 排列，只看 seq 不看 turnNumber。探针 P6 输出顺序为 turn 0,0,1,2,3,**2** —— 最后一条 turn=2 排在 turn=3 之后。
  4. **开局前引擎提示词入档**：`scene` 检查点（`src/store.ts:513-519`）的 messages 是场景生成阶段的 user 提示词 + 空 assistant，被当成 `kind:'turn'` 写进 journal；档案导出会得到「第 0 回合 · 【开局】游戏开始,请提供三个场景选项。…」（把提示词/协议模板写进玩家档案）。
  5. **动作标签**：只剥 `【行动】玩家:`（`:436`）。`【推理】玩家:…`、`【最终指控】玩家:…` 原样入档，而旧路径用的是 `提交推理` / `最终指控` 这类短标签（`src/engine/game.ts:1050`、`:1095`）。
- 证据（探针 P6，完整复刻 `store.ts:431-441` 的映射）：6 条 history，含 `text: ""` 的引擎提示词条目、含父分支后续回合、turn 顺序 0,0,1,2,3,2。
- 建议修复：档案仍以 `cur.history` 为主（它天然带 reward/warning 且只含本局），journal 只做兜底；若坚持 journal 投影，则必须（a）按当前 `branchId` 的 lineage 过滤、（b）按 `turnNumber` 稳定排序、（c）只投影 `opening/turn/reasoning/accuse`、（d）把 reward/warning 一起写进 journal 条目、（e）按 stage 分别剥标签。

### P1-2 `scene`/`truth` 快照把「开局前引擎提示词」写进 journal，重载后回灌进模型上下文
- 位置：`src/domain/checkpoints.ts:275-296`（`appendJournal` 不看 `kind` 白名单，除 opening/reasoning/accuse 外一律记成 `'turn'`）、`:160-171`（重建不看 stage）
- 原因：`appendCheckpoint` 对所有 checkpoint 都调 `appendJournal`（`:308`）。`scene`（`store.ts:518`）/`truth`（`:525`）快照的 messages 是**非叙事阶段**的引擎提示词（`【开局】游戏开始,请提供三个场景选项。` + 场景协议）与空 assistant，被 `dialoguePairs` 当作对话写入 journal（`body: ''`）。之后任何 `turn_after` 的重建都会把它当成第一步对话拼回消息链。
- 证据（探针 P3）：journal 出现 `{seq:1, kind:'turn', turn:0, player:'【开局】游戏开始,请提供三个场景选项。…', body:''}`；重载后 `turn_after` 的 messages 从 live 的 4 条变成 6 条，多出 `user: 场景协议提示词` + `assistant: ''`。注意 live 侧的 `transcriptToMessages`（`src/engine/transcript.ts:71`）在正文为空时**不会**产出 assistant 消息，而 `messagesFromJournal` 无条件产出 `content: ''`（`checkpoints.ts:167-170`）→ 二者形状本就不等价。
- 建议修复：journal 只接受叙事阶段（`kind` 必须是 opening/turn/reasoning/accuse），`scene/truth/fork/turn_before` 一律跳过；重建时空正文不产出 assistant；或干脆让 journal 条目直接复用 `TranscriptEntry`（`src/engine/transcript.ts:18-30`）语义，避免两套转换规则。

### P1-3 `dialoguePairs` 跨 user 边界错配（某回合正文为空时）
- 位置：`src/domain/checkpoints.ts:138-147`
- 原因：`messages.slice(i + 1).find((m) => m.role === 'assistant')` 不设「遇到下一个 user 就停」的边界，也没有消费已配对的 assistant。当第 N 回合正文为空（live messages 里因此没有 assistant，见 `transcript.ts:71`），第 N 回合的 user 会**配到第 N+1 回合的正文**，并且第 N+1 的 assistant 被两条 user 共享 → journal 里多出一条伪回合。
- 证据（探针 Z）：live `t2.messages = ["【行动】玩家:看钟","【行动】玩家:开抽屉","抽屉有钥匙。"]`（3 条）；journal 变成 3 条 `{turn:1, player:'看钟', body:''}`、`{turn:2, player:'看钟', body:'抽屉有钥匙。'}`、`{turn:2, player:'开抽屉', body:'抽屉有钥匙。'}`；重载后 messages = 6 条（正文重复一次、多出一条幻觉回合）。
- 建议修复：`for` 循环里遇到下一个 `user` 就 `break`；空正文不产生条目（或用 transcript 语义 `if (player) push(user); if (narration.trim()) push(assistant)`）。

### P1-4 旧 localStorage 数据回填后，所有历史回合的 `turnNumber` 都等于「触发回填的那个回合」
- 位置：`src/domain/checkpoints.ts:280-294`（每条新条目都用 `checkpoint.turnNumber`）
- 原因：老记录（无 `journal` 字段）加载时 `journal: []`（`:197`），旧 checkpoint 因为没有 `journalSeq` 仍保留 messages（这部分是对的）。但玩家继续玩第 N 回合时，`appendJournal` 会把**整段历史对话**（checkpoint.messages 里的全部 user/assistant 对）一次性回填，且**每条都用当前 checkpoint 的 turnNumber**。
- 证据（探针 P4）：两条旧回合（turn 1、turn 2）+ 继续玩 turn 3，回填后 journal = `[{seq:1,turn:3,'钟停在十点。'},{seq:2,turn:3,'抽屉里有钥匙。'},{seq:3,turn:3,'楼上有人。'}]` —— 旧回合全变成 turn 3；档案/回放里「第 3 回合」会重复 3 次，且 `kind` 也统一成本次 checkpoint 的 kind。同时 P0-3 的去重会在回填期把历史里合法的重复对话吞掉。
- 建议修复：把「迁移」做成显式一次性步骤：按 checkpoint 的时间顺序、用每个 checkpoint 自己的 `turnNumber/kind` 生成 journal 条目（可从 checkpoint.messages 增量 diff 出「本回合新增的一对」再写入），迁移完成标记写进记录（如 `journalMigratedAt`）；不要靠「下一次写入时顺手回填」。

### P1-5（既有缺陷，非本提交引入）切场景后 `appendCheckpoint` 抛错，导致 history/trace/archive 全部被跳过
- 位置：`src/store.ts:1052-1055`（`doSwitchScene` 成功后清空 messages/transcript 并换 `runId`，但**不新建 RunRecord**，也不换 caseInstance/branch）、`src/store.ts:325-326`/`:341`（每回合末 appendCheckpoint 用新 runId）、`src/domain/checkpoints.ts:306-307`（`if (!run) throw new Error('Run 不存在')`）
- 影响：切换场景后的**每个回合**在 `wrap` 的 checkpoint 段落抛错 → 被 `wrap` 的 `catch`（`store.ts:486-488`）吞成 UI error，其后的剧情回放 `history`、`turnAppend` trace、以及**结局自动归档**（`:411-467`）全部不再执行。等于切场景后这一局不再进档案。全仓只有 `createCase`（`checkpoints.ts:239`）和 `forkBranch`（`:344`）会创建 RunRecord，没有任何「给已有 Branch 追加 Run」的 API。
- 证据：探针里用真实 API 复现 `Error: Run 不存在 at CheckpointStore.appendCheckpoint (src/domain/checkpoints.ts:307)`；`git show 3a9e9fb:src/store.ts` 中 `doSwitchScene` 与 `wrap` 逻辑相同 → **确认是既有问题，不是本次重构引入**。
- 与本审查的关系：它是「切场景 + journal」这条路的当前真正的拦截点；一旦有人为了修它而改成「自动给 Branch 补 RunRecord」，P1-2/P0-2 的同分支跨 run 串味会立刻变成真实污染（journal 过滤只看 `branchId`，完全不看 `runId`）。建议一并修复，并在 journal 过滤里加入 `runId` 维度。

## 4. P2 问题（健壮性 / 可维护性 / 文档）

### P2-1 重建静默降级为「空消息」，无告警、无回退
- 位置：`src/domain/checkpoints.ts:161`、`:166`（`return checkpoint.messages`，而持久化后它就是 `[]`）
- 场景：journal 缺失/被截断/条目全被去重/分支不在 `record.branches` 里（`branchChain` 返回空集）。此时 checkpoint 静默拿到空 messages，`branchFromCheckpoint`/`switchBranch` 会把「无上下文」的会话交给模型，玩家只会看到 AI 突然失忆，日志里什么都没有。
- 建议：`messagesFromJournal` 失败时返回 `null` 并 `console.warn` + 用 `checkpoint.state.lastText/lastAction` 兜底至少一条 assistant 消息；或保留一份「最近 messages」冗余。

### P2-2 `getJournal` 泄露内部可变数组
- 位置：`src/domain/checkpoints.ts:269-272`（直接返回 `record.journal`）
- 证据（探针）：外部 `push` 一条伪造条目后，`store.getJournal(...)` 长度从 4 变 5。建议返回副本（`[...journal]`）或只读视图。

### P2-3 死代码 / 死字段
- `checkpoints.ts:277`：`if (checkpoint.kind === 'fork') return …` 不可达 —— `forkBranch`（`:347-358`）直接 `push` 到 `run.checkpoints`，从不走 `appendCheckpoint`。
- `checkpoints.ts:36`：`JournalEntry.turnId` 从未被写入（`appendJournal` 不赋值），全仓也没有读取方 —— 与 `TranscriptEntry.turnId` 重复但无值。

### P2-4 `branchChain` 无环检测 / 无深度上限
- 位置：`checkpoints.ts:150-158`。`parentBranchId` 来自 localStorage（可被手改/旧数据），一旦成环，`while (current)` 会**同步死循环**（构造 `new CheckpointStore()` 时卡死页面）。建议加 `visited` 判重。

### P2-5 journal 内容未做类型校验，档案路径可能被非字符串打挂
- `src/store.ts:436`：`entry.player.replace(...)`；`checkpoints.ts:167-170` 直接把 `entry.player/entry.body` 放进 `content`。journal 来自 localStorage（用户可编辑/旧版本可能字段不同），若 `player` 为 `null`/数字 → `TypeError` → 抛在 `wrap` 的归档段落里 → 该局**归档被跳过**（只在 UI 上留一条 error）。建议加载时统一 `String(x ?? '')` 归一化。

### P2-6 文档与实现不符，「文本真源」实际有两份
- `docs/全链路运行文档.md`（本提交新增行）称「每个 CaseInstance 有一份 append-only RunJournal；Checkpoint 只保存 journalSeq 指针…加载时从 journal 还原」「分支起点复用父快照的 journalSeq，不复制正文」：
  - `forkBranch` 在内存里**确实复制**了 `messages`（`checkpoints.ts:354`），只是持久化时会被清空 —— 文档表述不准确；
  - 「唯一文本真源」与既有 `NarrativeTranscript`（`src/engine/transcript.ts`，同样自称「完整叙事事实源」，且 `store.ts:979/1013` 用它恢复会话）并存 → **同一份叙事文本有两套真源、两套重建规则**，P1-2/P1-3 的分歧正是两套规则不一致的直接后果。
- 文档的「还缺什么」也没有写：无旧数据迁移、按文本去重会丢回合、seq 不分分支。

### P2-7 性能/容量：**无回归**，但去重是全量 O(n²)，且随分支数线性放大
- 实测（探针）：300 回合单分支 `append` 合计 309 ms（≈1 ms/回合）、重载 8 ms、落盘 0.37 MB；80 回合时落盘 119 KB，而同一份内存记录（含 messages）是 2.31 MB → **约为旧方案的 5%**。结论：**容量是明显改善，性能当前可接受**。
- 仍需注意：每次 `appendCheckpoint` 都会（a）`dialoguePairs` 对全部消息切片扫描（O(n²) 次 slice）、（b）对每条 pair 全量扫描 journal（O(n²) 字符串比较）、（c）`persist()` 全量 `JSON.stringify` 所有案件（每回合 2 次）。回合数/分支数再上一个量级（>500 回合 × 多分支）建议改成「按 checkpoint 只处理新增 pair + IndexedDB 增量写」（文档 10.2 已把 IndexedDB 列为后续项）。

## 5. 已确认**无**问题的点

1. `journalSeq` 单调递增、唯一；`createCheckpoint` 只在有值时写字段（`checkpoints.ts:134`），不会把 `journalSeq: undefined` 塞进 JSON。
2. `persist()` 清空 messages 用的是**映射拷贝**（`checkpoints.ts:215-224`），不会清掉内存里的 `checkpoint.messages` —— 所以「未刷新页面」时的 `branchFromCheckpoint`/`switchBranch`（`store.ts:966`、`:1000`）仍读到完整快照，行为与旧版一致。
3. 落盘确实清空了 messages（`scripts/checkpoint-test.ts:51` 断言成立），且收益真实：80 回合 119 KB vs 2.31 MB（≈5%），300 回合 0.37 MB。
4. **旧数据不丢**：无 `journalSeq` 的旧 checkpoint 在加载时保留原 messages（`checkpoints.ts:201` 有 `journalSeq != null` 守卫），`journal` 缺字段时归一化成 `[]`（`:197`）——探针 P4 验证旧 checkpoint `messages = [2, 4]` 完好。
5. **线性单分支**场景下 live 与 reload 完全一致：turn 号与旧 `history` 的 `st.turnCount` 语义相同（turn 1,2,…），正文逐字一致（`checkpoint-test.ts:54` 与探针均验证）。
6. fork 起点复用父快照 `journalSeq`（`checkpoints.ts:357`），线性场景下「重新加载后分支仍能还原完整正文」成立（`checkpoint-test.ts:57,60`）。
7. `branchChain` 对**纯兄弟分支**（父分支 fork 后未继续）的条目是有效的隔离，不会串味 —— 串味只发生在「祖先分支在 fork 点之后又继续走回合」的情况（P0-2 已单独列出）。
8. localStorage 不可用（Node/隐私模式/抛错）时 `loadFromStorage`/`persist` 均静默跳过（`:188`、`:207-209`、`:214`、`:226-228`），不阻塞游戏 —— 与旧行为一致。
9. `turn_before` 检查点不会产生重复 journal 条目（内容与上一回合 after 完全相同，被去重跳过），符合预期（但这也正是 P0-3 的副作用面）。
10. 命令基线干净：`npx tsx scripts/checkpoint-test.ts` 16/0、`npm run typecheck` 通过、`npm run typecheck:all` 通过、`npm test` 642/0（16 脚本），与 README/提交信息声称的 642 一致。

## 6. 测试覆盖评估（逐项对照审查维度）

现有 journal 测试只有 `scripts/checkpoint-test.ts:29-60`（16 项中的 6 项），形态是「单分支 + 两条不同正文 + 一次重载 + 一次 fork」。

| 审查维度 | 是否覆盖 | 说明 |
| --- | --- | --- |
| journalSeq 生成/单调/唯一 | 间接（`:57` 断言 fork 的 journalSeq===2） | 无「seq 唯一/单调」显式断言，也没有多分支交错断言 |
| 分支 lineage 重建正确性 | ❌ | 没有「父分支 fork 后继续走」用例（P0-2 不会红） |
| messages 重建等价性 | ❌（只比长度 + 一条 content） | 不做 live 与 reload 的全等比较 → P1-2/P1-3 的形状差异抓不到 |
| 去重是否误删真实重复 | ❌ | 没有「同一 (player, body) 出现两次」用例（P0-3 不会红） |
| 旧 localStorage 数据恢复 | ❌ | 测试里的 store 从一开始就是新格式；没有「无 journal 的旧记录 + 继续玩」用例（P1-4 不会红） |
| 损坏记录隔离 | ❌ | 没有坏 JSON/缺 `checkpoints` 数组的用例（P0-1 不会红） |
| switchBranch / 切场景 | ❌ | 完全没有覆盖 |
| archive history 投影 | ❌ | `store.ts:431-441` 内联在 zustand action 里，没抽成纯函数 → 无法单测（P1-1 不会红） |
| 性能/容量 | ❌ | 无基准；本次实测数字可接受，建议补「落盘体积不随回合数平方增长」的回归测试 |

**建议补的测试（按性价比排序）**：
1. 「同一 (player, body) 两回合」→ 断言 journal 长度 2、重载后 messages 4 条；
2. 「fork 后在父分支继续走一回合，再在子分支走一回合」→ 断言子分支重载 messages 不含父分支后续正文（P0-2）；
3. 「旧格式记录（无 journal 字段、checkpoint 带 messages）载入后继续玩一回合」→ 断言回填条目的 turnNumber 分别为 1/2/3（P1-4）；
4. 「损坏记录排在首位」→ 断言好案件仍被加载、且 persist 不写空（P0-1）；
5. 「scene/truth 检查点 + turn_after」→ 断言重载 messages 与 live 全等（P1-2）；
6. 把 archive 投影抽成 `projectArchiveHistory(journal, branchId)` 纯函数并单测（reward/warning、顺序、开场标签）。

## 7. 建议修复顺序

1. **P0-1**（加载隔离 + 拒绝写空）：改动小、纯收益、防永久丢档。
2. **P0-2 + P1-4**（lineage 水位 + 显式迁移）：同一处设计，一起改；建议 journal 条目补 `parentSeq`/`localSeq`、`runId`、`reward/warning` 字段。
3. **P0-3 + P1-3**（幂等键与配对规则）：一起改配对/去重逻辑，复用 `transcript` 语义。
4. **P1-2**（journal 只收叙事阶段 + 空正文不产 assistant）。
5. **P1-1**（档案回投影：优先回到 `cur.history`，或按 lineage+turnNumber 投影并补 reward/warning）。
6. **P1-5**（既有：切场景补 RunRecord 或换 CaseInstance）—— 建议与本重构同一 PR 收口，否则 journal 在切场景后停止生长。
7. P2 各项（告警/副本/环检测/归一化/文档）。

## 8. 附录：复现方法（不落盘，临时脚本已删除）

所有探针都只需 Node 侧一个内存 `localStorage` 桩，然后调用公开 API（`createCase/appendCheckpoint/forkBranch/getJournal` + `new CheckpointStore()` 模拟刷新）：

```ts
const mem = new Map<string,string>()
;(globalThis as any).localStorage = {
  getItem: (k:string)=>mem.get(k) ?? null,
  setItem: (k:string,v:string)=>{mem.set(k,v)},
  removeItem:(k:string)=>{mem.delete(k)}, clear:()=>mem.clear(),
  key:(i:number)=>[...mem.keys()][i] ?? null, get length(){return mem.size},
}
// P0-2：父分支 fork 后继续走 → 子分支 new CheckpointStore() → findCheckpoint(childCp).messages 含父分支后续正文
// P0-3：两回合 append 相同 (player, body) → getJournal().length === 1
// P1-2：先 append scene 检查点（user=引擎提示词, assistant=""）→ 重载 turn_after 的 messages 多 2 条
// P1-4：手改 mem 里记录去掉 journal 字段后 new CheckpointStore() → 继续 append 一回合 → journal turnNumber 全相同
// P0-1：往存储数组里 push 一条 runs[0] 缺 checkpoints 的记录 → new CheckpointStore() → listCases() 数量变少
```
