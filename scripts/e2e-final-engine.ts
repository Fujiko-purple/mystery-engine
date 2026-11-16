/**
 * 最终 E2E:引擎路径(真实模型 deepseek-chat)
 * 覆盖:开局 → 行动(AP 归零)→ 线索 → 推理 → final-call → 整理主张(judgeClaim)→ 提交裁决(accuseWithClaim)
 * 运行:npx tsx scripts/e2e-final-engine.ts win|lose
 * 结果写入 logs/e2e-final/。不伪造判定:win 必须真实 review.success 才提交裁决。
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkApExhausted } from '../src/engine/state'

const ROOT = join(import.meta.dirname, '..')
const OUT = join(ROOT, 'logs', 'e2e-final')
mkdirSync(OUT, { recursive: true })

function loadEnv(): void {
  // .env 只是本地开发可选的便捷文件;交付版不预置 Key,玩家在 UI 配置提供商
  let text = ''
  try { text = readFileSync(join(ROOT, '.env'), 'utf8') } catch { /* 没有 .env 时完全依赖外部 LLM_* 环境变量 */ }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (!m) continue
    if (!process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  // 不预置厂商/模型:由调用方通过 LLM_ENDPOINT / LLM_MODEL / LLM_API_KEY 指定
  if (!process.env.LLM_ENDPOINT || !process.env.LLM_MODEL) {
    throw new Error('请设置 LLM_ENDPOINT / LLM_MODEL / LLM_API_KEY(不再有默认 DeepSeek 环境)')
  }
}
loadEnv()

/**
 * 免费/受限端点(Pollinations)会在 402 里返回「Retry after Ns」。
 * 这里只在显式配置了 LLM_RETRY_402=1 时把限流转成等待重试,不改变任何判定结果;
 * 官方端点不会命中该分支。
 */
function installRateLimitRetry(): void {
  if (process.env.LLM_RETRY_402 !== '1') return
  const original = globalThis.fetch
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const response = await original(input, init)
      if (response.status !== 402) return response
      const text = await response.clone().text()
      const retry = /Retry after (\d+)s/i.exec(text)
      const waitMs = (retry ? Number(retry[1]) : 45) * 1000 + 1500
      console.log(new Date().toISOString().slice(11, 19), '[rate-limit] 402, wait ' + Math.round(waitMs / 1000) + 's before retry ' + (attempt + 1))
      await new Promise((resolve) => setTimeout(resolve, waitMs))
    }
    return original(input, init)
  }
}
installRateLimitRetry()

const engine = await import('../src/engine/game')
const claim = await import('../src/engine/claim')
const { newSession, requestSceneOptions, enterDifficultySelect, generateTruth, startGame, playerAction, mindPalaceSubmit } = engine
const { judgeClaim, accuseWithClaim } = claim
const mode = process.argv[2] === 'lose' ? 'lose' : 'win'
const startedAt = Date.now()
const log = (...args: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...args)

type TurnRecord = { turn: number; ap: number; clues: number; phase: string; textLen: number; tools: string[]; action: string }
type Assertion = { id: string; ok: boolean; detail: string }

function reasonContradicts(success: boolean, reason: string): boolean {
  if (!String(reason ?? '').trim()) return true
  if (success) return /不成立|未达到最低证据门槛|缺少核心证据/.test(reason)
  const positive = reason.replace(/不成立|未成立|不能成立/g, '')
  return /成立|均满足|全部匹配|三项.*满足/.test(positive)
}

