/**
 * 真相预生成验证脚本:直连 API 测试完整流程
 * 运行:LLM_ENDPOINT=... DEEPSEEK_API_KEY=... npx tsx scripts/truth-test.ts
 * 观察点:真相生成是否成功 / 结构校验 / 审查结论 / 导演备忘录注入 / 历史套路提示
 */

import { newSession, generateTruth } from '../src/engine/game'
import { formatTruthMemo } from '../src/engine/prompt'
import { buildHistoryTopics } from '../src/archive'

async function main() {
  const session = newSession()
  // 模拟已选场景(真相生成依赖场景名)
  session.state = { ...session.state, sceneName: '雪国列车·最后一节车厢', phase: 'difficulty-select' }
  console.log('========== 真相预生成验证 ==========\n')

  // 历史套路提示(模拟档案库已有 1 个完结案件,验证防同质化注入)
  const historyNote = buildHistoryTopics([
    {
      id: 'x',
      date: '',
      sceneName: '桥心·运钞车',
      difficulty: '简单',
      result: 'win',
      title: '真相大白',
      summary: '押运员监守自盗,松螺栓制造抛锚,黑胶布调包现金,伪装外力盗窃。',
      turns: 5,
      clues: 8,
      keyClues: 2,
      history: [],
    },
  ])
  console.log('历史套路提示注入:')
  console.log(historyNote.slice(0, 160) + '\n')

  const started = Date.now()
  const truth = await generateTruth(session, '简单', historyNote)
  console.log(`⏱ 耗时 ${((Date.now() - started) / 1000).toFixed(1)}s\n`)
  console.log('✅ 真相生成成功,结构校验 + 审查通过:')
  console.log(`  形态: ${truth.caseType}`)
  console.log(`  案件: ${truth.caseName}`)
  console.log(`  谜题: ${truth.premise.slice(0, 60)}`)
  console.log(`  真相: ${truth.truth.slice(0, 80)}`)
  console.log(`  凶手: ${truth.murderer ? `${truth.murderer.identity}(${truth.murderer.motive.slice(0, 30)})` : '(无,非凶案形态)'}`)
  console.log(`  证据 ${truth.keyEvidence.length} 条: ${truth.keyEvidence.map((e) => e.evidence.slice(0, 20)).join(' | ')}`)
  console.log(`  角色 ${truth.npcs.length} 个: ${truth.npcs.map((n) => n.name).join('、')}`)

  console.log('\n--- 导演备忘录(system 注入预览,前 400 字) ---')
  console.log(formatTruthMemo(truth).slice(0, 400))
  console.log('\n========== 验证完成 ==========')
}

main().catch((e) => {
  console.error('\n❌ 验证失败:', e.message ?? e)
  process.exit(1)
})
