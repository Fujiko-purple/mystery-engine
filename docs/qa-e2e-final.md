# 最终 E2E 专项报告（qa-e2e-final）

> 2026-11-16 复测：E2E-FINAL-02/03 已修复并有单测；真实模型复跑被 402 Insufficient Balance 阻断，**未签收**。详见 docs/qa-e2e-final-signoff.md。

- 日期：2026-11-16
- 仓库：mystery-engine
- 基线：271315c（测试开始时工作区无功能代码改动）
- 环境：Windows / Node v22.23.2 / npm 10.9.8
- 模型：deepseek-chat（OpenAI 兼容，https://api.deepseek.com/chat/completions；Key 来自本地 .env，未写入本报告）
- 性质：只读测试；未修改 src/ 功能代码。新增 scripts/e2e-final-engine.ts 作为引擎路径可复现脚本。

## 一、结论

**未通过最终 E2E 出口标准。发现 1 个阻断浏览器流程的 P0/P1 缺陷、2 个终局判定数据缺陷；本轮只完成引擎路径的真实模型运行，浏览器路径未执行。**

- 基础静态命令全部通过：typecheck、npm test（487/0）、build。
- 引擎路径真实模型运行完成到 AP=0 → final-call → 整理主张 → 提交裁决，但**预期 win 实际 lose**。
- 失败点在终局判定与 UI 路由，不是模型调用本身：第 5 回合成功进入 final-call，judgeClaim 正常返回。
- 浏览器路径未执行：App.tsx 的 inGame 判定不含 final-call，AP=0 后 v2/经典主界面都不会挂载，无法通过 UI 进入「推理 / 指控」。

## 二、执行记录

| 命令 | 退出码 | 结果 |
|---|---:|---|
| npm run typecheck | 0 | 通过 |
| npm test | 0 | 487 通过 / 0 失败（13 个套件：84 / 62 / 35 / 56 / 5 / 48 / 53 / 67 / 49 / 7 / 6 / 10 / 5） |
| npm run build | 0 | 通过；Vite 原配置扩展名/包体积警告，无构建错误 |
| npx tsx scripts/e2e-final-engine.ts win | **1** | 真实模型；预期 win，实际 lose（详见第三节） |
| 浏览器路径（真实模型） | 未运行 | 被 final-call 路由缺陷阻断，且按本轮收尾要求停止扩展测试 |

模型调用参数来自 .env；脚本内部设置 LLM_ENDPOINT=https://api.deepseek.com/chat/completions、LLM_MODEL=deepseek-chat，Key 使用 DEEPSEEK_API_KEY。

## 三、引擎路径详情（真实模型）

### 3.1 时间线

| 阶段 | 时间/耗时 | 结果 |
|---|---|---:|
| requestSceneOptions | 16:09:44 → 16:09:48（约 4s） | 场景：日常 / 深夜拉面馆的第七碗 |
| generateTruth | 16:09:48 → 16:10:03（约 15s） | mystery；keyEvidence=6；minEvidenceFloor=3；requiredEvidenceIds=[ev-1, ev-3, ev-5] |
| startGame | 16:10:03 → 16:10:10（约 7s） | phase=playing；AP=5；clues=1；正文 532 字 |
| 回合 1-5 | 16:10:10 → 16:11:17（约 67s） | AP 5→0；clues 1→3；第 5 回合进入 final-call |
| 推理 | 16:10:50 → 16:10:58（约 8s） | mode=guide；反馈 313 字 |
| judgeClaim（整理主张） | 16:11:17 → 16:11:20（约 2.6s） | AI 判定返回，但 success=false |
| accuseWithClaim（提交裁决） | 16:11:20 → 16:11:31（约 11s） | ending=lose / 指认失败 |

### 3.2 回合状态

| 回合 | 行动 | AP | 线索 | 工具调用 |
|---:|---|---:|---:|---|
| 1 | 自由行动：检查现场痕迹 | 5→4 | 1 | submit_turn |
| 2 | 自由行动：询问关键人物 | 4→3 | 1 | — |
| 3 | 自由行动：检查门窗锁具 | 3→2 | 3 | — |
| 4 | 自由行动：查看记录/信件/账本 | 2→1 | 3 | feedback_mind_palace |
| 5 | 自由行动：再次盘问最可疑的人 | 1→0 | 3 | submit_turn、accuse、add_scene_image |

