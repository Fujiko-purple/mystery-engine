/**
 * 开局草稿（准备期快照）测试。
 *
 * 覆盖：保存 / 读取 / 写回空会话 / 建案后自动清空 / 手动放弃。
 */

import { newGameSession } from '../src/game/runtime/game-controller'
import { applyPrepDraft, clearPrepDraft, loadPrepDraft, savePrepDraft } from '../src/game/runtime/prep-draft'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

// Node 里没有 localStorage：装一个最小的假实现
const store = new Map<string, string>()
;(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value) },
  removeItem: (key: string) => { store.delete(key) },
  clear: () => store.clear(),
  key: () => null,
  length: 0,
} as unknown as Storage

const scenes = [
  { caseName: '甲案', sceneName: '现场甲', sceneDesc: '描述甲', genreHint: '悬疑', playerHook: '你是甲的店员' },
  { caseName: '乙案', sceneName: '现场乙', sceneDesc: '描述乙', genreHint: '日常', playerHook: '你是乙的学生' },
  { caseName: '丙案', sceneName: '现场丙', sceneDesc: '描述丙', genreHint: '犯罪', playerHook: '你是丙的保安' },
]

console.log('\n=== 1. 场景候选页保存与恢复 ===')
{
  store.clear()
  const session = newGameSession()
  session.state = { ...session.state, phase: 'scene-select', sceneOptions: scenes, lastText: '三份卷宗在等你' }
  savePrepDraft(session)
  const draft = loadPrepDraft()
  check('草稿已写入', !!draft)
  check('阶段被保留', draft?.phase === 'scene-select')
  check('三份候选都在', draft?.sceneOptions.length === 3)
  check('导语保留', draft?.lastText === '三份卷宗在等你')

  const restored = newGameSession()
  applyPrepDraft(restored, draft!)
  check('恢复后阶段正确', restored.state.phase === 'scene-select')
  check('恢复后候选正确', restored.state.sceneOptions.map((item) => item.caseName).join(',') === '甲案,乙案,丙案')
  check('恢复后导语正确', restored.state.lastText === '三份卷宗在等你')
}

console.log('\n=== 1b. 约束组合随草稿保留（重试复用同一份）===')
{
  store.clear()
  const session = newGameSession()
  session.state = { ...session.state, phase: 'scene-select', sceneOptions: scenes }
  session.sceneConstraintText = '【本次程序采样的场景约束】A. 半封闭空间 …'
  savePrepDraft(session)
  const draft = loadPrepDraft()!
  check('约束组合被保存', String(draft.sceneConstraintText).includes('半封闭空间'))
  const restored = newGameSession()
  applyPrepDraft(restored, draft)
  check('恢复后还带着同一份约束', restored.sceneConstraintText === session.sceneConstraintText)
}

console.log('\n=== 2. 选完场景 / 难度 ===')
{
  store.clear()
  const session = newGameSession()
  session.state = { ...session.state, phase: 'difficulty-select', sceneName: '现场甲', sceneDesc: '描述甲', difficulty: '困难' }
  session.selectedCaseName = '甲案'
  session.selectedGenreHint = '悬疑'
  session.selectedPlayerHook = '你是甲的店员'
  savePrepDraft(session)
  const draft = loadPrepDraft()!
  check('难度被保留', draft.difficulty === '困难')
  check('选中的案件被保留', draft.selectedCaseName === '甲案' && draft.selectedGenreHint === '悬疑' && draft.selectedPlayerHook === '你是甲的店员')

  const restored = newGameSession()
  applyPrepDraft(restored, draft)
  check('恢复后停在难度页', restored.state.phase === 'difficulty-select' && restored.state.difficulty === '困难')
  check('恢复后带着选中的案件', restored.selectedCaseName === '甲案')
}

console.log('\n=== 3. 自定义场景 ===')
{
  store.clear()
  const session = newGameSession()
  session.customPremise = '深夜的档案室，柜子自己滑开。'
  session.state = { ...session.state, phase: 'difficulty-select', difficulty: '标准' }
  savePrepDraft(session)
  const draft = loadPrepDraft()!
  check('自定义场景原文被保留', draft.customPremise === '深夜的档案室，柜子自己滑开。')
}

console.log('\n=== 4. 建案后草稿自动清空 ===')
{
  store.clear()
  const session = newGameSession()
  session.state = { ...session.state, phase: 'scene-select', sceneOptions: scenes }
  savePrepDraft(session)
  check('先有草稿', !!loadPrepDraft())
  // 案件已创建：草稿不再需要（真源是 saves/cases 文件）
  session.caseInstanceId = 'case-1'
  session.state = { ...session.state, phase: 'playing' }
  savePrepDraft(session)
  check('建案后草稿被清空', loadPrepDraft() === null)
}

console.log('\n=== 5. 放弃草稿 ===')
{
  store.clear()
  const session = newGameSession()
  session.state = { ...session.state, phase: 'scene-select', sceneOptions: scenes }
  savePrepDraft(session)
  clearPrepDraft()
  check('手动清空后没有草稿', loadPrepDraft() === null)
}

console.log('\n=== 6. 坏数据被忽略 ===')
{
  store.clear()
  store.set('mystery-prep-draft-v1', '{ 这不是 JSON')
  check('坏 JSON 当作没有草稿', loadPrepDraft() === null)
  store.set('mystery-prep-draft-v1', JSON.stringify({ version: 99, phase: 'scene-select', sceneOptions: [] }))
  check('版本不符当作没有草稿', loadPrepDraft() === null)
  store.set('mystery-prep-draft-v1', JSON.stringify({ version: 1, phase: 'playing', sceneOptions: [] }))
  check('非准备期阶段当作没有草稿', loadPrepDraft() === null)
}

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) { console.error('失败: ' + fail); process.exit(1) }
