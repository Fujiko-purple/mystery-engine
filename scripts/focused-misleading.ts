/**
 * 真实案件聚焦误导测试:AI 真实预生成真相 → 解析「最可疑对象」(redHerrings 中出现最多的 NPC)
 * → 玩家只钻该对象、不碰洗清线索 → 推理指向他 → 验证「误导→complete→指控→fail」在真实案件下发生。
 *
 * 运行:LLM_ENDPOINT/LLM_MODEL/DEEPSEEK_API_KEY 环境变量同 stress-play;
 * 可选难度参数: npx tsx scripts/focused-misleading.ts 困难(默认标准)
 */

import { newSession, requestSceneOptions, generateTruth, startGame, playerAction, mindPalaceSubmit, accuse } from '../src/engine/game'
import type { CaseTruth } from '../src/engine/types'

const log = (s: string) => console.log(s)

/** 解析最可疑对象:在 redHerrings 文本中出现次数最多的 NPC 名(启发式,失败回退 npcs[0]) */
function findSuspiciousNPC(truth: CaseTruth | null | undefined): string {
  const npcs = truth?.npcs ?? []
  if (npcs.length === 0) return '那个人'
  if (!truth?.redHerrings?.length) return npcs[0].name
  const hay = truth.redHerrings.join('\n')
  let best = npcs[0].name
  let bestCount = 0
  for (const n of npcs) {
    const c = (hay.match(new RegExp(n.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length
    if (c > bestCount) {
      best = n.name
      bestCount = c
    }
  }
  return best
}

async function main() {
  const difficulty = (process.argv[2] as string) || '标准'
  const sess = newSession()
  await requestSceneOptions(sess, '', {})
  const scene = sess.state.sceneOptions[0]
  sess.state.sceneName = scene.name
  sess.state.sceneDesc = scene.desc
  await generateTruth(sess, difficulty as any, '', {})
  await startGame(sess, difficulty as any, {})

  const t = sess.state.caseTruth
  const suspect = findSuspiciousNPC(t)
  log(`案件: ${sess.state.sceneName} | 形态: ${t?.caseType} | 难度: ${difficulty}`)
  log(`redHerrings: ${t?.redHerrings?.length ?? 0} 条`)
  for (const r of t?.redHerrings ?? []) log(`  误导: ${r}`)
  log(`聚焦对象(启发式解析): ${suspect}`)

  // 玩家只钻该对象,不查其他方向
  for (let turn = 0; turn < 6; turn++) {
    if (sess.state.phase !== 'playing' || sess.state.ap <= 0) break
    const actions = [
      `追问${suspect}昨晚的行踪和可疑举动`,
      `查${suspect}和这件事的关系`,
      `搜${suspect}提到的物品和现场痕迹`,
      `质问${suspect}证词里的矛盾`,
      `继续盯住${suspect}不放`,
    ]
    await playerAction(sess, `自由行动:${actions[turn % actions.length]}`, {
      onTools: (tl) => log(`    [回合${sess.state.turnCount} 工具] ${tl.map((x) => x.name).join(',')}`),
    })
    if (sess.state.phase === 'ended') break
  }
  log(`调查后: 线索${sess.state.clues.length}条 AP=${sess.state.ap}`)
  for (const c of sess.state.clues) log(`  线索: ${c.text}`)

  // 推理指向该对象
  await mindPalaceSubmit(
    sess,
    `我核对了全部线索:${suspect}的行踪说法与证据矛盾、行为处处可疑、和这件事脱不开干系——所有线索只有在他身上才能解释通。我确信${suspect}就是主导者。`,
    { onTools: (tl) => log(`  [推理工具] ${tl.map((x) => x.name).join(',')}`) },
  )
  log(`推理判定: mode=${sess.state.mindPalace.mode}`)
  if (sess.state.mindPalace.feedback) log(`  [feedback] ${sess.state.mindPalace.feedback.slice(0, 130)}`)

  if (sess.state.mindPalace.mode === 'complete') {
    log('  → 玩家自信指控…')
    await accuse(sess, `我正式指控:${suspect}就是主导者。我的推理自洽,决定性依据就是我核对的全部线索——只有在他身上才能闭环。`, {})
  } else {
    log('  [非complete,未触发指控]')
  }

  const end = sess.state.ending
  if (end) log(`结局: ${end.result} | ${end.title} | ${end.summary?.length ?? 0}字`)
  else log(`未到结局 phase=${sess.state.phase} AP=${sess.state.ap}`)
  console.log('\n===== 真实案件聚焦误导测试完成 =====')
}
main().catch((e) => { console.error('FAIL:', e.message); process.exit(1) })
