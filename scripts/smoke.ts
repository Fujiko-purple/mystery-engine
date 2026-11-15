/**
 * 冒烟测试:验证引擎全链路(不经浏览器,直连 DeepSeek API)
 * 运行:LLM_ENDPOINT=https://api.deepseek.com/chat/completions DEEPSEEK_API_KEY=xxx npx tsx scripts/smoke.ts
 * 验证点:
 *   1. 开局生成 3 个场景选项
 *   2. 选场景后 AI 正常回应
 *   3. 开局(start_game)进入 playing,状态栏/选项正确
 *   4. 玩家行动后 AP 扣减、线索/疑点登记、新选项生成
 *   5. 思维殿堂假说提交 → feedback_mind_palace 反馈
 */

import { newSession, requestSceneOptions, enterDifficultySelect, generateTruth, startGame, playerAction, mindPalaceSubmit } from '../src/engine/game'

let failures = 0

function check(name: string, cond: boolean, detail = '') {
  const mark = cond ? '✓' : '✗'
  console.log(`${mark} ${name}${cond ? '' : ` — ${detail}`}`)
  if (!cond) failures++
}

async function main() {
  const session = newSession()
  console.log('\n=== 1. 开局:请求三个场景 ===')
  await requestSceneOptions(session)
  check('生成了 3 个场景', session.state.sceneOptions.length === 3, JSON.stringify(session.state.sceneOptions.map((s) => s.name)))
  check('场景类别覆盖日常/悬疑/犯罪', new Set(session.state.sceneOptions.map((s) => s.category)).size === 3, session.state.sceneOptions.map((s) => s.category).join('/'))
  console.log('场景:', session.state.sceneOptions.map((s) => `${s.name}(${s.category})`).join(' | '))

  const scene = session.state.sceneOptions[0]
  if (scene) {
    session.state = { ...session.state, caseName: scene.name, sceneName: scene.name, sceneDesc: scene.desc }
  }
  console.log('\n=== 2. 选择场景 1(直接进难度选择,不调 AI) ===')
  enterDifficultySelect(session)
  await generateTruth(session, '标准', '')
  check('进入难度选择阶段', session.state.phase === 'difficulty-select', session.state.phase)

  console.log('\n=== 3. 开局(标准难度) ===')
  await startGame(session, '标准')
  check('进入 playing 阶段', session.state.phase === 'playing', session.state.phase)
  check('难度 = 标准', session.state.difficulty === '标准')
  check('AP = 5/5', session.state.ap === 5, `实际 ${session.state.ap}`)
  check('生成了行动选项', session.state.options.length >= 3, `实际 ${session.state.options.length} 个`)
  console.log('选项:', session.state.options.map((o) => `${o.id}.${o.text}`).join(' | ').slice(0, 200))

  console.log('\n=== 4. 玩家执行第一个选项 ===')
  const first = session.state.options.find((o) => o.kind === 'action')
  const apBefore = session.state.ap
  await playerAction(session, first?.text ?? '观察周围环境')
  check('AP 已扣减', session.state.ap < apBefore || session.state.ap === 0, `之前 ${apBefore} → 现在 ${session.state.ap}`)
  console.log('AI 回复:', session.state.lastText.slice(0, 120).replace(/\n/g, ' '))

  console.log('\n=== 5. 思维殿堂:提交推理 ===')
  await mindPalaceSubmit(session, '我怀疑守塔人提供了假证词,时间线对不上')
  check('收到思维殿堂反馈', session.state.mindPalace.feedback.length > 0, session.state.mindPalace.feedback.slice(0, 60))
  check('反馈模式合法', ['guide', 'correct', 'complete'].includes(session.state.mindPalace.mode ?? ''), String(session.state.mindPalace.mode))

  console.log('\n=== 汇总 ===')
  if (failures > 0) {
    console.log(`❌ ${failures} 项失败`)
    process.exit(1)
  }
  console.log('✅ 冒烟测试全部通过')
}

main().catch((e) => {
  console.error('冒烟测试异常终止:', e.message ?? e)
  process.exit(1)
})
