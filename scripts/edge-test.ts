/**
 * 边界回归测试:确定性覆盖审查修复的引擎边界(纯逻辑,不调 API,秒级)
 * 运行:npx tsx scripts/edge-test.ts
 * 覆盖:
 *  1. start_game 终局守卫(ended 后拒绝复活,胜负硬规则不可绕过)
 *  2. set_options / set_scene_options 数组 null 元素不崩(修复 TypeError 中断回合)
 *  3. award_ap NaN 兜底(AP 不坏,耗尽机制不失效)
 *  4. set_options cost NaN 兜底
 *  5. checkApExhausted 正常触发(AP 耗尽开放指控)
 *  6. 未知工具 / 无效编号 / 负面上限等防御不崩
 *  7. save_case_outline 结构校验 + timeline.keyBeats sanitize
 *  8. mystery 形态无凶手通过 / murder 必须凶手+手法
 */

import { applyTool, createInitialState, checkApExhausted } from '../src/engine/state'
import type { GameState, ToolCall, CaseTruth } from '../src/engine/types'
import { buildHistoryTopics, type ArchiveEntry } from '../src/archive'
import { detectProtocol, normalizeBaseUrl, normalizeLlmProfile } from '../src/config'

let pass = 0
let fail = 0
function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    pass++
    console.log(`  ✅ ${label}`)
  } else {
    fail++
    console.log(`  ❌ ${label} ${detail}`)
  }
}

/**
 * 执行工具(测试简写)
 * args 放宽为 object:测试里直接构造带类型的工具参数(如 CaseTruth),
 * 而 ToolCall.args 在生产上是 JSON 解析出的 Record<string, unknown>——在此做一次边界转换。
 */
function apply(state: GameState, name: string, args: object) {
  return applyTool(state, { name, args } as ToolCall)
}

