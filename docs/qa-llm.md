# QA-B 真实模型内容 / 真相一致性报告（qa-llm）

- 日期：2026-11-15
- 仓库：mystery-engine
- 基线：61ec743（工作区含其他 QA 并行产物；本报告不修改功能代码）
- 模型：deepseek-chat（OpenAI 兼容，经 `https://api.deepseek.com/chat/completions`；Key 来自本地 `.env`，不写入本报告）
- 约束：收到「立即收尾、停止新增测试」后停止扩展测试矩阵；本报告只记录已执行命令、真实模型样本、失败与边界，不把未完成项伪装成通过。

## 一、结论

**QA-B 未完全通过，当前结果应视为「部分通过 + 有阻塞未覆盖」。**

- 已执行的 1 个真实模型「日常 / 简单」样本在 **truth → sceneDesc → 开场 → 第 1 回合** 上内容一致：案件名一致，开场沿用 truth 的 NPC 与物件，第 1 回合正文与线索登记相互对应，AP 正确从 5 扣到 4，工具只出现 `submit_turn`。
- 但发现 3 个需要处理的问题：
  1. **P1**：现有 `scripts/smoke.ts` 直接 `startGame` 而没有先 `generateTruth`，真实模型会产出「先确认开局 / 邀请我挑选场景」这类元选项，AP 断言失败；这是测试脚本与真实入口（`chooseDifficulty` 必先 `generateTruth`）不一致，不能作为产品通过证据。
  2. **P1**：开场阶段 `gameTools` 没有 opening 白名单，实际向模型暴露了 `submit_turn`、`accuse`、`feedback_mind_palace` 等非开场工具；本次真实样本中模型在 `start_game, add_scene_image → set_options` 之后又调用了 `submit_turn`，存在覆盖开场正文/选项的风险。
  3. **P2**：truth 的 `ev-1` 要求 `requiredScene: "面包房后巷"`，但 sceneDesc、开场正文与第一组选项都没有提到「后巷」，玩家缺少发现该关键证据的入口；同时第 1 回合两条自然证言没有被映射到 truth 的 `ev-2/ev-4`，`evidenceDiscovered` 仍为空。
- 因停止指令，未完成「3 场景 × 3 难度 × 多形态」全矩阵；Graph Artist 本轮未再发起真实模型调用，仅引用既有纯逻辑测试与 Phase 6 历史结果。

## 二、环境与命令

| 命令 | 结果 | 说明 |
|---|---|---|
| `LLM_ENDPOINT=https://api.deepseek.com/chat/completions LLM_MODEL=deepseek-chat DEEPSEEK_API_KEY=<.env> npx tsx scripts/smoke.ts` | **失败** | 场景/开局链路部分通过；AP 断言 `之前 5 → 现在 5` 失败，详见下文。 |
| `npx tsx -`（内联真实模型探针：requestSceneOptions → 选场景 1 → generateTruth('简单') → startGame → 1 次 playerAction） | **通过（单样本）** | 只读探针，未落盘为测试文件；用于内容一致性观察。 |
| `npm run typecheck` | **通过** | 生产 `src` 无类型错误。 |
| `npm test` | **通过：457 通过 / 0 失败** | pipeline 84、edge 60、schema-trace 35、domain 56、graph 5、turn 48、context 53、operator 67、QA 49；其中 turn/QA 覆盖畸形工具与故障注入。 |
| `npm run typecheck:all` | **失败（exit 2）** | 失败来自并行 QA 的未跟踪脚本 `scripts/_qa-ui.ts`（大量隐式 any/参数数量错误），不是 `src` 功能代码；本报告不修改该脚本。此前临时 `scripts/qa-llm.ts` 已按收尾要求删除。 |
| `npm run build` | 未在本轮重跑 | 不把未执行项写成通过；Phase 6 历史记录为通过。 |
| Graph Artist 真实调用 | 未在本轮完成 | 临时多场景 harness 超时被终止；`graph-test.ts` 纯逻辑 5/5 通过；Phase 6 文档记录 deepseek-chat 真实调用曾通过（3 节点/2 边、只引用输入 id）。 |

## 三、真实模型样本（日常 / 简单）

### 3.1 场景

真实 `requestSceneOptions` 返回 3 个场景，类别覆盖日常 / 悬疑 / 犯罪：

| # | 类别 | 场景名 | 场景描述要点 |
|---|---|---|---|
| 1 | 日常 | 深夜面包房 | 凌晨四点老城区面包房；陈姨揉面；常客周先生三天没来取预付整月的无糖吐司；吐司已硬 |
| 2 | 悬疑 | 回声公寓 | 梅雨季旧公寓；林女士称 802 每晚十一点有拖拽声，但 802 空置两个月且钥匙未动 |
| 3 | 犯罪 | 雨夜便利店 | 暴雨夜便利店；湿透男人买烟手抖；留下沾泥银色袖扣；货架上没有该品牌烟 |

