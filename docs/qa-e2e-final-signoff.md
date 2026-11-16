# 最终指控真实模型 E2E 签收（qa-e2e-final-signoff）

- 日期：2026-11-16
- 基线：master（`05392b9` 之后的终局修复提交）
- 目标：真实模型跑通 win / lose 两条最终指控路径，并签收
- 结论：**历史基线签收通过（终局链路）**；2026-11-16 15:xx 数据层/flow 重构后的复测见第 5 节。lose 已复测通过；win 当前未复签，原因是真实模型未稳定登记 required 证据，不是终局结构失败。AP 经济/长时间自然耗尽不是本轮验收目标（由单测覆盖）

## 1. 签收记录

### win 路径

- 时间：2026-11-16 11:10（Asia/Shanghai）
- 模型：wb2api `cn:deepseek-v4.1-flash`（`http://127.0.0.1:7863/v1`）
- 结果文件：`logs/e2e-final/engine-win.json`
- 断言：**13/13 通过**
- 关键链路：场景 → 真相 → 5 回合 → 推理 → final-call → judgeClaim → accuseWithClaim
- 关键证据：required 全部发现，`missingEvidenceIds=[]`
- `ending.result = win`，`ending.title = 真相大白`
- `judgeClaim`：targetMatched / conclusionMatched / evidenceMatched 全部 true
- `lastJudgment.decidedBy = ai-judge`，`evidenceFloorMet = true`

### lose 路径

- 时间：2026-11-16 11:24（Asia/Shanghai）
- 模型：wb2api `cn:deepseek-v4.1-flash`
- 结果文件：`logs/e2e-final/engine-lose.json`
- 断言：**13/13 通过**
- 关键链路：场景 → 真相 → 3 回合 → 推理 → final-call → judgeClaim → accuseWithClaim
- `judgeClaim`：success=false，`reason=已发现证据 0/2，未达到最低证据门槛`
- `ending.result = lose`，`ending.title = 指认失败`
- `lastJudgment.missingEvidenceIds` 与 required 差集一致，reason 与 success 不矛盾

## 2. 验收方式

为了验证「最终指控」而不是 AP 经济，本轮使用 `E2E_FORCE_FINAL=1`：

- win：在 required 证据全部发现后把剩余 AP 置 0，进入 final-call；
- lose：第 2 回合后置 0，进入 final-call；
- 场景/真相/回合/推理/judgeClaim/accuseWithClaim 全部走真实模型；
- 没有 mock 判定、没有伪造 review/ending。

复现命令（Key 不写入仓库）：

    $env:LLM_ENDPOINT="http://127.0.0.1:7863/v1/chat/completions"
    $env:LLM_MODEL="cn:deepseek-v4.1-flash"
    $env:LLM_API_KEY="<wb2api key>"
    $env:E2E_FORCE_FINAL="1"
    $env:E2E_MAX_TURNS="8"
    npx tsx scripts/e2e-final-engine.ts win
    npx tsx scripts/e2e-final-engine.ts lose

不做 `E2E_FORCE_FINAL` 时，完整 AP 自然耗尽仍可能因模型 `awardAp` 退款而拖长；这是 AP 经济/模型行为问题，单测已覆盖扣费/终局守卫，不阻塞本次终局签收。

## 3. 本轮代码修复

| 缺陷 | 修复 | 验证 |
|---|---|---|
| E2E-FINAL-02 reason 与 verdict 矛盾 | judgeClaim reason 由 floor / requiredMissing 合成 | claim-test 27 通过 |
| E2E-FINAL-03 missingEvidenceIds 丢失 | accuse pending 路径按 required + discovered 差集计算 | claim-test 27 通过 |
| LC-12 judgeClaim 未进 Run/Trace | judgeClaim 传 runId/turn | claim-test 断言 |
| floor=0 被抬到 1 | resolveEvidenceFloor 保留 0 | claim-test 覆盖 |
| 模型不登记核心证据 | NarratorView 暴露证据 ID；回合注入「可发现证据菜单」；ACTION_PROTOCOL 要求 unlockedEvidenceIds；save_case_outline 清理冲突 alias | evidence-turn 8 通过 / access-paths 37 通过 |
| judge 输出被 max_tokens 截断 | judgeClaim 不再写死 900/4096；未配置时省略 `max_tokens`，使用厂商默认值 | win/lose 真实运行 |

## 5. 2026-11-16 重构后复测（重要）

数据层 RunJournal / stateJournal / flow 重构后，用同一 wb2api 模型重新跑终局：

- **lose：13/13 通过**（16:11，`logs/e2e-final/engine-lose.json`）
- **win：未通过复签**
  - 第一次：required 缺 `ev-2`，`review.success=false`
  - 第二次：required 缺 `ev-4`，AP 自然耗尽后 `final-call`，`review.success=false`
  - 第三次：加 `E2E_AP_OVERRIDE=20` 后仍长时间未登记 required 证据，手动终止
- 失败点不是 `judgeClaim`/`accuseWithClaim`/归档，而是**真实模型没有稳定把发现的物证写入 `submit_turn.unlockedEvidenceIds`**，导致 evidence floor 不满足。
- 因此当前不能沿用旧的「win/lose 均已签收」结论；需要先修证据发现稳定性，再重跑 win。

复测辅助开关（仅测试，不是产品逻辑）：

    $env:E2E_AP_OVERRIDE="20"   # 给 E2E 更多行动点,验证终局结构
    $env:E2E_MAX_TURNS="40"

下一步 P1：

1. 定位模型为何在明确调查 ev-4/ev-2 的行动下仍不调用 `unlockedEvidenceIds`；
2. 强化 `ACTION_PROTOCOL` / 可发现证据菜单 / 回合后校验（未登记时提示模型补登）；
3. 重跑 win，直到 required 全部发现且 `review.success=true`。

## 4. 历史记录（非当前状态）

- 2026-11-16 早间 DeepSeek 官方 Key 三次 402 Insufficient Balance；已改用本机 wb2api，不再依赖该 Key。
- 2026-11-16 10:15 / 10:25 wb2api 早期 win 失败：E2E 行动未发现全部 required 证据；已通过证据菜单/ID 暴露/别名清理修复。
