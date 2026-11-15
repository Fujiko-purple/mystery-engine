# E2E 真实模型测试报告（qa-e2e）

- 日期：2026-11-15
- 仓库：mystery-engine
- 基线：初始测试为 910e6f1（当时工作区干净）；收尾复测时其他 agent 的未提交改动导致当前工作区编译失败，见第九节。本报告不修改功能代码。
- 模型：deepseek-chat（OpenAI 兼容，https://api.deepseek.com/chat/completions；Key 来自本地 .env，未写入报告）
- 测试层级：Node 引擎 E2E（直接调用引擎入口，不经过浏览器 UI）；浏览器 UI 不在本轮范围。

## 一、结论

**未全绿：基础构建/单测通过，smoke 通过，win-test 两次运行一胜一负，最终指控/结局链路存在不稳定。**

- npm run typecheck：通过
- npm test：通过，487 通过 / 0 失败（13 个套件）
- npm run build：通过（有 Vite/打包警告，见第六节）
- 真实模型 smoke：通过（开局 3 场景、开局、行动 AP、推理反馈）
- 真实模型 win-test：**不稳定**
  - 第 1 次：mystery 案件，推理模式 correct，最终指控 lose | 指认失败
  - 第 2 次：daily 案件，推理模式 complete，最终指控 win | 真相大白
  - 两次命令退出码均为 0；第 1 次打印 ❌ 但进程未失败，自动化会误判为通过

## 二、命令与结果

| 命令 | 结果 | 说明 |
|---|---|---|
| npm run typecheck | **通过（exit 0）** | tsc --noEmit |
| npm test | **通过（exit 0）** | 487 通过 / 0 失败；包含 pipeline 84、edge 62、schema-trace 35、domain 56、graph 5、turn 48、context 53、operator 67、QA 49、narrator 7、claim 6、checkpoint 10、evidence-turn 5 |
| npm run build | **通过（exit 0）** | tsc && vite build；产物生成，存在非阻断警告 |
| npx tsx scripts/smoke.ts | **通过** | 真实模型；标准难度 |
| npx tsx scripts/win-test.ts（第 1 次） | **失败（输出 lose，但 exit 0）** | mystery；推理 correct；最终 lose |
| npx tsx scripts/win-test.ts（第 2 次） | **通过** | daily；推理 complete；最终 win |

环境变量（不记录 Key）：

~~~powershell
$env:LLM_ENDPOINT = 'https://api.deepseek.com/chat/completions'
$env:LLM_MODEL = 'deepseek-chat'
$env:DEEPSEEK_API_KEY = '<从 .env 读取，勿提交>'
~~~

## 三、真实模型 smoke 详情

- 场景生成：3 个，类别覆盖日常/悬疑/犯罪
  - 七号楼的最后一班电梯（日常）
  - 闭馆前十分钟的阅览室（悬疑）
  - 雨夜的三楼窗户（犯罪）
- 选择场景 1，标准难度：
  - 进入 playing，AP 5/5，生成 4 个 in-game 行动选项
  - 第一组选项包含追问、查看检修记录、询问住户、观察反应等，不是元选项
- 玩家执行第一个行动：
  - AP 正确扣减
  - 正文以周姨对话推进，没有选项列表/占位文本
- 思维殿堂：
  - 收到 feedback_mind_palace 反馈
  - mode 合法（guide/correct/complete 之一）
- 结论：开局、行动、推理反馈链路通过；smoke 未覆盖最终指控/结局。

## 四、真实模型 win-test 详情

### 4.1 第 1 次（mystery，失败）

~~~text
真相: mystery | 六月的东京郊外，梅雨连绵，「栞屋」旧书店的店主过世后……
[工具] set_scene_options
[工具] start_game | add_scene_image
[工具] set_options
[开局] AP 5 正文 710字
[回合1] AP 4 线索 2 正文 796字
[回合2] AP 3 线索 4 正文 725字
[回合3] AP 2 线索 4 正文 784字
[回合4] AP 1 线索 4 正文 713字
[回合5] AP 0 线索 6 正文 687字
[回合6..10] AP 0 线索 6 正文 687字（实际为 no-op）
[推理] 反馈模式 correct | AP 0
[工具] accuse
[结局] lose | 指认失败
~~~

观察：

- AP 在第 5 回合耗尽；第 6-10 次 playerAction 因 AP=0 直接返回，日志仍打印 10 回合，容易误判“调查了 10 轮”。
- mindPalaceSubmit 明确返回 correct（推理与已发现线索矛盾），脚本仍继续调用 accuse。
- win-test 使用：

  ~~~ts
  const murderer = truth.murderer?.identity ?? truth.npcs[0]?.name ?? '核心人物'
  const trick = truth.method?.trick ?? truth.truth
  ~~~

  对 mystery/无凶手形态，truth.murderer 可能不存在，会把第一个 NPC 当作指认对象；同时用整段 truth 充当“手法”，与 JudgmentEngine 的 targetAliases/conclusionAliases 不一定匹配。这是测试脚本对案件形态不敏感的直接风险。

