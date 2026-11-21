/**
 * 准备期（还没建案）的过程记录存活测试。
 *
 * 背景：场景候选页原来点「查看过程」是一片空白——切换页面回来时
 * resumePrepPage() 会把 process / lastOperation / prepError 一起清掉，
 * 用户看到的是「还没有过程记录」，看起来像过程面板没了，失败后也没法就地重试。
 *
 * 这里锁三件事：
 * 1) 同一轮开局内切走再切回：过程记录 / 最近操作 / 失败原因都保留；
 * 2) 已经进过案件再点「新案件」：从干净状态开始，不带上一局的过程记录；
 * 3) 没有正在跑的任务时，busy 必须是 false（不能被上次的残留卡成生成中）。
 */

import { newGameSession } from '../src/game/runtime/game-controller'
import { savePrepDraft } from '../src/game/runtime/prep-draft'
import { createAiOperation } from '../src/game/runtime/ai-operation'
import type { ProcessEntry } from '../src/game/store'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

// store 会在模块加载时读本地存储，先装好假实现再动态导入
const memory = new Map<string, string>()
;(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => { memory.set(key, value) },
  removeItem: (key: string) => { memory.delete(key) },
  clear: () => memory.clear(),
  key: () => null,
  length: 0,
} as unknown as Storage

const { useGameStore } = await import('../src/game/store')

const scenes = [
  { caseName: '甲案', sceneName: '现场甲', sceneDesc: '描述甲', genreHint: '悬疑', playerHook: '你是甲的店员' },
  { caseName: '乙案', sceneName: '现场乙', sceneDesc: '描述乙', genreHint: '日常', playerHook: '你是乙的学生' },
  { caseName: '丙案', sceneName: '现场丙', sceneDesc: '描述丙', genreHint: '犯罪', playerHook: '你是丙的保安' },
]

function prepSession(phase: 'scene-select' | 'difficulty-select' = 'scene-select') {
  const session = newGameSession()
  session.state = {
    ...session.state,
    phase,
    sceneOptions: scenes,
    lastText: '三份卷宗在等你',
    ...(phase === 'difficulty-select' ? { sceneName: '现场甲', difficulty: '标准' as const } : {}),
  }
  session.selectedCaseName = phase === 'difficulty-select' ? '甲案' : null
  return session
}

const sceneEntry: ProcessEntry = { id: 'p-scene', stage: 'scene_generate', label: '生成场景候选', status: 'done', startedAt: 1000, endedAt: 2000, durationMs: 1000 }
const operation = createAiOperation({ label: '生成场景候选', stage: 'scene_generate', retry: async () => {} })
const prepError = { stage: 'scene_generate', message: '模型没有返回正文（空输出）' }

console.log('\n=== 1. 同一轮开局内切走再切回：过程记录不能清空 ===')
{
  memory.clear()
  const session = prepSession()
  savePrepDraft(session)
  useGameStore.setState({ session, process: [sceneEntry], lastOperation: operation, prepError, busy: false, busyStartedAt: null })
  const resumed = useGameStore.getState().resumePrepPage()
  const after = useGameStore.getState()
  check('确实回到候选页', resumed && after.session.state.phase === 'scene-select')
  check('过程记录保留（查看过程不再是空的）', after.process.length === 1 && after.process[0].id === 'p-scene', JSON.stringify(after.process.map((entry) => entry.id)))
  check('最近一次操作保留（就地重试仍指向同一阶段）', after.lastOperation?.stage === 'scene_generate')
  check('失败原因保留（就地失败卡说得清是哪一步）', after.prepError?.message === prepError.message)
  check('没有任务在跑时 busy 归零', after.busy === false, String(after.busy))
  check('候选仍然是草稿里的三份', after.session.state.sceneOptions.length === 3)
}

console.log('\n=== 2. 已经进过案件，再点「新案件」：从干净状态开始 ===')
{
  memory.clear()
  savePrepDraft(prepSession('difficulty-select'))
  const inGame = prepSession('difficulty-select')
  inGame.caseInstanceId = 'case-old'
  inGame.branchId = 'branch-old'
  inGame.state = { ...inGame.state, phase: 'playing' }
  useGameStore.setState({
    session: inGame,
    process: [{ ...sceneEntry, id: 'p-turn', stage: 'turn' }],
    lastOperation: operation,
    prepError,
  })
  const resumed = useGameStore.getState().resumePrepPage()
  const after = useGameStore.getState()
  check('回到难度页', resumed && after.session.state.phase === 'difficulty-select')
  check('上一局的过程记录没有带过来', after.process.length === 0, JSON.stringify(after.process.map((entry) => entry.id)))
  check('上一局的重试入口没有带过来', after.lastOperation === null)
  check('上一局的失败原因没有带过来', after.prepError === null)
}

console.log('\n=== 3. 没有草稿时 resumePrepPage 不动现场 ===')
{
  memory.clear()
  useGameStore.setState({ process: [sceneEntry], lastOperation: operation })
  const resumed = useGameStore.getState().resumePrepPage()
  const after = useGameStore.getState()
  check('返回 false（调用方会走 init）', resumed === false)
  check('过程记录原样不动', after.process.length === 1)
}

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) { console.error('失败: ' + fail); process.exit(1) }
