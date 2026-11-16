# 最终指控真实模型 E2E 签收（qa-e2e-final-signoff）

- 日期：2026-11-16
- 基线：master（本文件同批次提交）
- 目标：真实模型跑通 win / lose 两条最终指控路径，并签收
- 结论：**未签收（真实链路已跑通，但 E2E 行动策略未解锁全部核心证据；DeepSeek 账户 402 为历史记录）**

## 1. 本轮已完成的代码修复

| 缺陷 | 修复 | 验证 |
|---|---|---|
| E2E-FINAL-02 reason 与 verdict 矛盾 | judgeClaim 的 reason 由结构化 floor / requiredMissing 合成 | scripts/claim-test.ts 27 通过 |
| E2E-FINAL-03 pending 路径 missingEvidenceIds 丢失 | accuse pending 路径按 requiredEvidenceIds + evidenceDiscovered 差集计算 | scripts/claim-test.ts 27 通过 |
| LC-12 judgeClaim 未进入 Run/Trace | judgeClaim 的 chatCompletion 传 runId/turn | claim-test 断言 runId/turn |
| floor=0 被抬到 1 | resolveEvidenceFloor 保留 0 | claim-test 覆盖 |
| E2E 脚本无断言、失败也写通过 | win 提交裁决前断言 review.success===true；lose 断言 false；校验 missingEvidenceIds 差集与 reason 一致性 | 脚本静态/失败路径已验证 |

## 2. 真实模型复跑记录

命令：

    cd C:\Users\Administrator\Desktop\游戏记录\mystery-engine
    npx tsx scripts/e2e-final-engine.ts win

结果文件：logs/e2e-final/engine-win.json

    {
      "mode": "win",
      "model": "deepseek-chat",
      "assertions": [],
      "assertionsPassed": false,
      "error": "LLM 请求失败 (402): Insufficient Balance (request_id: 13304e02-f122-4eb2-8260-0033816b57de)"
    }

- 失败发生在 requestSceneOptions 的第一个 LLM 请求，未进入真相/回合/判定。
- 不是代码断言失败，也不是模型输出问题；是本机 .env 中 DeepSeek 账户余额不足。
- lose 模式未运行：同一 Key 第一个请求即 402，继续跑没有意义。
- 2026-11-16 09:14 第二次复跑仍为 402（request_id f7767f72-a480-4c9d-b2fe-86e2b7213036），余额未恢复。
- 2026-11-16 09:40 第三次复跑仍为 402（request_id 394f811e-93ab-417b-91db-012adc45abc7）；若账户已充值，请确认项目根目录 `.env` 的 `DEEPSEEK_API_KEY` 就是已充值账户的 Key。
- 2026-11-16 10:15 改用本机 wb2api（`http://127.0.0.1:7863/v1`，`cn:deepseek-v4.1-flash`）跑 win：真实完成场景/真相/6 回合/推理/final-call/judgeClaim，但测试行动未发现 `ev-home`，review.success=false（缺少核心证据 `ev-home`），脚本断言失败。判定链路正常，失败原因是 E2E 行动策略未覆盖该证据，不是判定 bug。
- 2026-11-16 10:25 再次用 wb2api 跑 win（E2E_MAX_TURNS=8）：真实完成 8 回合，但只发现 `ev-shirt`/`ev-dajie`，未解锁 required `ev-machine`/`ev-record`，AP 未归零，脚本以「行动轮数超过 8」失败。两次都说明模型/测试行动没有稳定点亮核心证据；需要按 accessPaths/minimalSolutionPath 设计定向行动，或由产品侧加强 unlockedEvidenceIds 引导。

## 3. 为什么不能签收

签收标准是「真实模型 win + lose 均符合预期」。本轮验证到：

- 静态门禁：npm run typecheck:all、npm test、npm run build 全通过；
- 判定审计单测：reason / missingEvidenceIds / floor=0 / runId-turn 全部通过；
- 真实模型：DeepSeek 官方 Key 402；改用本机 wb2api 后真实链路跑通到 final-call/judgeClaim，但 E2E 行动策略未解锁全部 required 证据，断言失败。

因此 **不写「签收通过」**，也不伪造 win/lose 报告。

## 4. 解除阻断后的复跑命令

充值或换一个可用的 OpenAI 兼容端点后：

    # 方式 A：继续用 .env 的 DEEPSEEK_API_KEY
    npx tsx scripts/e2e-final-engine.ts win
    npx tsx scripts/e2e-final-engine.ts lose

    # 方式 B：临时换端点/Key（不写入仓库）
    $env:LLM_ENDPOINT="https://your-endpoint/v1/chat/completions"
    $env:LLM_MODEL="your-model"
    $env:LLM_API_KEY="sk-..."
    npx tsx scripts/e2e-final-engine.ts win
    npx tsx scripts/e2e-final-engine.ts lose

预期：

- win：review.success===true，ending.result===win，lastJudgment.missingEvidenceIds 为空，reason 不以「未达到最低证据门槛/缺少核心证据」开头；
- lose：review.success===false，ending.result===lose，reason 与 success 不矛盾；
- 两条命令退出码 0，logs/e2e-final/engine-{win,lose}.json 的 assertionsPassed=true。

完成后把本文件结论改为「签收通过」，并附两条运行的时间/模型/关键 judgment JSON。