本轮只对场景 1「深夜面包房」跑完 truth/开场/第 1 回合；场景 2/3 未跑 truth，不将其写成通过。

### 3.2 Truth（模型生成，daily）

- `caseType`: `daily`
- `caseName`: `深夜面包房`（与所选场景名完全一致）
- `premise`: 从不爽约的周先生连续三天没来取预付的无糖吐司，人也不见踪影。
- `truth`: 周先生并非失踪，而是三天前凌晨在面包房后巷湿台阶滑倒、右脚踝骨裂，被送市三院；他怕麻烦陈姨，让邻居老赵隐瞒；老赵嘴笨只说了「这两天有事」，还记错取吐司的日子。
- `npcs`: 陈姨（面包房店主）、老赵（邻居、退休工人）、周明远（周先生，常客）。
- `keyEvidence`: 5 条（后巷台阶水痕、老赵含糊证言、市三院骨科缴费单、陈姨回忆右脚旧伤、串联推理）。
- `redHerrings`: 1 条（硬掉的吐司、老赵含糊其辞与护口袋）。
- `timeline`: 3 阶段（初探 / 深查 / 解谜）。

### 3.3 开场与第 1 回合

- 开场正文（约 700 字）：陈姨在面包房揉面，主动说出周先生「每天六点出头就来」「三天前脸色发白、扶着门框、右脚老毛病」「那天老赵陪着来、帮他拎面包」；正文没有元信息/选项列表。
- 第一组选项：4 个 in-game 行动（追问陈姨 / 查看吐司与操作台 / 去隔壁楼找老赵 / 拿地址且 cost=0），不是元选项。
- 玩家选择「追问陈姨：那天老赵陪着来，两人有没有说什么、表情怎么样」。
- 第 1 回合：只调用 `submit_turn`；正文写陈姨复述老赵「你慢点走」「面包我给你拎着」「回去我给你熬点粥」以及老赵半句被打断的「这哪是老毛病，你这不是……」；AP 5 → 4；线索 2 条；疑点 1 条。

## 四、一致性地表

| 检查项 | 观察 | 结论 |
|---|---|---|
| truth.caseName = 选中场景名 | 深夜面包房 = 深夜面包房 | 通过 |
| sceneDesc → 开场 | 面包房、陈姨、周先生、无糖吐司、预付整月均出现；开场未出现与 sceneDesc 冲突的新地点/新人物 | 通过 |
| truth NPC → 开场 | 陈姨、老赵出现；周明远以「周先生」称呼（truth 的 NPC 身份即「常客周先生」，属可接受别名） | 通过 |
| truth NPC → 第 1 回合 | 陈姨、老赵、周先生均延续；无新命名 NPC 抢戏 | 通过 |
| truth 物件 → 开场/回合 | 吐司、烤箱、面包胚、右脚旧伤出现；truth 的「后巷台阶」未在开场或第一组选项出现 | **部分失败（见 P2）** |
| 开场正文 → 第一组选项 | 选项对应正文中的陈姨、吐司、老赵，无选项列表混入正文 | 通过 |
| 回合正文 → 线索登记 | 2 条线索分别对应「脸色发白/右脚旧伤」与「老赵陪同」；正文与线索一致 | 通过 |
| AP | 5 → 4（选项 cost=1） | 通过 |
| 工具边界 | 第 1 回合仅 `submit_turn`；开场出现 `start_game, add_scene_image → set_options → submit_turn` | 开场工具有越界风险（见 P1） |
| 证据发现 | 第 1 回合后 `evidenceDiscovered=[]`；第 1 回合两条自然证言未映射到 `ev-2/ev-4` | **失败（见 P2）** |
| truth → 开场是否泄露谜底 | 开场只给现象/人物/早期异常，没有直接说出「住院/骨裂」结论 | 通过（单样本） |

## 五、发现与建议

### P1-1：smoke 命令已过时，不能作为真实模型通关证据

`scripts/smoke.ts` 在 `startGame` 前没有 `generateTruth`，因此 `state.caseTruth` 为空；真实模型在缺少导演备忘录时把「开局」理解成「请玩家挑场景」，生成了：

> A.先确认开局：邀请我挑选场景（日常/悬疑/犯罪三类各一）  
> B.直接开始：由你设定一个现代都市小场景，我扮演侦探主角  
> C.我来提供案件设定……