### 4.2 第 2 次（daily，通过）

~~~text
真相: daily | 凌晨三点，老城区面包房第七炉可颂少了一个……
[工具] set_scene_options
[工具] start_game | add_scene_image
[工具] set_options
[开局] AP 5 正文 597字
[回合1] AP 4 线索 2 正文 679字
[回合2] AP 3 线索 2 正文 751字
[回合3] AP 2 线索 2 正文 708字
[回合4] AP 1 线索 4 正文 784字
[回合5] AP 0 线索 5 正文 629字
[推理] 反馈模式 complete | AP 0
[工具] accuse | add_scene_image
[结局] win | 真相大白
~~~

结论：真实模型 win 路径在 daily 形态可打通；mystery 形态本次失败，不能据此判定所有形态均通过或被阻断，但 **win-test 不稳定** 是确定的。

## 五、覆盖矩阵

| 环节 | smoke | win-test #1 | win-test #2 | 结论 |
|---|---|---|---|---|
| 开局 3 场景 | 通过 | 通过 | 通过 | 覆盖 |
| start_game/开局正文 | 通过 | 通过（710字） | 通过（597字） | 覆盖 |
| 玩家行动/AP | 通过（扣减） | 通过（5→0） | 通过（5→0） | 覆盖 |
| 线索/疑点登记 | 部分（smoke 1 回合） | 通过（6 条） | 通过（5 条） | 覆盖 |
| 思维殿堂推理 | 通过 | correct | complete | 覆盖，但分支不同 |
| 最终指控 | 未覆盖 | 调用 accuse，失败 | 调用 accuse，成功 | 一胜一负 |
| 结局 | 未覆盖 | lose/指认失败 | win/真相大白 | 覆盖两态 |
| 浏览器 UI | 未覆盖 | 未覆盖 | 未覆盖 | 本轮为 Node E2E |

## 六、失败/风险清单

### P1-1 win-test 对案件形态不敏感，可能在 mystery/daily 形态误指认

scripts/win-test.ts 固定用“凶手是……”、truth.murderer?.identity ?? truth.npcs[0] 和 truth.method?.trick ?? truth.truth；对无凶手的 mystery/daily，第一个 NPC 不一定是终局目标，truth.truth 也不一定是 conclusionAliases 能匹配的“手法”。第 1 次 mystery 的 correct + lose 与该风险一致。

建议：脚本按 caseType 分支；无凶手时使用 truth.targetAliases[0]/核心当事人，结论使用 truth.conclusionAliases[0] 或 truth.truth 的核心句；或者仅对 murder 运行 win-test，mystery/daily 用独立 walkthrough。

### P1-2 win-test 在失败时仍以 exit 0 结束

第 1 次输出 ❌ 结果: lose，但命令退出码为 0（脚本只在异常时 process.exit(1)）。CI/批处理会把失败当成功。

建议：ending?.result !== 'win' 时 process.exit(1)，并打印 lastJudgment.reason/targetMatched/conclusionMatched/missingEvidenceIds 便于定位。

### P1-3 推理模式 correct 后仍继续 accuse

win-test 不检查 mindPalace.mode；第 1 次 correct 仍发起最终指控。产品上可以允许玩家在 AP 耗尽时“最后机会”指认，但测试应区分“推理完备成功”和“AP 耗尽强制指认”两条路径，否则无法判断失败是推理质量问题还是终局判定问题。

### P2-1 AP 耗尽后的 10 轮循环是假覆盖

AP 在第 5 回合归零，第 6-10 次 playerAction 直接返回；日志仍打印 10 行，实际只执行 5 回合。win-test 的“10 轮深入调查”并不存在。

建议：循环条件加 state.ap > 0 或 phase === 'playing'，并打印实际执行回合数。

### P2-2 opening 阶段工具集合过宽（真实模型观察到）

真实模型在开局返回了：

- 第 1 次：start_game, add_scene_image → set_options → submit_turn
- 第 2 次：start_game, add_clue, add_suspicion, set_options, add_easter_egg, add_scene_image

gameTools 没有 opening 白名单，开局会暴露 submit_turn/旧登记工具/彩蛋工具等。虽然本次开局正文正常，但存在开局阶段被 submit_turn 覆盖正文/选项、或提前写线索的风险。