async function main() {
  console.log('========== 边界回归测试 ==========\n')

  // 1. start_game 终局守卫
  console.log('── start_game 终局守卫 ──')
  const s1 = { ...createInitialState(), phase: 'ended' as const }
  const r1 = apply(s1, 'start_game', { difficulty: '标准' })
  check('ended 后调 start_game 被拒绝', !r1.result.ok, `ok=${r1.result.ok}`)
  check('phase 保持 ended(不复活)', r1.state.phase === 'ended', `phase=${r1.state.phase}`)
  // playing 状态幂等放行
  const s1b = { ...createInitialState(), phase: 'playing' as const, ap: 2 }
  const r1b = apply(s1b, 'start_game', { difficulty: '标准' })
  check('playing 幂等放行', r1b.result.ok && r1b.state.ap === 2, `ok=${r1b.result.ok} ap=${r1b.state.ap}`)

  // 2. set_options null 元素
  console.log('\n── set_options / set_scene_options null 元素 ──')
  const r2 = apply(createInitialState(), 'set_options', { options: [null, { text: '选项B', cost: 1 }] })
  check('set_options [null,...] 不崩且正常', r2.result.ok && r2.state.options.length >= 2, `ok=${r2.result.ok}`)
  const r2b = apply(createInitialState(), 'set_scene_options', {
    options: [null, { name: '场景B', desc: 'x' }, { name: '场景C', desc: 'y' }],
  })
  check('set_scene_options [null,...] 不崩', r2b.result.ok && r2b.state.sceneOptions.length === 3, `ok=${r2b.result.ok}`)

  // 3. award_ap NaN
  console.log('\n── award_ap NaN 兜底 ──')
  const r3 = apply({ ...createInitialState(), ap: 3 }, 'award_ap', { amount: 'abc', reason: '测试发现' })
  check('amount=abc → AP 3→4(兜底 1)', r3.state.ap === 4, `ap=${r3.state.ap}`)
  check('AP 为有限数值', Number.isFinite(r3.state.ap), `ap=${r3.state.ap}`)
  const r3b = apply(createInitialState(), 'award_ap', { amount: 'abc', reason: '满AP测试' })
  check('AP 已满:amount 钳 0,AP 不坏', Number.isFinite(r3b.state.ap), `ap=${r3b.state.ap}`)
  check('AP 已满:关键线索仍登记', r3b.state.clues.some((c) => c.isKey), 'clues=' + r3b.state.clues.length)

  // 4. set_options cost NaN
  console.log('\n── set_options cost NaN 兜底 ──')
  const r4 = apply(createInitialState(), 'set_options', { options: [{ text: '选项A', cost: 'abc' }, { text: '选项B', cost: 0 }] })
  const optA = r4.state.options.find((o) => o.text === '选项A')
  check('cost=abc → 兜底 1', optA?.cost === 1, `cost=${optA?.cost}`)

  // 5. checkApExhausted
  console.log('\n── AP 耗尽检查 ──')
  const r5 = checkApExhausted({ ...createInitialState(), phase: 'playing', ap: 0 })
  check('ap=0 开放指控', r5.mindPalace.accuseAvailable === true, 'accuseAvailable=' + r5.mindPalace.accuseAvailable)
  check('ap=0 进入 final-call', r5.phase === 'final-call', 'phase=' + r5.phase)
  const r5b = checkApExhausted({ ...createInitialState(), phase: 'final-call', ap: 2 })
  check('AP 恢复回到 playing', r5b.phase === 'playing', 'phase=' + r5b.phase)

  // 6. 防御路径不崩
  console.log('\n── 防御路径 ──')
  const r6a = apply(createInitialState(), 'nonexistent_tool', {})
  check('未知工具返回错误不崩', !r6a.result.ok, `ok=${r6a.result.ok}`)
  const r6b = apply(createInitialState(), 'resolve_suspicion', { index: 999 })
  check('无效疑点编号不崩', !r6b.result.ok, `ok=${r6b.result.ok}`)
  const r6c = apply(createInitialState(), 'add_link', { from: 1, to: 2 })
  check('无效线索编号不崩', !r6c.result.ok, `ok=${r6c.result.ok}`)
  const r6d = apply({ ...createInitialState(), phase: 'playing', negativeImpacts: 3, maxNegativeImpacts: 3 }, 'add_negative_impact', { reason: 'x' })
  check('负面上限后拒绝', !r6d.result.ok, `ok=${r6d.result.ok}`)
  const r6e = apply(createInitialState(), 'add_suspicion', { text: '' })
  check('空疑点拒绝', !r6e.result.ok, `ok=${r6e.result.ok}`)

  // 7. add_scene_image 场景配图(生图提示词登记)
  console.log('\n── add_scene_image 场景配图 ──')
  const r6f = apply(createInitialState(), 'add_scene_image', { scene_prompt: '废弃仓库,破窗斜光,尘埃浮动' })
  check('正常写入 scenePrompt', r6f.result.ok && r6f.state.scenePrompt.includes('废弃仓库'), `prompt=${r6f.state.scenePrompt}`)
  check('只登记不产生线索', r6f.state.clues.length === 0, `clues=${r6f.state.clues.length}`)
  const r6g = apply(createInitialState(), 'add_scene_image', { scene_prompt: '' })
  check('空描述拒绝', !r6g.result.ok, `ok=${r6g.result.ok}`)
  const r6h = apply(createInitialState(), 'add_scene_image', { scene_prompt: 'x'.repeat(201) })
  check('超长(>200字)拒绝', !r6h.result.ok, `ok=${r6h.result.ok}`)

  // 7. save_case_outline 校验 + sanitize
  console.log('\n── 真相校验 + keyBeats sanitize ──')
  const r7a = apply(createInitialState(), 'save_case_outline', { caseType: 'murder' })
  check('缺字段真相被拒', !r7a.result.ok, `ok=${r7a.result.ok}`)
  // 故意让 timeline 条目缺 keyBeats:验证 save_case_outline 落盘前的 sanitize
  // 能修补 AI 输出的不完整结构(否则导演备忘录构建时 «undefined.join» 崩溃)
  const incompleteTimeline = [{ phase: '推进', goal: '查明真相' }] as unknown as CaseTruth['timeline']
  const truth: CaseTruth = {
    caseType: 'mystery',
    caseName: '边界测试案',
    premise: '这是一个足够长的谜题描述,用于通过最小长度校验条件',
    truth: '真相解释需要足够长才能通过最小长度校验限制条件,这里补足字数',
    keyEvidence: [{ evidence: '证据一', pointsTo: '指向真相' }],
    npcs: [{ name: '张三', identity: '目击者' }],
    timeline: incompleteTimeline,
  }
  const r7b = apply(createInitialState(), 'save_case_outline', truth)
  check('合法真相通过', r7b.result.ok, `ok=${r7b.result.ok}`)
  const beats = r7b.state.caseTruth?.timeline?.[0]?.keyBeats
  check('timeline.keyBeats 被 sanitize 为空数组', Array.isArray(beats), `keyBeats=${JSON.stringify(beats)}`)

  // 8. 形态校验
  console.log('\n── 形态校验 ──')
  const truthMystery: CaseTruth = {
    caseType: 'mystery',
    caseName: '无凶手谜案',
    premise: '一个没有凶手的纯粹谜题,足够长能通过长度校验',
    truth: '真相揭示其实是超自然现象,足够长的解释文字通过校验',
    keyEvidence: [{ evidence: '线索', pointsTo: '结论' }],
    npcs: [{ name: '甲', identity: '乙' }],
  }
  const r8 = apply(createInitialState(), 'save_case_outline', truthMystery)
  check('mystery 无凶手通过', r8.result.ok, `ok=${r8.result.ok}`)
  const truthMurder: CaseTruth = {
    caseType: 'murder',
    caseName: '凶案',
    premise: '足够长的凶案谜题描述用于通过最小长度校验限制',
    truth: '足够长的真相解释文本用于通过最小长度校验限制条件',
    keyEvidence: [{ evidence: '证据', pointsTo: '指向' }],
    npcs: [{ name: '嫌疑人', identity: '关系人' }],
    // 缺 murderer/method
  }
  const r8b = apply(createInitialState(), 'save_case_outline', truthMurder)
  check('murder 缺凶手被拒', !r8b.result.ok, `ok=${r8b.result.ok}`)

  // 9. 全面审查修复回归(2026-08-05 ultracode 发现)
  console.log('\n── 审查修复回归 ──')
  // set_scene_options phase 守卫:playing 阶段误调被拒(防整局被静默重置)
  const r9a = apply(
    { ...createInitialState(), phase: 'playing' as const },
    'set_scene_options',
    { options: [{ category: '悬疑', name: 'A', desc: 'x' }, { category: '悬疑', name: 'B', desc: 'y' }, { category: '悬疑', name: 'C', desc: 'z' }] },
  )
  check('set_scene_options playing 阶段被拒', !r9a.result.ok && r9a.state.phase === 'playing', `ok=${r9a.result.ok}`)
  // award_ap NaN 兜底也 clamp:AP 满(5/5)不溢出
  const r9b = apply(createInitialState(), 'award_ap', { amount: 'abc', reason: '满AP' })
  check('award_ap NaN AP满不溢出', r9b.state.ap <= r9b.state.maxAp, `ap=${r9b.state.ap}/${r9b.state.maxAp}`)
  // checkApExhausted:AP 恢复后指控闩锁复位(除非 complete)
  const r9c = checkApExhausted({ ...createInitialState(), phase: 'playing', ap: 0 })
  check('ap=0 触发指控闩锁', r9c.mindPalace.accuseAvailable === true, `accuseAvailable=${r9c.mindPalace.accuseAvailable}`)
  const r9d = checkApExhausted({ ...r9c, ap: 2 })
  check('AP 恢复后指控闩锁复位', r9d.mindPalace.accuseAvailable === false, `accuseAvailable=${r9d.mindPalace.accuseAvailable}`)
  const r9e = checkApExhausted({ ...createInitialState(), phase: 'playing', ap: 2, mindPalace: { mode: 'complete', feedback: '', accuseAvailable: true } })
  check('complete 后 AP 恢复仍保持指控入口', r9e.mindPalace.accuseAvailable === true, `accuseAvailable=${r9e.mindPalace.accuseAvailable}`)

  // 10. buildHistoryTopics 同名去重(同案重玩多局只注入一份,防新案被重复提示雷同)
  console.log('\n── 历史摘要同名去重 ──')
  const mkEntry = (sceneName: string, title: string): ArchiveEntry => ({
    id: 'x', date: '', sceneName, difficulty: '标准', result: 'win', title,
    summary: `摘要-${title}`, turns: 1, clues: 1, keyClues: 1, history: [],
  })
  const topics = buildHistoryTopics([mkEntry('雪夜列车', '结局一'), mkEntry('未来之信', '结局'), mkEntry('雪夜列车', '结局二'), mkEntry('雪夜列车', '结局三')])
  check('同名案件只注入一份摘要', (topics.match(/《雪夜列车》/g) ?? []).length === 1, `雪夜列车次数=${(topics.match(/《雪夜列车》/g) ?? []).length}`)
  check('不同案件都保留', (topics.match(/《未来之信》/g) ?? []).length === 1, `未来之信=${(topics.match(/《未来之信》/g) ?? []).length}`)
  // list 按新→旧排序,去重保留最新的(结局一在前),不是重玩局(结局二/三)
  check('去重取最新(非重玩局)', topics.includes('摘要-结局一') && !topics.includes('摘要-结局二'), topics.slice(0, 80))
  check('空列表不注入', buildHistoryTopics([]) === '', `topic=${buildHistoryTopics([])}`)

  // 10.5 submit_turn 单次原子提交
  console.log('\n── submit_turn 单次提交 ──')
  const rSubmit = apply(createInitialState(), 'submit_turn', {
    body: '正文',
    options: [{ text: '继续调查', cost: 1 }],
    clues: [
      { category: '证言', text: '证词一', ref: 'c1' },
      { category: '物证', text: '物证二', ref: 'c2' },
    ],
    suspicions: [{ text: '谁在说谎?' }],
    links: [{ fromRef: 'c1', toRef: 'c2', relation: '✓' }],
  })
  check('submit_turn 成功', rSubmit.result.ok, JSON.stringify(rSubmit.result))
  check('submit_turn 登记 2 条线索', rSubmit.state.clues.length === 2, 'clues=' + rSubmit.state.clues.length)
  check('submit_turn 建立 1 条关系', rSubmit.state.clueLinks.length === 1, 'links=' + rSubmit.state.clueLinks.length)
  check('submit_turn 设置选项', rSubmit.state.options.some((o) => o.text === '继续调查'), 'options=' + rSubmit.state.options.length)

  // 11. 案件名与地点分离(玩家中途 set_scene 不能改档案身份)
  console.log('\n── 案件名 / 地点分离 ──')
  const s11 = apply(
    { ...createInitialState(), caseName: '零点洗衣店', sceneName: '零点洗衣店', phase: 'playing' as const },
    'set_scene',
    { name: 'みどり苑·中庭', desc: '中庭' },
  )
  check(
    'set_scene 只改地点,案件名不变',
    s11.state.sceneName === 'みどり苑·中庭' && s11.state.caseName === '零点洗衣店',
    `case=${s11.state.caseName} scene=${s11.state.sceneName}`,
  )
  const s11b = apply(
    { ...createInitialState(), caseName: '旧案', phase: 'scene-select' as const },
    'start_game',
    { difficulty: '标准', sceneName: '起点' },
  )
  check('start_game 保留案件名', s11b.state.caseName === '旧案' && s11b.state.sceneName === '起点', `case=${s11b.state.caseName}`)
  const s11c = apply(
    { ...createInitialState(), phase: 'scene-select' as const },
    'start_game',
    { difficulty: '标准', sceneName: '无名案' },
  )
  check('没有 caseName 时用开局场景名兜底', s11c.state.caseName === '无名案', `case=${s11c.state.caseName}`)

  // 12. 自定义端点归一化 + 协议识别
  console.log('\n── 自定义端点 ──')
  check(
    '粘贴完整 URL 剥回 base',
    normalizeBaseUrl('https://api.deepseek.com/v1/chat/completions') === 'https://api.deepseek.com/v1',
    normalizeBaseUrl('https://api.deepseek.com/v1/chat/completions'),
  )
  check('缺协议自动补 https', normalizeBaseUrl('api.deepseek.com/v1') === 'https://api.deepseek.com/v1', normalizeBaseUrl('api.deepseek.com/v1'))
  check('末尾斜杠去掉', normalizeBaseUrl('https://x.com/v1/') === 'https://x.com/v1', normalizeBaseUrl('https://x.com/v1/'))
  check('claude 模型识别 Anthropic', detectProtocol('https://x.com/v1', 'claude-sonnet-5') === 'anthropic')
  check('anthropic 域名识别 Anthropic', detectProtocol('https://api.anthropic.com', 'any-model') === 'anthropic')
  check('普通端点默认 OpenAI 兼容', detectProtocol('https://api.deepseek.com/v1', 'deepseek-flash') === 'openai')

  // 13. 模型列表归一化(旧档案没有 models / 手输的 model 自动并入)
  console.log('\n── 模型列表归一化 ──')
  const prof1 = normalizeLlmProfile({
    id: 'p1', name: '', baseUrl: 'api.example.com/v1', apiKey: '', model: 'm1', models: [], protocol: 'openai',
  })
  check('旧数据无 models 时自动补当前 model', prof1.models.length === 1 && prof1.models[0]?.id === 'm1', JSON.stringify(prof1.models))
  const prof2 = normalizeLlmProfile({
    id: 'p2', name: 'x', baseUrl: 'https://api.example.com/v1', apiKey: '', model: 'm2', models: ['m1', 'm3'], protocol: 'openai',
  })
  check('旧版单 model 自动并入模型目录', prof2.models.some((m) => m.id === 'm2') && prof2.models.length === 3, JSON.stringify(prof2.models))

  // 14. 同案不同地点:历史摘要只注入一份(按案件名去重)
  const mkCase = (caseName: string, sceneName: string, title: string): ArchiveEntry => ({
    id: 'x', date: '', caseName, sceneName, difficulty: '标准', result: 'win', title,
    summary: `摘要-${title}`, turns: 1, clues: 1, keyClues: 1, history: [],
  })
  const topics2 = buildHistoryTopics([
    mkCase('零点洗衣店', 'みどり苑·中庭', '结局一'),
    mkCase('零点洗衣店', '白洋舎', '结局二'),
  ])
  check('同案不同地点只注入一份', (topics2.match(/《零点洗衣店》/g) ?? []).length === 1, topics2.slice(0, 60))

  // 15. Phase 1:EvidenceRegistry / JudgmentEngine 接入回归
  console.log('\n── 证据接入 / 终局判定 ──')
  const truthEvidence: CaseTruth = {
    caseType: 'mystery',
    caseName: '证据接入测试案',
    premise: '书房里的钟每天慢三分钟,主人却总在整点出现。',
    truth: '主人把钥匙藏在钟表机芯里,利用报时声掩盖开锁声。',
    keyEvidence: [
      { id: 'ev-clock', evidence: '钟表比标准时间慢三分钟', pointsTo: '有人调过钟', aliases: ['慢三分钟'] },
      { id: 'ev-oil', evidence: '主人袖口有钟油', pointsTo: '他碰过机芯', aliases: ['袖口钟油'] },
    ],
    npcs: [{ name: '主人', identity: '委托人' }],
    targetAliases: ['主人'],
    conclusionAliases: ['钟表机芯藏钥匙'],
    requiredEvidenceIds: ['ev-clock', 'ev-oil'],
  }
  const withTruth = { ...createInitialState(), phase: 'playing' as const, caseName: '证据接入测试案', sceneName: '书房', caseTruth: truthEvidence }
  const clue1 = apply(withTruth, 'add_clue', { category: '物证', text: '钟表比标准时间慢三分钟' })
  check('add_clue 自动关联 evidenceId', clue1.state.clues[0]?.evidenceId === 'ev-clock', String(clue1.state.clues[0]?.evidenceId))
  check('add_clue 登记 evidenceDiscovered', (clue1.state.evidenceDiscovered ?? []).includes('ev-clock'), JSON.stringify(clue1.state.evidenceDiscovered))
  const clue2 = apply(clue1.state, 'submit_turn', {
    body: '你检查了主人的袖口,发现一星钟油。',
    options: [{ text: '继续', cost: 1 }],
    clues: [{ category: '物证', text: '主人袖口有钟油' }],
  })
  check('submit_turn 线索关联 evidenceId', clue2.state.clues[1]?.evidenceId === 'ev-oil', String(clue2.state.clues[1]?.evidenceId))
  check('submit_turn 登记第二条 evidenceDiscovered', (clue2.state.evidenceDiscovered ?? []).includes('ev-oil'), JSON.stringify(clue2.state.evidenceDiscovered))

  const judgedWin = apply(clue2.state, 'accuse', {
    target: '主人',
    conclusion: '他把钥匙藏在钟表机芯里',
    evidence: '钟表慢三分钟与袖口钟油',
    citedClueIds: ['ev-clock', 'ev-oil'],
    result: 'fail',
    summary: 'AI 误判但引擎判对。',
  })
  check('AI fail 但结构化判定 success => win', judgedWin.state.ending?.result === 'win', String(judgedWin.state.ending?.result))
  check('判定记录由引擎写入', judgedWin.state.lastJudgment?.decidedBy === 'judgment-engine' && judgedWin.state.lastJudgment?.confidence === 1, JSON.stringify(judgedWin.state.lastJudgment))

  const judgedWrongTarget = apply(clue2.state, 'accuse', {
    target: '隔壁邻居',
    conclusion: '他把钥匙藏在钟表机芯里',
    evidence: '钟表慢三分钟与袖口钟油',
    citedClueIds: ['ev-clock', 'ev-oil'],
    result: 'success',
    summary: 'AI 误判成功。',
  })
  check('AI success 但 target 错 => lose', judgedWrongTarget.state.ending?.result === 'lose', String(judgedWrongTarget.state.ending?.result))

  const oneEvidence = apply(clue1.state, 'accuse', {
    target: '主人',
    conclusion: '他把钥匙藏在钟表机芯里',
    evidence: '钟表慢三分钟',
    result: 'success',
    summary: '未发现第二条证据。',
  })
  check('未发现 requiredEvidence 强制 lose', oneEvidence.state.ending?.result === 'lose', String(oneEvidence.state.ending?.result))
  check('missingEvidenceIds 可解释', oneEvidence.state.lastJudgment?.missingEvidenceIds.join(',') === 'ev-oil', JSON.stringify(oneEvidence.state.lastJudgment?.missingEvidenceIds))

  const legacyTruth: CaseTruth = {
    caseType: 'daily',
    caseName: '旧真相',
    premise: '桌上的糖每天少一颗,没人承认。',
    truth: '猫在夜里拨开糖罐偷吃。',
    keyEvidence: [{ evidence: '糖罐边有猫爪印', pointsTo: '猫偷糖' }],
    npcs: [{ name: '猫', identity: '宠物' }],
  }
  const legacyState = { ...createInitialState(), phase: 'playing' as const, caseName: '旧真相', sceneName: '厨房', caseTruth: legacyTruth, evidenceDiscovered: ['ev-1'] }
  const legacyJudged = apply(legacyState, 'accuse', { target: '猫', conclusion: legacyTruth.truth, evidence: '糖罐边有猫爪印', result: 'success', summary: '旧案。' })
  check('旧 truth(无 ID/别名)仍可判定', legacyJudged.state.ending?.result === 'win', String(legacyJudged.state.ending?.result))

  console.log(`\n========== 结果: ${pass} 通过 / ${fail} 失败 ==========`)
  if (fail > 0) process.exit(1)
}

main().catch((e) => {
  console.error('\n❌ 测试异常:', e.message ?? e)
  process.exit(1)
})