随后 `first?.text` 是上述元选项，`autoChargeAp` 匹配不到实际行动，AP 保持 5/5，命令以 1 项失败退出。

- 这是测试脚本与真实入口不一致，不是 `chooseDifficulty` 产品路径的回归；真实入口会先 `generateTruth`（`store.chooseDifficulty`）。
- 建议：把 smoke 改为使用 `scripts/_shared.setup`（requestSceneOptions → 选场景 → generateTruth → startGame），或直接标记 smoke 为旧脚本并改用 `win-test`/专项 QA；同时给 `startGame` 增加「无 caseTruth 时拒绝/警告」的守卫，避免 API 误用。

### P1-2：opening 阶段没有工具白名单，真实模型在开局调用了 submit_turn

当前 `game.ts` 的 `gameTools` 只有 `turn/reasoning/accuse/scene_generate` 白名单；`opening` 落到 `GAME_TOOLS` 全量（除 truthOnly），因此开局暴露 `submit_turn`、`accuse`、`feedback_mind_palace` 等。本次真实回调顺序：

```text
OPEN TOOLS start_game,add_scene_image
OPEN TOOLS set_options
OPEN TOOLS submit_turn
```

开场正文与 4 个选项最终仍正常，但 `submit_turn` 在 opening 阶段会写入 body/options，存在覆盖开场正文或把「开局」当成普通回合提交的风险。

- 建议：为 `opening` 明确白名单 `['start_game','set_options','add_scene_image']`（或按实际需要的最小集合）；补充真实模型/注入测试，断言 opening 不出现 `submit_turn/accuse`。

### P2-1：truth 新增了 sceneDesc 未锚定的「后巷」，关键证据缺少发现入口

truth 的 `ev-1`：

```text
后巷通往面包房后门的三级台阶上有一道未干的暗色水痕……
unlock.requiredScene = "面包房后巷"
```

但 sceneDesc 只写「凌晨四点的老城区面包房 / 操作台 / 吐司」；开场正文与第一组选项没有出现「后巷」；第一组选项是追问陈姨、查看吐司、找老赵、要地址。玩家没有自然入口进入「面包房后巷」，而 `ev-1` 又是 truth 的关键证据之一。这与「truth 必须严格贴合 sceneDesc」的协议冲突（truth 增加了场景描述未提供的地点）。

- 建议：truth 生成的 `unlock.requiredScene` 必须限定在 sceneDesc/开场已出现的地点，或开场必须明确给出「后巷」入口/选项；QA 增加「truth 解锁场景 ⊆ sceneDesc/开场地点」检查。

### P2-2：自然证言没有被映射到关键证据，evidenceDiscovered 为空

第 1 回合两条线索：

1. 「三天前周先生来取面包时脸色发白、扶着门框站了很久，说右脚老毛病犯了，走得比平时慢」
2. 「三天前周先生不是一个人来的，隔壁楼退休工人老赵陪着，还帮他拎了面包」

用当前 `evidenceTextSimilarity` 对比 truth 的 `ev-2` 与 `ev-4`：

| 候选 | 相似度 |
|---|---:|
| ev-2 label（老赵含糊其辞/护口袋） | 0.13 |
| ev-2 alias「老赵支支吾吾」 | 0.20 |
| ev-2 alias「老赵护口袋」 | 0.25 |
| ev-4 label（陈姨回忆右脚旧伤/怕欠人情） | 0.10 |
| ev-4 alias「右脚旧伤」 | 0.00 |

均低于 `matchEvidenceForText` 的 0.62 阈值，所以 `evidenceDiscovered=[]`。后续玩家即使围绕「老赵陪同」「右脚旧伤」调查，也可能一直无法把关键证据登记进 Registry，进而无法满足 `requiredEvidenceIds` 的终局判定。

- 建议：为 keyEvidence 增加覆盖自然表述的 aliases（如「老赵陪着」「老赵陪同」「右脚旧伤」「扶门框」）；或在 `submit_turn` 线索登记时把正文证据句与 keyEvidence 做更宽的归一化/包含匹配；补充真实模型自然措辞回归。

### P2-3：真实模型内容一致性的样本覆盖不足

- 本轮真实样本只有 1 个（daily / 简单 / 深夜面包房）。
- `requestSceneOptions` 已生成 3 类场景，但场景 2（悬疑）与场景 3（犯罪）未跑 truth/开场/回合；`murder`/困难/误导强度未验证。
- Graph Artist 未在本轮重新真实调用；仅 `graph-test` 5/5 与 Phase 6 历史记录。
- 由于停止新增测试，不能把「不同场景/难度/形态全部通过」写入结论；需要后续补跑 QA-B 矩阵。

