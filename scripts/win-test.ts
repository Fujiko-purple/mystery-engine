/**
 * win 路径验证 v2:深入调查(10 轮)直到证据充分,推理 complete 后正确指控 → 期望真相大白
 * 验证:通关结局全流程(真相预生成 → 调查 → 推理验证 → 指认 → win)
 */
import { newSession, requestSceneOptions, enterDifficultySelect, generateTruth, startGame, playerAction, mindPalaceSubmit, accuse } from '../src/engine/game'
import type { StreamCallbacks } from '../src/engine/llm'

const callbacks: StreamCallbacks = { onTools: (t) => console.log('  [工具]', t.map((x) => x.name).join(' | ')) }

async function main() {
  const session = newSession()
  console.log('========== win 路径验证 v2 ==========\n')
  await requestSceneOptions(session, '', callbacks)
  // 真实 UI 路径:选第一个场景,冻结 caseName/sceneName/sceneDesc,再生成真相
  const scene = session.state.sceneOptions[0]
  if (scene) {
    session.state = {
      ...session.state,
      caseName: scene.name,
      sceneName: scene.name,
      sceneDesc: scene.desc,
    }
  }
  enterDifficultySelect(session)
  const truth = await generateTruth(session, '标准', '', {})
  console.log(`真相: ${truth.caseType} | ${truth.premise.slice(0, 40)}`)
  await startGame(session, '标准', callbacks)
  console.log(`[开局] AP ${session.state.ap} 正文 ${session.state.lastText.length}字\n`)

  // 10 轮多角度调查(现场/人物/物品/记录/角落/时间线/矛盾/证词/工具/隐秘处)
  const moves = [
    '自由行动:仔细检查现场最明显的痕迹:尸体姿态、伤口、周围物件的位置',
    '自由行动:询问在场的关键人物,追问他们案发前后的行踪与所见',
    '自由行动:检查死者随身物品与衣物,看有没有被翻动或藏匿的痕迹',
    '自由行动:搜查案发地附近的柜子、抽屉、夹层,寻找隐藏的物品',
    '自由行动:查看值班记录、账本、信件等文字材料,寻找异常之处',
    '自由行动:仔细检查门窗锁具与地面,判断凶手进出的路径',
    '自由行动:再次盘问嫌疑最大的人,用已发现的矛盾点施压',
    '自由行动:检查现场血迹、指纹、足迹等痕迹的分布与走向',
    '自由行动:对比各人的证词与物证,找出前后矛盾的地方',
    '自由行动:彻底搜查之前没查过的房间角落与隐秘处',
  ]
  for (let i = 0; i < moves.length; i++) {
    await playerAction(session, moves[i], callbacks)
    console.log(`[回合${i + 1}] AP ${session.state.ap} 线索 ${session.state.clues.length} 正文 ${session.state.lastText.length}字`)
  }

  // 推理:用真相构造假说
  const murderer = truth.murderer?.identity ?? truth.npcs[0]?.name ?? '核心人物'
  const trick = truth.method?.trick ?? truth.truth
  const ev = truth.keyEvidence.map((e) => e.evidence).join('、')
  await mindPalaceSubmit(session, `凶手是${murderer},手法是${trick.slice(0, 60)},决定性证据是${ev.slice(0, 80)}`, callbacks)
  console.log(`[推理] 反馈模式 ${session.state.mindPalace.mode} | AP ${session.state.ap}`)

  // 指控(玩家已发现大量线索)
  await accuse(session, `凶手:${murderer}。手法:${trick.slice(0, 80)}。决定性证据:${ev.slice(0, 120)}`, callbacks)
  console.log(`\n[结局] ${session.state.ending?.result} | ${session.state.ending?.title}`)
  console.log(`${session.state.ending?.result === 'win' ? '✅ win 路径通过' : '❌ 结果: ' + session.state.ending?.result}`)
  if (session.state.ending?.result !== 'win') {
    console.error('❌ win-test 未获胜;判定:', JSON.stringify(session.state.lastJudgment ?? null))
    process.exitCode = 1
  }
}

main().catch((e) => { console.error('异常:', e.message ?? e); process.exit(1) })