第 5 回合后：

~~~text
phase=final-call
ap=0
accuseAvailable=true
mindPalace.mode=guide
~~~

说明：accuse 出现在普通回合的工具调用列表中，但本回合结束后 phase 仍为 final-call；该工具调用是否被 submit_turn 事务拒绝/忽略需要后续 trace 复核，属于待确认风险，不单独判定为已复现缺陷。

### 3.3 最终指控（整理主张）

玩家主张：

~~~text
我认为佐野稔就是本案的真相。结论：第七碗是给佐野稔的告别。我引用的已发现线索：……
~~~

judgeClaim 返回：

~~~json
{
  "targetText": "佐野稔",
  "conclusionText": "第七碗是给佐野稔的告别",
  "citedEvidenceIds": ["ev-3", "ev-5"],
  "targetMatched": true,
  "conclusionMatched": true,
  "evidenceMatched": false,
  "success": false,
  "decidedBy": "ai-judge",
  "reason": "指控成立。你正确指认了佐野稔，并还原了「第七碗」的性质……目标、结论与证据三项均满足。"
}
~~~

提交裁决后：

~~~json
{
  "ending": { "result": "lose", "title": "指认失败" },
  "lastJudgment": {
    "targetMatched": true,
    "conclusionMatched": true,
    "evidenceMatched": false,
    "missingEvidenceIds": [],
    "citedClueIds": ["ev-3", "ev-5"],
    "reason": "未发现足够证据,不能成立指控",
    "decidedBy": "ai-judge"
  },
  "keyCluesFound": 0,
  "cluesFound": 3
}
~~~

## 四、失败与缺陷清单

### P0/P1：final-call 阶段不渲染主界面（阻断浏览器 E2E）

- ID：E2E-FINAL-01
- 位置：src/App.tsx:32
- 代码：

~~~ts
const inGame = state.phase === 'playing' || state.phase === 'ended'
~~~

- 现象：src/engine/types.ts 新增了 final-call 阶段；src/engine/state.ts 在 AP=0 时把 phase 设为 final-call。但 App 只对 playing/ended 渲染 GameShell / MainPlay。
- 影响：玩家耗尽 AP 后，HUD 可能仍在（layout.tsx 的 inGame 含 final-call），但主界面消失，无法进入「推理 / 指控」，也就无法完成本任务要求的 AP=0 → 整理主张 → 确认卡 → 提交裁决 浏览器路径。
- 证据：静态代码；本轮未浏览器复现（收尾要求停止扩展测试）。
- 建议修复（未修改）：把 final-call 加入 App 的 inGame，并确认 v2/经典两个壳都渲染 final-call。

### P1：judgeClaim 的 reason 与结构化 verdict 矛盾

- ID：E2E-FINAL-02
- 位置：src/engine/claim.ts:88-94
- 代码逻辑：

~~~ts
const evidenceMatched = args.evidenceMatched === true && evidenceFloorOk
const success = args.verdict === 'win' && targetMatched && conclusionMatched && evidenceMatched
reason: String(args.reason ?? (success ? '指控成立' : '指控不成立'))
~~~

- 现象：真实运行中 AI 的 reason 明确写「目标、结论与证据三项均满足」「指控成立」，但 evidenceFloorOk 因实际发现的证据数不足 3 条而 false，导致 evidenceMatched=false、success=false。
- 影响：确认卡/数据层可能展示「指控成立」的理由，提交后却判 lose；玩家无法理解失败原因，测试也无法从 reason 判断。
- 建议：最终 reason 由结构化字段合成；当 evidenceFloorOk=false 时覆盖 AI reason，明确写「已发现证据 2/3，未达到最低证据门槛」。未修改代码。

### P1：lastJudgment.missingEvidenceIds 丢失缺失证据

- ID：E2E-FINAL-03
- 位置：src/engine/tools/accuse.ts 的 missingEvidenceIds: pending ? [] : judgment?.missingEvidenceIds ?? []
- 现象：真相要求 ev-1/ev-3/ev-5；实际只发现 ev-3/ev-5；lastJudgment.missingEvidenceIds 返回 []，同时 evidenceMatched=false。
- 影响：终局审计无法指出缺少哪条核心证据；与「未发现足够证据」的 reason 自相矛盾。
- 建议：pending（AI judge）路径也应从证据注册表/requiredEvidenceIds 计算 missingEvidenceIds，而不是硬编码空数组。未修改代码。

