/**
 * 自动试玩脚本:模拟玩家完成多个回合,观察 AI 行为是否符合规则
 * 运行:LLM_ENDPOINT=... DEEPSEEK_API_KEY=... npx tsx scripts/playtest.ts
 * 观察点:每轮是否调用 set_options / spend_ap 是否正确 / 线索疑点登记 / 描述质量
 */

import {
  newSession,
  requestSceneOptions,
  enterDifficultySelect,
  generateTruth,
  startGame,
  playerAction,
  mindPalaceSubmit,
} from '../src/engine/game'

/** 打印一回合的紧凑摘要 */
function logTurn(session: ReturnType<typeof newSession>, label: string) {
  const s = session.state
  const toolsUsed = (label: string) => label
  void toolsUsed
  console.log('─'.repeat(70))
  console.log(`[${label}] 回合 ${s.turnCount} | AP ${s.ap}/${s.maxAp} | 负面 ${s.negativeImpacts} | 线索 ${s.clues.length} | 疑点 ${s.suspicions.length} | 选项 ${s.options.length}`)
  console.log(`AI 文本: ${s.lastText.slice(0, 150).replace(/\n/g, ' ')}`)
}

async function main() {
  const session = newSession()

  console.log('========== 自动试玩:推理游戏 ==========\n')
  await requestSceneOptions(session)
  console.log(`开局场景: ${session.state.sceneOptions.map((s) => `${s.name}(${s.category})`).join(' | ')}`)

  enterDifficultySelect(session)
  // 真相预生成(导演本,防中途改设定)
  const truth = await generateTruth(session, '标准', '')
  console.log(`真相: ${truth.caseType} | 谜题: ${truth.premise.slice(0, 60)} | 证据 ${truth.keyEvidence.length} 条 | 角色 ${truth.npcs.length} 个`)
  await startGame(session, '标准')
  logTurn(session, '开局')

  // 4 个常规回合:轮流选选项 / 自由行动
  const moves = [
    (s: ReturnType<typeof newSession>) =>
      playerAction(s, s.state.options.find((o) => o.kind === 'action')?.text ?? '观察周围'),
    (s: ReturnType<typeof newSession>) => playerAction(s, '自由行动:仔细追问面前这位知情者,问他昨晚案发时的具体细节'),
    (s: ReturnType<typeof newSession>) =>
      playerAction(s, s.state.options.find((o) => o.kind === 'action')?.text ?? '四处搜查'),
    (s: ReturnType<typeof newSession>) => playerAction(s, '自由行动:检查我身上携带的物品和刚才获得的线索,寻找联系'),
  ]
  for (const move of moves) {
    await move(session)
    logTurn(session, '行动')
  }

  // 思维殿堂
  session.state.mindPalace = { ...session.state.mindPalace, open: true }
  await mindPalaceSubmit(session, '我认为凶手利用了时间差制造不在场证明,灯塔记录被人动过手脚')
  logTurn(session, '思维殿堂')
  console.log(`殿堂反馈模式: ${session.state.mindPalace.mode} | 可指认: ${session.state.mindPalace.accuseAvailable}`)

  console.log('\n========== 试玩结束 ==========')
  console.log('最终状态:')
  console.log(`  线索: ${session.state.clues.map((c) => `[${c.category}]${c.text.slice(0, 30)}`).join('\n       ')}`)
  console.log(`  疑点: ${session.state.suspicions.map((s) => `${s.resolved ? '✔' : '❓'}${s.text.slice(0, 30)}`).join('\n       ')}`)
  console.log(`  关系: ${session.state.clueLinks.map((l) => `${l.fromId}${l.relation}${l.toId}`).join(', ')}`)
}

main().catch((e) => {
  console.error('试玩异常终止:', e.message ?? e)
  process.exit(1)
})
