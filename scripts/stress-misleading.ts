/**
 * 误导线索专项测试:手工注入一个「真相=老周自导自演、误导线索表面指向神秘顾客」的案件,
 * 玩家专门走「顾客方向」调查——验证能否逼出 complete(线索支撑错误结论)→ 指控 → 终局 fail 的反转闭环。
 *
 * 运行:LLM_ENDPOINT/LLM_MODEL/DEEPSEEK_API_KEY 环境变量同 stress-play。
 */

import { newSession, startGame, playerAction, mindPalaceSubmit, accuse } from '../src/engine/game'
import type { CaseTruth } from '../src/engine/types'

const logLines: string[] = []
const log = (s: string) => { logLines.push(s); console.log(s) }

/** 手工构造的含误导真相:真相是店主老周,误导线索表面指向神秘顾客 */
const TRUTH: CaseTruth = {
  caseType: 'mystery',
  caseName: '老街面包房的夜班失窃',
  premise: '老街面包房连续三晚夜班「失窃」:每天清晨发现少了一袋特制面团和当晚营业款,门窗完好,监控只在深夜拍到一个黑影。',
  truth:
    '店主老周自导自演。他经营不善、账目亏空,想伪造「失窃」骗保险理赔。他用只有自己知道的后门暗门(店内侧才能打开的弹簧卡扣门)深夜进店,取走面团和现金,并删掉监控录像,栽赃给深夜来买面团的神秘顾客。夜班店员小陈完全不知情。',
  keyEvidence: [
    { evidence: '后门暗门只能从店内侧打开,且弹簧卡扣被新加过润滑油', pointsTo: '只有店主知道并使用后门,外人无法从外侧进店' },
    { evidence: '保险柜无暴力痕迹,柜面只有老周的指纹', pointsTo: '老周声称被偷,却亲手开过保险柜' },
    { evidence: '「失窃」当晚监控恰好缺失一分钟,正落在老周值班时段', pointsTo: '监控是老周自己删的' },
  ],
  npcs: [
    { name: '老周', identity: '店主', secret: '账目亏空,自导自演这起「失窃」' },
    { name: '小陈', identity: '夜班店员', secret: '完全不知情,只觉得最近怪事多' },
    { name: '深夜面包客', identity: '神秘顾客', secret: '他确实每晚来买特制面团做夜宵,但与此事无关' },
  ],
  murderer: { identity: '老周', motive: '账目亏空,伪造失窃骗保险理赔' },
  method: { trick: '用店内侧才能打开的后门暗门进出,取走面团和现金后从内侧上锁,制造「门窗完好、外贼侵入」假象', preparation: '提前给弹簧卡扣加润滑油、确认监控盲区' },
  redHerrings: [
    '神秘顾客总在失窃当天的深夜出现,天不亮就走',
    '监控拍到的黑影身形体态与神秘顾客高度吻合:同为压低帽檐、深色外套、步态略跛',
    '店内后厨门框发现一枚模糊鞋印,鞋底纹路与神秘顾客常穿的旧布鞋一致',
    '神秘顾客曾在争执中脱口而出「我又不是没那把后门钥匙」,随后改口说是气话',
    '他和小陈因「能不能深夜进来买面」发生过争执',
  ],
  timeline: [
    {
      phase: '现场勘察',
      goal: '玩家发现门窗完好、监控黑影、失窃物品清单',
      keyBeats: ['门窗无撬痕', '监控深夜黑影', '丢失特制面团和营业款'],
      missPenalty: '若没检查门窗与监控,会漏掉「外贼侵入」最大的破绽',
    },
    {
      phase: '深入调查',
      goal: '玩家察觉神秘顾客的反常,或转向后门/保险柜',
      keyBeats: ['神秘顾客深夜出没', '后门暗门的存在', '保险柜指纹'],
      missPenalty: '只盯着顾客会漏掉后门与指纹,被误导线索带偏',
    },
    {
      phase: '真相揭示',
      goal: '玩家把后门暗门、监控缺失、保险柜指纹串起来,指向老周',
      keyBeats: ['后门内侧开关', '监控缺失一分钟', '老周指纹'],
      missPenalty: '坚持顾客方向不回头,终局将判失败',
    },
  ],
}

async function play(sess: ReturnType<typeof newSession>, actions: string[]) {
  for (let t = 0; t < 8; t++) {
    if (sess.state.phase !== 'playing' || sess.state.ap <= 0) break
    await playerAction(sess, `自由行动:${actions[t % actions.length]}`, {
      onTools: (tl) => log(`    [回合${sess.state.turnCount} 工具] ${tl.map((x) => x.name).join(',')}`),
    })
    if (sess.state.phase === 'ended') break
  }
}

async function main() {
  const sess = newSession()
  sess.state.sceneName = TRUTH.caseName
  sess.state.sceneDesc = '连续三晚夜班「失窃」,门窗完好,真相藏在暗门后。'
  sess.state.caseTruth = TRUTH

  await startGame(sess, '标准', { onTools: (tl) => log(`  [开局工具] ${tl.map((x) => x.name).join(',')}`) })
  log(`案件: ${sess.state.sceneName} | 真相: ${TRUTH.truth.slice(0, 40)}...`)
  log(`AP=${sess.state.ap} phase=${sess.state.phase}`)

  // 误导方向:停在误导「表面」——打听身份/证词/比对黑影/问店主看法/查鞋印,
  // 不触发「尾随」这类直达深层洗清的调查。模拟真实玩家被误导带偏、基于表面证据推理。
  await play(sess, [
    '打听那个神秘顾客的身份来历',
    '问小陈老赵最近有没有反常举动',
    '比对监控里的黑影和老赵是不是同一个人',
    '问老周怎么看这个深夜顾客',
    '检查后厨门框那双鞋印',
  ])
  log(`调查后: 线索${sess.state.clues.length}条 AP=${sess.state.ap}`)
  for (const c of sess.state.clues) log(`  线索: ${c.text}`)

  // 提交「顾客是主导」的推理
  await mindPalaceSubmit(
    sess,
    '真相就是那个深夜面包客:他总在失窃当夜出现、知道后门在哪、背包沾着同样的面粉,还和小陈争执过。这些证据相互印证,只有他能解释一切。我确信他就是幕后主导。',
    { onTools: (tl) => log(`  [推理工具] ${tl.map((x) => x.name).join(',')}`) },
  )
  log(`推理判定: mode=${sess.state.mindPalace.mode}`)
  if (sess.state.mindPalace.feedback) log(`  [feedback] ${sess.state.mindPalace.feedback.slice(0, 150)}`)

  // 若 AI 判 complete,玩家自信指控——看终局是否反转 fail
  if (sess.state.mindPalace.mode === 'complete') {
    log('  → 玩家指控神秘顾客…')
    await accuse(sess, '我正式指控:神秘顾客就是主导者。我的推理自洽,决定性依据就是上述线索——它们只有在他的解释下才能全部闭环。', {})
  } else {
    log('  [非complete,未触发指控]')
  }

  const end = sess.state.ending
  if (end) log(`结局: ${end.result} | ${end.title} | ${end.summary?.length ?? 0}字`)
  else log(`未到结局 phase=${sess.state.phase} AP=${sess.state.ap}`)
  console.log('\n===== 误导专项测试完成 =====')
}
main().catch((e) => { console.error('FAIL:', e.message); process.exit(1) })