### P2：默认 5 AP 下证据量不足以稳定满足 minEvidenceFloor

- 现象：本轮 5 次行动仅发现 3 条线索、2 个不同 evidenceId（ev-3、ev-5），minEvidenceFloor=3，requiredEvidenceIds 还要求 ev-1；keyCluesFound=0。
- 影响：即使玩家指认对象和结论都正确，也因证据门槛失败；win 路径在标准难度/普通行动选择下不稳定。
- 归因：可能是本轮行动策略偏泛（未针对关键证据），也可能是难度参数/证据披露节奏偏紧；需要下一轮用「按场景/线索定向行动」的脚本或调低 floor 复测，不能据此直接判定产品 bug。

### P2：普通回合工具列表出现 accuse（待复核）

- 现象：第 5 回合 tools=[submit_turn,accuse,add_scene_image]，但阶段仍为 final-call，未被提前结束。
- 影响：若 accuse 在普通回合被实际执行，会绕过玩家主动指控/确认卡；若被 submit_turn 事务拒绝，则只是日志噪音。需要 trace 或工具执行结果确认。
- 建议：核对 submit_turn 内嵌工具白名单与 accuse 的 phase 守卫；本轮未修改代码。

## 五、浏览器路径（未执行）与保留截图

### 5.1 未执行原因

按本轮收尾要求停止扩展测试；同时 E2E-FINAL-01 是浏览器路径的硬阻断：AP=0 后 final-call 阶段 App 不渲染主界面，无法点击「推理 / 指控」页签、整理主张、确认卡、提交裁决。因此本轮没有新的浏览器 E2E 截图，也没有伪造 UI 通过结论。

### 5.2 保留的已有截图/报告

本轮未删除任何既有产物；以下为工作区中已有、可供后续对照的截图：

- screenshots/qa-ui2/desktop-dark.png — 夜间主界面
- screenshots/qa-ui2/desktop-light.png — 日间主题（已知对比度问题）
- screenshots/qa-ui2/desktop-case-timeline.png — 案件版本面板
- screenshots/qa-ui2/desktop-story-scroll.png — v2 故事流滚动
- screenshots/e2e-branch.png — 分支相关旧截图
- screenshots/e2e-light.png — 日间相关旧截图

已有报告：docs/qa-e2e.md（上一轮引擎 E2E）、docs/qa-ui-e2e.md（UI 验收）。

## 六、复现命令

~~~powershell
cd C:\Users\Administrator\Desktop\游戏记录\mystery-engine

# 基础门禁
npm run typecheck
npm test
npm run build

# 引擎路径（脚本自动读取 .env；不输出 Key）
npx tsx scripts/e2e-final-engine.ts win
npx tsx scripts/e2e-final-engine.ts lose   # 本轮未执行
~~~

引擎路径结果文件：logs/e2e-final/engine-win.json（包含完整回合、claim review、ending、lastJudgment）。

浏览器路径（修复 E2E-FINAL-01 后）：

1. npm run dev
2. 打开游戏，HUD 确认使用 v2 调查板；完成开局并执行 5 次普通行动直到 AP=0
3. 在底部 Dock 点击「推理 / 指控」→「我现在就要最终指控」→ 输入主张 →「整理主张」→ 核对确认卡 →「提交裁决」
4. 分别验证 win / lose 两个案子；打开 HUD「案件版本」验证快照、分支、切换、刷新后持久化

## 七、结论与后续

- 不能判定最终 E2E 通过：引擎路径真实模型跑到终局但 win 未成立；浏览器路径被 final-call 路由缺陷阻断。
- 优先修 E2E-FINAL-01（final-call 主界面），否则任何 AP=0 的 UI 验收都无法进行。
- 其次修 E2E-FINAL-02/03（reason 与 missingEvidenceIds 的终局审计一致性）。
- 证据数量问题（P2）需要用定向行动脚本复测，确认是测试策略还是难度/证据门槛参数问题。
- 本轮未修改功能代码；新增文件仅 scripts/e2e-final-engine.ts 与本报告。