## 六、畸形工具与 Graph Artist

### 6.1 畸形工具（已有确定性覆盖，全部通过）

`npm test` 中与本任务相关的既有套件：

- `scripts/turn-test.ts` 48/48：网络失败回滚、重复 submit 幂等、无效 links 原子回滚、非法工具参数不写状态、AI 结果与 JudgmentEngine 分歧等。
- `scripts/qa-failure-test.ts` 49/49（QA-D）：超时/4xx/网络失败回滚、坏 SSE JSON、坏工具参数、部分提交、日志失败、档案/持久化边界。
- `scripts/graph-test.ts` 5/5：合法 JSON 解析、未知 clue id 拒绝、未知边过滤、fallback 保留节点/关系。

本轮真实模型样本未观察到 malformed tool JSON；上述为注入/既有测试结论，不等同于「真实模型不会产生畸形参数」。

### 6.2 Graph Artist

- 纯逻辑：`parseClueGraph` 只接受输入中存在的 clue id，未知节点/边会被过滤；`fallbackClueGraph` 保留全部节点与已有关系。
- 真实模型：本轮未重新调用；Phase 6 文档记录 deepseek-chat 专项曾通过（3 个输入线索 → 3 节点 / 2 边，只引用输入 id，无编造）。本轮不将其重复计为通过。
- 建议：补跑真实 Graph Artist 至少 2 组（2 条/5 条线索），断言 nodes ⊆ 输入 id、edges ⊆ 输入 id、relation ∈ 枚举；并覆盖模型返回非 JSON 时的 fallback。

## 七、失败与边界清单

| ID | 级别 | 状态 | 说明 |
|---|---|---|---|
| QA-B-01 | P1 | 失败（测试命令） | `npx tsx scripts/smoke.ts`：无 generateTruth → 元选项 → AP 断言 5→5 失败；非产品真实入口。 |
| QA-B-02 | P1 | 风险（真实样本观察到） | opening 阶段暴露 `submit_turn`，模型在开局调用；需白名单。 |
| QA-B-03 | P2 | 失败（真实样本） | truth `requiredScene=面包房后巷` 未在 sceneDesc/开场/首组选项出现，关键证据入口缺失。 |
| QA-B-04 | P2 | 失败（真实样本） | 自然证言与 `ev-2/ev-4` 相似度 0.00-0.25 < 0.62，`evidenceDiscovered=[]`，关键证据无法登记。 |
| QA-B-05 | P2 | 部分通过 | 仅 1 个 daily/简单真实样本；悬疑/犯罪/murder/困难未跑。 |
| QA-B-06 | P2 | 未复跑 | Graph Artist 真实调用未在本轮执行；纯逻辑 5/5、Phase 6 历史通过。 |
| QA-B-07 | P3 | 工具链噪音 | `npm run typecheck:all` 因 `scripts/_qa-ui.ts`（其他 QA 产物）失败；`npm run typecheck` 通过，产品 src 未见类型错误。 |
| QA-B-08 | P3 | 未重跑 | `npm run build` 本轮未执行；不将历史 Phase 6 结果当作本轮通过。 |

## 八、复现方式

```powershell
# 真实模型 smoke（会失败，见 QA-B-01）
$env:LLM_ENDPOINT = 'https://api.deepseek.com/chat/completions'
$env:LLM_MODEL = 'deepseek-chat'
$env:DEEPSEEK_API_KEY = '<从 .env 读取，勿提交>'
npx tsx scripts/smoke.ts

# 既有确定性套件（含畸形工具/Graph 解析/回滚）
npm test

# 生产类型检查
npm run typecheck
```

真实内容单样本探针（不落盘）：`newSession → requestSceneOptions → 选场景 1 → generateTruth('简单') → startGame → playerAction(第一组 action 选项)`；报告中的 truth/开场/第 1 回合数据来自该探针。

## 九、建议优先级

1. 修 QA 脚本：smoke 先 `generateTruth`，或标记为旧脚本；避免把「测试脚本错误」误判为游戏失败。
2. 补 opening 工具白名单，禁止 `submit_turn/accuse/feedback_mind_palace` 在开局出现。
3. 修 truth/证据可发现性：解锁场景必须来自 sceneDesc/开场；keyEvidence aliases 覆盖自然证言；补真实模型自然措辞回归。
4. 补跑 QA-B 矩阵：3 场景 × 简单/标准/困难，至少覆盖 daily/mystery/murder 各 1 例；Graph Artist 真实调用 2 组；再把结果升级为「通过」。
5. 清理并行 QA 的未跟踪脚本或把 scratch 移出 `tsconfig.scripts.json`，恢复 `npm run typecheck:all` 可执行。