async function main(): Promise<void> {
  const report: Record<string, unknown> = {
    mode,
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: null,
    model: process.env.LLM_MODEL,
    assertions: [] as Assertion[],
    assertionsPassed: false,
    error: null as string | null,
  }
  const assertions: Assertion[] = []
  const assert = (id: string, ok: boolean, detail: string): void => {
    assertions.push({ id, ok, detail })
    if (!ok) throw new Error('断言失败 [' + id + ']: ' + detail)
  }

  try {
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
    report.scene = { category: scene.category, name: scene.name }
    log('scene:', scene.category, scene.name)

    log('[2/6] enterDifficultySelect + generateTruth')
    enterDifficultySelect(session)
    const truth = await generateTruth(session, '标准', '', {})
    const requiredIds = (truth.requiredEvidenceIds ?? []).map((id) => String(id ?? '').trim()).filter(Boolean)
    const actionTargetIds = requiredIds.length
      ? requiredIds
      : truth.keyEvidence.map((item, index) => String(item.id ?? '').trim() || 'ev-' + (index + 1))
    const evidenceById = new Map<string, { evidence: string; pointsTo?: string; unlock?: { requiredScene?: string; requiredNpc?: string } }>()
    truth.keyEvidence.forEach((item, index) => {
      const id = String(item.id ?? '').trim() || 'ev-' + (index + 1)
      evidenceById.set(id, item as { evidence: string; pointsTo?: string; unlock?: { requiredScene?: string; requiredNpc?: string } })
    })
    report.truth = {
      caseType: truth.caseType,
      caseName: truth.caseName,
      premise: truth.premise,
      keyEvidenceCount: truth.keyEvidence.length,
      keyEvidence: truth.keyEvidence.map((item) => ({ id: item.id, evidence: item.evidence, pointsTo: item.pointsTo })),
      minEvidenceFloor: truth.minEvidenceFloor ?? null,
      requiredEvidenceIds: truth.requiredEvidenceIds ?? null,
    }
    log('truth:', truth.caseType, truth.caseName, 'keyEvidence=' + truth.keyEvidence.length, 'minEvidenceFloor=' + (truth.minEvidenceFloor ?? 'default'), 'required=' + JSON.stringify(requiredIds))

    log('[3/6] startGame')
    await startGame(session, '标准', callbacks)
    const apOverride = Number(process.env.E2E_AP_OVERRIDE ?? 0)
    if (Number.isFinite(apOverride) && apOverride > 0) {
      session.state = { ...session.state, ap: apOverride, maxAp: Math.max(session.state.maxAp, apOverride) }
      log('E2E_AP_OVERRIDE: ap=' + session.state.ap + ' maxAp=' + session.state.maxAp)
    }
    log('opening: phase=' + session.state.phase + ' ap=' + session.state.ap + ' clues=' + session.state.clues.length + ' text=' + session.state.lastText.length)

    const genericActions = [
      '自由行动:仔细检查现场最明显的痕迹,包括地面、桌面和死者周围',
      '自由行动:询问在场的关键人物案发前后的行踪与所见',
      '自由行动:检查现场的门窗、锁具与可能的出入路径',
      '自由行动:查看与案件有关的记录、信件或账本',
      '自由行动:再次盘问最可疑的人,用已有矛盾施压',
    ]
    const nextAction = (step: number): string => {
      const discovered = new Set(session.state.evidenceDiscovered ?? [])
      const missingTargets = actionTargetIds.filter((id) => !discovered.has(id))
      if (missingTargets.length) {
        const id = missingTargets[0]
        const evidence = evidenceById.get(id)
        const label = String(evidence?.evidence ?? id).replace(/\s+/g, ' ').slice(0, 64)
        const unlockedScene = evidence?.unlock?.requiredScene
        const npc = evidence?.unlock?.requiredNpc
        const sceneHint = unlockedScene && unlockedScene !== session.state.sceneName ? '我前往「' + unlockedScene + '」,' : ''
        return (
          '自由行动:' + sceneHint + '我直接检查与「' + label + '」对应的具体物证/记录' +
          (npc ? ',并找到' + npc + '确认' : ',并向在场的人确认') +
          ';把新看到的关键事实记下来。'
        )
      }
      return genericActions[step % genericActions.length]
    }

    log('[4/6] 行动 + reasoning(AP→0)')
    let step = 0
    while (session.state.phase === 'playing' && session.state.ap > 0) {
      if (step >= Number(process.env.E2E_MAX_TURNS ?? 24)) throw new Error('行动轮数超过 ' + (process.env.E2E_MAX_TURNS ?? 24) + ',仍未耗尽 AP')
      if (step === 2) {
        const cluesForReasoning = session.state.clues.slice(0, 4).map((c) => c.text).join('；')
        const hypothesis = '我认为案件的关键在于:' + truth.premise.slice(0, 50) + '。已掌握的线索:' + (cluesForReasoning || '目前线索有限') + '。'
        log('[reasoning] submit')
        await mindPalaceSubmit(session, hypothesis, callbacks)
        log('reasoning: mode=' + session.state.mindPalace.mode + ' feedback=' + session.state.mindPalace.feedback.slice(0, 120).replace(/\n/g, ' '))
        report.reasoning = { mode: session.state.mindPalace.mode, feedback: session.state.mindPalace.feedback }
      }
      tools = []
      const action = nextAction(step)
      const before = session.state.ap
      await playerAction(session, action, callbacks)
      turns.push({ turn: session.state.turnCount, ap: session.state.ap, clues: session.state.clues.length, phase: session.state.phase, textLen: session.state.lastText.length, tools, action })
      log('turn ' + session.state.turnCount + ': AP ' + before + '→' + session.state.ap + ' clues=' + session.state.clues.length + ' discovered=' + JSON.stringify(session.state.evidenceDiscovered ?? []) + ' phase=' + session.state.phase + ' tools=[' + tools.join(',') + ']')
      if (session.state.ending) throw new Error('调查中途结束:' + session.state.ending.result)
      // 终局验收专用:证据齐后把剩余 AP 归零,直接进入 final-call;AP 经济由单测覆盖,不伪造判定
      if (process.env.E2E_FORCE_FINAL === '1' && (mode === 'lose' ? step >= 2 : actionTargetIds.every((id) => (session.state.evidenceDiscovered ?? []).includes(id)))) {
        session.state = checkApExhausted({ ...session.state, ap: 0 })
        log('E2E_FORCE_FINAL: 证据齐,AP=0 → ' + session.state.phase)
      }
      step++
    }
    report.turns = turns

    log('final-call check: phase=' + session.state.phase + ' ap=' + session.state.ap + ' accuseAvailable=' + session.state.mindPalace.accuseAvailable + ' mode=' + session.state.mindPalace.mode)
    // AP 归零且指控入口已开放即视为终局就绪:complete 推理会让 accuseAvailable=true 而不强制切 final-call
    assert('final-call-or-accuse-ready', session.state.phase === 'final-call' || (session.state.ap <= 0 && session.state.mindPalace.accuseAvailable), '预期 final-call 或 AP=0+accuseAvailable,实际 phase=' + session.state.phase + ' ap=' + session.state.ap + ' accuseAvailable=' + session.state.mindPalace.accuseAvailable)
    assert('ap-zero', session.state.ap <= 0, '预期 AP<=0,实际 ' + session.state.ap)

    const discoveredIds = [...(session.state.evidenceDiscovered ?? [])]
    const expectedMissing = requiredIds.filter((id) => !discoveredIds.includes(id))
    const discoveredRequiredIds = requiredIds.filter((id) => discoveredIds.includes(id))
    report.discoveredEvidenceIds = discoveredIds
    report.requiredEvidenceIds = requiredIds
    report.missingRequiredEvidenceIds = expectedMissing
    log('discovered evidence: ' + JSON.stringify(discoveredIds) + ' | required=' + JSON.stringify(requiredIds) + ' | missing=' + JSON.stringify(expectedMissing))

    log('[5/6] 整理主张 judgeClaim')
    const target = truth.murderer?.identity ?? truth.targetAliases?.[0] ?? truth.npcs[0]?.name ?? '核心人物'
    const conclusion = truth.conclusionAliases?.[0] ?? truth.truth
    const citedLabels = discoveredRequiredIds
      .map((id) => evidenceById.get(id)?.evidence ?? id)
      .slice(0, 4)
      .join('；')
    const goodClaim = mode === 'win'
      ? '我认为' + target + '就是本案的真相。结论:' + String(conclusion).slice(0, 300) + '。关键依据:' + (citedLabels || '已发现证据') + '。'
      : '我认为这是一场意外,没有人需要负责。结论:死者自己失足,与在场任何人无关。我没有任何证据。'
    const reviewStart = Date.now()
    const review = await judgeClaim(session, goodClaim, callbacks, mode === 'win' ? discoveredRequiredIds : [])
    report.claim = { raw: goodClaim, review }
    log('claim review (' + (Date.now() - reviewStart) + 'ms):', JSON.stringify({ targetText: review.targetText, conclusionText: review.conclusionText.slice(0, 100), citedEvidenceIds: review.citedEvidenceIds, unmappedQuotes: review.unmappedQuotes, success: review.success, targetMatched: review.targetMatched, conclusionMatched: review.conclusionMatched, evidenceMatched: review.evidenceMatched, missingEvidenceIds: review.missingEvidenceIds, discoveredEvidenceCount: review.discoveredEvidenceCount, evidenceFloor: review.evidenceFloor, reason: review.reason, decidedBy: review.decidedBy }))

    assert('review-success-expected', mode === 'win' ? review.success === true : review.success === false, '预期 success=' + (mode === 'win') + ',实际 ' + review.success + '; reason=' + review.reason)
    assert('review-missing-matches', JSON.stringify(review.missingEvidenceIds ?? []) === JSON.stringify(expectedMissing), 'review.missingEvidenceIds=' + JSON.stringify(review.missingEvidenceIds ?? []) + ' / expected=' + JSON.stringify(expectedMissing))
    assert('review-reason-consistent', !reasonContradicts(review.success, review.reason), 'reason 与 success=' + review.success + ' 矛盾:' + review.reason)
    assert('review-floor-audit', review.evidenceFloor === Math.max(0, Math.floor(Number(truth.minEvidenceFloor ?? 1))) && review.discoveredEvidenceCount === discoveredIds.length, 'floor=' + review.evidenceFloor + ' / count=' + review.discoveredEvidenceCount + ' / actual=' + discoveredIds.length)

    log('提交裁决 accuseWithClaim')
    await accuseWithClaim(session, review, callbacks)
    const ending = session.state.ending
    const lastJudgment = session.state.lastJudgment ?? null
    report.ending = ending
    report.lastJudgment = lastJudgment
    report.phase = session.state.phase
    report.ap = session.state.ap
    report.clues = session.state.clues.map((c) => ({ id: c.id, evidenceId: (c as { evidenceId?: string }).evidenceId, category: c.category, text: c.text, isKey: c.isKey }))
    log('ending: ' + ending?.result + ' | ' + ending?.title)
    log('lastJudgment:', JSON.stringify(lastJudgment))

    assert('ending-result', ending?.result === (mode === 'win' ? 'win' : 'lose'), '预期 ' + (mode === 'win' ? 'win' : 'lose') + ',实际 ' + ending?.result)
    assert('phase-ended', session.state.phase === 'ended', '预期 ended,实际 ' + session.state.phase)
    assert('judgment-present', !!lastJudgment, 'lastJudgment 为空')
    const finalJudgmentMissing = lastJudgment?.missingEvidenceIds ?? []
    assert('judgment-missing-matches', JSON.stringify(finalJudgmentMissing) === JSON.stringify(expectedMissing), 'lastJudgment.missingEvidenceIds=' + JSON.stringify(finalJudgmentMissing) + ' / required diff=' + JSON.stringify(expectedMissing))
    assert('judgment-success-consistent', lastJudgment?.success === (mode === 'win'), 'lastJudgment.success=' + lastJudgment?.success)
    assert('judgment-reason-consistent', !reasonContradicts(!!lastJudgment?.success, lastJudgment?.reason ?? ''), 'reason 与 success 矛盾:' + lastJudgment?.reason)
    const expectedFloor = Math.max(0, Math.floor(Number(truth.minEvidenceFloor ?? 1)))
    assert('judgment-floor-audit', lastJudgment?.discoveredEvidenceCount === discoveredIds.length && lastJudgment?.evidenceFloor === expectedFloor && lastJudgment?.evidenceFloorMet === (discoveredIds.length >= expectedFloor), 'count=' + lastJudgment?.discoveredEvidenceCount + ' floor=' + lastJudgment?.evidenceFloor + ' met=' + lastJudgment?.evidenceFloorMet + ' / actualCount=' + discoveredIds.length + ' expectedFloor=' + expectedFloor)

    report.assertionsPassed = assertions.length > 0 && assertions.every((item) => item.ok)
  } catch (e) {
    report.error = e instanceof Error ? e.message : String(e)
  } finally {
    report.finishedAt = new Date().toISOString()
    report.assertions = assertions
    report.assertionsPassed = !report.error && assertions.length > 0 && assertions.every((item) => item.ok)
    const file = join(OUT, 'engine-' + mode + '.json')
    writeFileSync(file, JSON.stringify(report, null, 2), 'utf8')
    log('saved: ' + file)
  }

  if (report.error) {
    console.error('❌ ' + report.error)
    process.exitCode = 1
    return
  }
  log('✅ 引擎路径 ' + mode + ' 通过;断言 ' + assertions.length + '/' + assertions.length)
}

main().catch((e) => { console.error('E2E 异常:', e instanceof Error ? e.message : e); process.exit(1) })
