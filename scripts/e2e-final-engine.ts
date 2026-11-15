/**
 * 最终 E2E:引擎路径(真实模型 deepseek-chat)
 * 覆盖:开局 → 5 次行动(AP 5→0) → 线索 → 推理 → final-call → 整理主张(judgeClaim)→ 提交裁决(accuseWithClaim)
 * 运行:npx tsx scripts/e2e-final-engine.ts win|lose
 * 只读:不修改 src/ 功能代码;结果写入 logs/e2e-final/。
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const OUT = join(ROOT, 'logs', 'e2e-final')
mkdirSync(OUT, { recursive: true })

function loadEnv(): void {
  const text = readFileSync(join(ROOT, '.env'), 'utf8')
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (!m) continue
    if (!process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  process.env.LLM_ENDPOINT = process.env.LLM_ENDPOINT || 'https://api.deepseek.com/chat/completions'
  process.env.LLM_MODEL = process.env.LLM_MODEL || 'deepseek-chat'
}
loadEnv()

const engine = await import('../src/engine/game')
const claim = await import('../src/engine/claim')
const { newSession, requestSceneOptions, enterDifficultySelect, generateTruth, startGame, playerAction, mindPalaceSubmit } = engine
const { judgeClaim, accuseWithClaim } = claim
const mode = process.argv[2] === 'lose' ? 'lose' : 'win'
const startedAt = Date.now()
const log = (...args: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...args)

type TurnRecord = { turn: number; ap: number; clues: number; phase: string; textLen: number; tools: string[]; action: string }

async function main(): Promise<void> {
  const session = newSession()
  const turns: TurnRecord[] = []
  let tools: string[] = []
  const callbacks = {
    onTools: (list: Array<{ name: string }>) => { tools.push(...list.map((x) => x.name)) },
  }

  log('[1/6] requestSceneOptions')
  await requestSceneOptions(session, '', callbacks)
  const scene = session.state.sceneOptions[0]
  if (!scene) throw new Error('未生成场景')
  session.state = { ...session.state, caseName: scene.name, sceneName: scene.name, sceneDesc: scene.desc }
  log('scene:', scene.category, scene.name)

  log('[2/6] enterDifficultySelect + generateTruth')
  enterDifficultySelect(session)
  const truth = await generateTruth(session, '标准', '', {})
  log('truth:', truth.caseType, truth.caseName, 'keyEvidence=' + truth.keyEvidence.length, 'minEvidenceFloor=' + (truth.minEvidenceFloor ?? 'default'))

  log('[3/6] startGame')
  await startGame(session, '标准', callbacks)
  log('opening: phase=' + session.state.phase + ' ap=' + session.state.ap + ' clues=' + session.state.clues.length + ' text=' + session.state.lastText.length)

  const actions = [
    '自由行动:仔细检查现场最明显的痕迹,包括地面、桌面和死者周围',
    '自由行动:询问在场的关键人物案发前后的行踪与所见',
    '自由行动:检查现场的门窗、锁具与可能的出入路径',
    '自由行动:查看与案件有关的记录、信件或账本',
    '自由行动:再次盘问最可疑的人,用已有矛盾施压',
  ]

  log('[4/6] 4 actions + reasoning')
  for (let i = 0; i < 4; i++) {
    tools = []
    const action = actions[i]
    const before = session.state.ap
    await playerAction(session, action, callbacks)
    turns.push({ turn: session.state.turnCount, ap: session.state.ap, clues: session.state.clues.length, phase: session.state.phase, textLen: session.state.lastText.length, tools, action })
    log('turn ' + session.state.turnCount + ': AP ' + before + '→' + session.state.ap + ' clues=' + session.state.clues.length + ' phase=' + session.state.phase + ' tools=[' + tools.join(',') + ']')
    if (session.state.phase === 'ended') throw new Error('调查中途结束:' + session.state.ending?.result)
  }

  const cluesForReasoning = session.state.clues.slice(0, 4).map((c) => c.text).join('；')
  const hypothesis = '我认为案件的关键在于:' + truth.premise.slice(0, 50) + '。已掌握的线索:' + (cluesForReasoning || '目前线索有限') + '。'
  log('[reasoning] submit')
  await mindPalaceSubmit(session, hypothesis, callbacks)
  log('reasoning: mode=' + session.state.mindPalace.mode + ' feedback=' + session.state.mindPalace.feedback.slice(0, 120).replace(/\n/g, ' '))

  log('[5/6] 继续行动直到 AP=0 / final-call')
  for (let i = 4; i < actions.length || session.state.ap > 0; i++) {
    if (i >= 12) throw new Error('行动轮数超过 12,仍未耗尽 AP')
    if (session.state.phase === 'ended') throw new Error('提前结束:' + session.state.ending?.result)
    if (session.state.phase === 'final-call' || session.state.ap <= 0) break
    tools = []
    const action = actions[i % actions.length]
    const before = session.state.ap
    await playerAction(session, action, callbacks)
    turns.push({ turn: session.state.turnCount, ap: session.state.ap, clues: session.state.clues.length, phase: session.state.phase, textLen: session.state.lastText.length, tools, action })
    log('turn ' + session.state.turnCount + ': AP ' + before + '→' + session.state.ap + ' clues=' + session.state.clues.length + ' phase=' + session.state.phase + ' tools=[' + tools.join(',') + ']')
  }

  log('final-call check: phase=' + session.state.phase + ' ap=' + session.state.ap + ' accuseAvailable=' + session.state.mindPalace.accuseAvailable + ' mode=' + session.state.mindPalace.mode)

  log('[6/6] 整理主张 judgeClaim')
  const target = truth.murderer?.identity ?? truth.targetAliases?.[0] ?? truth.npcs[0]?.name ?? '核心人物'
  const conclusion = truth.conclusionAliases?.[0] ?? truth.truth
  const discovered = session.state.clues.map((c) => c.text).join('；')
  const goodClaim = mode === 'win'
    ? '我认为' + target + '就是本案的真相。结论:' + conclusion + '。我引用的已发现线索:' + (discovered || '无') + '。'
    : '我认为这是一场意外,没有人需要负责。结论:死者自己失足,与在场任何人无关。我没有任何证据。'
  const reviewStart = Date.now()
  const review = await judgeClaim(session, goodClaim, callbacks)
  log('claim review (' + (Date.now() - reviewStart) + 'ms):', JSON.stringify({ targetText: review.targetText, conclusionText: review.conclusionText.slice(0, 100), citedEvidenceIds: review.citedEvidenceIds, unmappedQuotes: review.unmappedQuotes, success: review.success, targetMatched: review.targetMatched, conclusionMatched: review.conclusionMatched, evidenceMatched: review.evidenceMatched, reason: review.reason, decidedBy: review.decidedBy }))

  log('提交裁决 accuseWithClaim')
  await accuseWithClaim(session, review, callbacks)
  const ending = session.state.ending
  log('ending: ' + ending?.result + ' | ' + ending?.title)
  log('lastJudgment:', JSON.stringify(session.state.lastJudgment ?? null))

  const report = {
    mode,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date().toISOString(),
    model: process.env.LLM_MODEL,
    scene: { category: scene.category, name: scene.name },
    truth: { caseType: truth.caseType, caseName: truth.caseName, premise: truth.premise, keyEvidenceCount: truth.keyEvidence.length, minEvidenceFloor: truth.minEvidenceFloor ?? null, requiredEvidenceIds: truth.requiredEvidenceIds ?? null },
    turns,
    reasoning: { mode: session.state.mindPalace.mode, feedback: session.state.mindPalace.feedback },
    claim: { raw: goodClaim, review },
    ending,
    lastJudgment: session.state.lastJudgment ?? null,
    phase: session.state.phase,
    ap: session.state.ap,
    clues: session.state.clues.map((c) => ({ id: c.id, evidenceId: (c as { evidenceId?: string }).evidenceId, category: c.category, text: c.text, isKey: c.isKey })),
  }
  const file = join(OUT, 'engine-' + mode + '.json')
  writeFileSync(file, JSON.stringify(report, null, 2), 'utf8')
  log('saved: ' + file)

  const expected = mode === 'win' ? 'win' : 'lose'
  if (ending?.result !== expected) {
    console.error('❌ 预期 ' + expected + ',实际 ' + ending?.result)
    process.exitCode = 1
  } else {
    log('✅ 引擎路径 ' + expected + ' 通过')
  }
}

main().catch((e) => { console.error('E2E 异常:', e instanceof Error ? e.message : e); process.exit(1) })