建议：opening 明确白名单为 start_game, set_options, add_scene_image（按产品需要），并加测试断言。

### P2-3 win-test 没有记录终局判定细节

第 1 次只打印 lose | 指认失败，没有打印 lastJudgment.reason/targetMatched/conclusionMatched/missingEvidenceIds/citedClueIds，无法区分是测试指认文本错、证据缺失还是产品判定 bug。

建议：失败路径输出 judgment 审计字段；这是排查最终指控失败的最小信息。

### P3-1 Build 警告（非阻断）

npm run build 通过，但有以下警告：

- Vite config native loader 不支持目录 index/无扩展名导入（大量 src/engine/tools、src/governance、src/domain 导入）。
- node:fs 在浏览器构建中被外部化（prompt.ts、prompt-loader.ts、tool-schema-registry.ts、llm.ts）。
- 产物 dist/assets/index-*.js 586.07 kB，超过 500 kB 警告阈值。
- new URL("../../logs/prompts/", import.meta.url) 在构建时不存在，运行期解析。

这些不阻断本轮 E2E，但属于后续 Vite 版本/浏览器运行风险。

### P3-2 浏览器 UI 未覆盖

本轮只跑 Node 引擎 smoke/win-test 和静态命令；没有启动 Vite dev server、没有 Playwright/浏览器 UI 操作。开局/行动/推理/指控/结局在 UI 渲染层（Dock 选项、调查板、结局卡）仍需单独 E2E。若要求“E2E”包含 UI，应补浏览器测试。

## 七、复现

~~~powershell
npm run typecheck
npm test
npm run build

$env:LLM_ENDPOINT = 'https://api.deepseek.com/chat/completions'
$env:LLM_MODEL = 'deepseek-chat'
$env:DEEPSEEK_API_KEY = '<从 .env 读取，勿提交>'
npx tsx scripts/smoke.ts
npx tsx scripts/win-test.ts   # 注意：可能 lose 但 exit 0
~~~

## 八、建议

1. 先修 win-test：按 caseType 生成指认文本；失败时 exit 1 并打印 lastJudgment。
2. win-test 增加分支：仅在 mindPalace.mode === 'complete' 时走“推理完备胜利”路径；AP 耗尽则走“最后机会”路径并明确预期。
3. 给 opening 加最小工具白名单，避免 submit_turn 在开局阶段写入正文/选项。
4. 补浏览器 E2E（至少 smoke 的 UI 路径 + 一次完整结局卡）。
5. 真实模型矩阵至少覆盖 daily/mystery/murder 各 1 次；不要把单次 daily 通过当作全形态通过。


## 九、收尾复测：当前工作区被并发改动阻断（P0）

初次静态/单测/真实模型命令执行时，HEAD 为 910e6f1 且工作区干净。收尾时再次检查，发现其他 agent 在测试期间写入了未提交功能文件（收尾首次检查 5 个，随后继续增加；至少包括）：

- src/engine/evidence.ts
- src/engine/state.ts
- src/engine/tools/start-game.ts
- src/engine/tools/submit-turn.ts
- src/engine/types.ts

收尾最后检查时又看到 src/archive.ts、src/domain/checkpoints.ts、src/engine/claim.ts、src/engine/tools/accuse.ts、src/store.ts 等也被改动；说明工作区仍在并发编辑中。

当前工作区复测结果：

| 命令 | 结果 | 说明 |
|---|---|---|
| npm run typecheck | **失败（exit 2）** | src/engine/tools/submit-turn.ts(12,10): Module '../evidence' declares 'buildEvidenceUnlockContext' locally, but it is not exported. |
| npm test | **失败（exit 1）** | pipeline 84 通过后，加载 submit-turn.ts 时 Node ESM 报：The requested module '../evidence' does not provide an export named 'buildEvidenceUnlockContext'。后续套件未执行。 |
| npm run build | **失败（exit 2）** | 同一 TS2459 编译错误；vite build 未开始。 |

原因：src/engine/tools/submit-turn.ts 从 ../evidence 导入 buildEvidenceUnlockContext，但该函数实际位于 src/domain/evidence-registry.ts；src/engine/evidence.ts 只导入/使用了它，没有 re-export。

影响：当前工作区不可构建、不可测试；初次 smoke/win-test 的真实模型结果只对应 910e6f1 快照，不能作为当前工作区的通过证据。必须等该并发改动修复并重新跑完整命令与真实模型 E2E。

建议：修复导入（从 ../domain/evidence-registry 导入，或在 src/engine/evidence.ts 显式 re-export），然后重跑 npm run typecheck、npm test、npm run build、smoke、win-test；在 CI 中把 npm run typecheck 设为提交前门禁，避免未提交/半成品改动进入共享工作区。
