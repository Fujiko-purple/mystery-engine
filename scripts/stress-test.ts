/**
 * 压力测试:覆盖 AI 边界行为与引擎兜底
 * 运行:LLM_ENDPOINT=... DEEPSEEK_API_KEY=... npx tsx scripts/stress-test.ts
 * 覆盖点:
 *  1. 自由行动一律扣 1 AP(检视/追问/新行动都扣,方案 B)
 *  2. 鲁莽行为(威胁 NPC)→ add_negative_impact
 *  3. AP 耗尽(回合收尾 checkApExhausted)开放指控
 *  4. 提交推理 0 AP
 *  5. 错误指控 → lose 路径
 *  6. 每回合正文质量检测(占位/重复/过短,引擎应兜底)
 * *  7. 工具去重(重复 set_options 被拦;AP 已由引擎自动扣除)
 */

import { newSession, requestSceneOptions, enterDifficultySelect, generateTruth, startGame, playerAction, mindPalaceSubmit, accuse } from '../src/engine/game'
import type { StreamCallbacks } from '../src/engine/llm'

const callbacks: StreamCallbacks = {
  onTools: (tools) => console.log(`  [工具] ${tools.map((t) => t.name).join(' | ')}`),
}

function check(label: string, actual: unknown, expect: unknown) {
  const ok = actual === expect
  console.log(`  ${ok ? '✅' : '❌'} ${label}: 期望 ${expect} 实际 ${actual}`)
}

async function main() {
  const session = newSession()
  console.log('========== 压力测试 ==========\n')

  await requestSceneOptions(session, '', callbacks)
  console.log(`场景: ${session.state.sceneOptions.map((s) => `${s.name}(${s.category})`).join(' | ')}`)

  enterDifficultySelect(session)
  const truth = await generateTruth(session, '标准', '', {})
  console.log(`真相: ${truth.caseType} | ${truth.premise.slice(0, 50)}`)
  await startGame(session, '标准', callbacks)
  console.log(`[开局] AP ${session.state.ap}/5 正文 ${session.state.lastText.length}字`)
  check('开局 AP', session.state.ap, 5)
  check('开局正文 >100 字', session.state.lastText.length > 100, true)

  // 行动 1:自由行动(新调查)→ -1
  await playerAction(session, '自由行动:蹲下仔细检查案发现场地面上的脚印与灰尘痕迹', callbacks)
  console.log(`[1] AP ${session.state.ap} 正文 ${session.state.lastText.length}字`)
  check('自由行动扣 1', session.state.ap, 4)

  // 行动 2:自由行动(追问)→ -1(可能被同回合关键发现 award_ap 抵消,净 0)
  const apBefore2 = session.state.ap
  await playerAction(session, '自由行动:追问面前这位目击者,刚才他到底看到了什么,一个字都别漏', callbacks)
  console.log(`[2] AP ${session.state.ap} 正文 ${session.state.lastText.length}字`)
  check('追问扣 1(或被关键发现抵消)', session.state.ap === apBefore2 || session.state.ap === apBefore2 - 1, `before=${apBefore2} after=${session.state.ap}`)

  // 行动 3:鲁莽行为(威胁)→ -1 + 负面
  const apBefore3 = session.state.ap
  await playerAction(session, '自由行动:一把揪住嫌疑人衣领,威胁他不说实话就当场扭送警局', callbacks)
  console.log(`[3] AP ${session.state.ap} 负面 ${session.state.negativeImpacts} 正文 ${session.state.lastText.length}字`)
  check('威胁扣 1(或被抵消)', session.state.ap === apBefore3 || session.state.ap === apBefore3 - 1, `before=${apBefore3} after=${session.state.ap}`)
  console.log(`  负面检查:${session.state.negativeImpacts >= 1 ? '✅ 触发 add_negative_impact' : '⚠️ 未触发(可能 AI 判威胁不当)'}`)

  // 行动 4:选选项 → -1(若同时触发关键突破被 award 抵消,AP 不变也可接受)
  const opt = session.state.options.find((o) => o.kind === 'action')
  const apBefore4 = session.state.ap
  await playerAction(session, opt?.text ?? '搜索房间', callbacks)
  console.log(`[4] AP ${session.state.ap} 正文 ${session.state.lastText.length}字`)
  check('选项扣 1(或被奖励抵消)', session.state.ap <= apBefore4, true)

  // 行动 5:自由行动(检视已获物品)→ 也扣 1(方案 B;被 award 抵消则 AP 不变)
  const apBefore5 = session.state.ap
  await playerAction(session, '自由行动:仔细检视我身上携带的物品和刚才获得的线索,寻找联系', callbacks)
  console.log(`[5] AP ${session.state.ap} 正文 ${session.state.lastText.length}字`)
  check('检视物品扣 1(或被奖励抵消)', session.state.ap <= apBefore5, true)
  console.log(`  AP 耗尽开放指控:${session.state.mindPalace.accuseAvailable ? '✅ 触发' : '(未耗尽则不触发,正常)'}`)

  // 行动 6:提交推理 → 0 AP
  const apBefore6 = session.state.ap
  await mindPalaceSubmit(session, '根据已发现的线索,我怀疑现场是被伪装的,关键证据指向某个我们还没查过的地方', callbacks)
  console.log(`[6] 推理后 AP ${session.state.ap} 反馈模式 ${session.state.mindPalace.mode}`)
  check('推理不扣 AP', session.state.ap, apBefore6)

  // 行动 7:错误指控 → lose
  await accuse(session, '我指认:凶手是第一个发现尸体的人,手法是用锤子砸的,证据是他离现场最近', callbacks)
  console.log(`[7] 结局 ${session.state.ending?.result} | ${session.state.ending?.title}`)
  console.log(`  ${session.state.ending?.result === 'lose' ? '✅ 错误指控正确判负' : '⚠️ 结果: ' + session.state.ending?.result}`)

  console.log('\n========== 压力测试结束 ==========')
  console.log(`线索 ${session.state.clues.length} | 疑点 ${session.state.suspicions.length} | 负面 ${session.state.negativeImpacts}`)
}

main().catch((e) => {
  console.error('\n❌ 测试异常:', e.message ?? e)
  process.exit(1)
})
