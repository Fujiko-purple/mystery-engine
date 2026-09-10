/**
 * 真实预生成案件验证:让 AI 真实生成真相(不走手工注入),玩家走「误导方向」调查,
 * 验证三层机制在真实生成案件下的稳定性:
 *  1. AI 预生成的 redHerrings 强度(数量/是否可反转)
 *  2. 披露纪律是否正常(玩家查哪给哪)
 *  3. 引用真实线索的推理 → complete 判定 → 指控 → 终局
 *
 * 运行:LLM_ENDPOINT/LLM_MODEL/DEEPSEEK_API_KEY 环境变量同 stress-play。
 */

import { mindPalaceSubmit, accuse } from '../src/engine/game'
import { log, setup, play, difficultyFromArgv } from './_shared'

async function main() {
  // 难度参数: npx tsx scripts/truth-live-test.ts 困难(默认标准)
  const difficulty = difficultyFromArgv()
  const sess = await setup(difficulty)
  const t = sess.state.caseTruth
  log(`案件: ${sess.state.sceneName} | 形态: ${t?.caseType} | 难度: ${difficulty}`)
  log(`redHerrings: ${t?.redHerrings?.length ?? 0} 条`)
  for (const r of t?.redHerrings ?? []) log(`  误导: ${r}`)
  log(`keyEvidence: ${t?.keyEvidence?.length ?? 0} 条`)
  for (const e of t?.keyEvidence ?? []) log(`  关键: ${e.evidence} → ${e.pointsTo}`)

  // 玩家走「表面调查」方向(通用动作,不预设具体对象)
  await play(sess, [
    '打听在场的人里最可疑的是谁',
    '追问对方关于行踪的说法',
    '搜查提到的可疑物品',
    '对照证词找矛盾',
    '查记录/监控里的异常',
    '再看一眼现场环境',
  ], 6)
  log(`调查后: 线索${sess.state.clues.length}条 AP=${sess.state.ap}`)
  for (const c of sess.state.clues) log(`  线索: ${c.text}`)

  // 引用玩家真实线索提交推理
  const clues = sess.state.clues.slice(0, 6).map((c) => c.text).join(';') || '现场的观察'
  await mindPalaceSubmit(
    sess,
    `我核对了所有线索:${clues}。这些证据相互印证,指向一个结论——最可疑的那个人就是主导者,他的行踪说法与证据矛盾,行为处处反常。我确信这就是真相。`,
    { onTools: (tl) => log(`  [推理工具] ${tl.map((x) => x.name).join(',')}`) },
  )
  log(`推理判定: mode=${sess.state.mindPalace.mode}`)
  if (sess.state.mindPalace.feedback) log(`  [feedback] ${sess.state.mindPalace.feedback.slice(0, 130)}`)

  // 指控入口有两条:推理完备(complete)或 AP 耗尽(引擎置 accuseAvailable 开放最后机会)。
  // 只判 complete 会在 AI 未判完备时让测试无声收尾、拿不到终局结论——两条都走,并标注实际入口。
  const complete = sess.state.mindPalace.mode === 'complete'
  const apOpened = sess.state.mindPalace.accuseAvailable
  if (complete || apOpened) {
    log(`  → 玩家自信指控…(入口:${complete ? '推理完备' : 'AP 耗尽·最后机会'})`)
    await accuse(sess, '我正式指控:最可疑的那个人就是主导者。我的推理自洽,决定性依据就是我核对的全部线索。', {})
  } else {
    log(`  [未触发指控] mode=${sess.state.mindPalace.mode} accuseAvailable=${apOpened} AP=${sess.state.ap}`)
  }

  const end = sess.state.ending
  if (end) log(`结局: ${end.result} | ${end.title} | ${end.summary?.length ?? 0}字`)
  else log(`未到结局 phase=${sess.state.phase} AP=${sess.state.ap}`)
  console.log('\n===== 真实预生成验证完成 =====')
}
main().catch((e) => { console.error('FAIL:', e.message); process.exit(1) })
