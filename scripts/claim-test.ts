import { newSession, type GameSession } from '../src/engine/game'
import { judgeClaim } from '../src/engine/claim'
import { __setChatTransportForTest } from '../src/engine/llm'
import { accuse } from '../src/engine/tools/accuse'
import type { CaseTruth, ClaimVerdict } from '../src/engine/types'

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) {
    pass++
    console.log('  ✅ ' + name)
  } else {
    fail++
    console.log('  ❌ ' + name + (detail ? ' -> ' + detail : ''))
  }
}

const truth: CaseTruth = {
  caseType: 'murder',
  caseName: '测试',
  premise: '书房密室',
  truth: '管家用备用钥匙进入书房',
  keyEvidence: [{ id: 'ev-1', evidence: '备用钥匙磨损', pointsTo: '管家使用过' }],
  npcs: [{ name: '管家', identity: '老仆', secret: '他藏了钥匙' }],
  murderer: { identity: '管家', motive: '遗产' },
  method: { trick: '备用钥匙' },
  minEvidenceFloor: 1,
}

function makeSession(t: CaseTruth, discovered: string[]): GameSession {
  const session = newSession()
  session.state = {
    ...session.state,
    phase: 'playing',
    caseTruth: t,
    evidenceDiscovered: discovered,
    turnCount: 3,
    clues: discovered.map((id, index) => ({
      id: 'c' + (index + 1),
      category: '物证' as const,
      text: t.keyEvidence.find((item) => item.id === id)?.evidence ?? id,
      isNew: false,
      isKey: false,
      evidenceId: id,
    })),
  }
  return session
}

type JudgeArgs = {
  targetText?: string
  conclusionText?: string
  citedEvidenceIds?: string[]
  unmappedQuotes?: string[]
  verdict?: 'win' | 'lose'
  targetMatched?: boolean
  conclusionMatched?: boolean
  evidenceMatched?: boolean
  reason?: string
}

let lastOpts: { stage?: string; runId?: string; turn?: number } | null = null
let calls = 0

function installTransport(argsOf: (messages: unknown[]) => JudgeArgs): void {
  __setChatTransportForTest(((messages: unknown[], _tools: unknown, opts: { stage?: string; runId?: string; turn?: number }) => {
    calls++
    lastOpts = opts
    if (opts.stage !== 'judge_claim') {
      return Promise.resolve({ content: null, reasoning: null, toolCalls: [] })
    }
    return Promise.resolve({
      content: null,
      reasoning: null,
      toolCalls: [
        {
          id: 'tc1',
          name: 'submit_verdict',
          args: argsOf(messages),
          raw: {} as never,
        },
      ],
    })
  }) as never)
}

const winArgs = (reason: string): JudgeArgs => ({
  targetText: '管家',
  conclusionText: '用备用钥匙进入书房',
  citedEvidenceIds: ['ev-1'],
  unmappedQuotes: [],
  verdict: 'win',
  targetMatched: true,
  conclusionMatched: true,
  evidenceMatched: true,
  reason,
})

function pendingVerdict(over: Partial<ClaimVerdict> = {}): ClaimVerdict {
  return {
    success: true,
    reason: '指控成立',
    targetMatched: true,
    conclusionMatched: true,
    evidenceMatched: true,
    citedClueIds: ['ev-1'],
    confidence: 0.9,
    decidedBy: 'ai-judge',
    ...over,
  }
}

async function main(): Promise<void> {
  console.log('\n── 原有判定 AI 契约 ──')
  installTransport((messages) => {
    const noEvidence = JSON.stringify(messages).includes('【已发现证据】\n(无)')
    return {
      ...winArgs(noEvidence ? '没有已发现证据' : '目标与结论匹配'),
      verdict: noEvidence ? 'lose' : 'win',
      targetMatched: !noEvidence,
      conclusionMatched: !noEvidence,
      evidenceMatched: !noEvidence,
    }
  })
  const s = makeSession(truth, ['ev-1'])
  const r = await judgeClaim(s, '我认为是管家用备用钥匙进入书房')
  check('一次调用完成理解+判定', calls === 1, 'calls=' + calls)
  check('解析出指认对象', r.targetText === '管家', r.targetText)
  check('过滤不存在的证据 ID', r.citedEvidenceIds.length === 1 && r.citedEvidenceIds[0] === 'ev-1', JSON.stringify(r.citedEvidenceIds))
  check('判定 AI 返回 win', r.success === true, r.reason)
  check('判定记录 decidedBy=ai-judge', r.decidedBy === 'ai-judge', r.decidedBy)
  check('judgeClaim 传入 runId/turn(LC-12)', lastOpts?.runId === s.runId && lastOpts?.turn === s.state.turnCount, JSON.stringify(lastOpts))
  const none = makeSession(truth, [])
  const nv = await judgeClaim(none, '我认为是管家')
  check('判定 AI 无证据时判 lose', !nv.success && !nv.evidenceMatched, nv.reason)

  console.log('\n── floor / requiredMissing / reason 合成 ──')
  const floorTruth: CaseTruth = {
    ...truth,
    minEvidenceFloor: 2,
    keyEvidence: [
      { id: 'ev-1', evidence: '备用钥匙磨损', pointsTo: '管家使用过' },
      { id: 'ev-2', evidence: '账本缺页', pointsTo: '管家挪用遗产' },
    ],
  }
  installTransport(() => winArgs('目标、结论与证据三项均满足'))
  const floorSession = makeSession(floorTruth, ['ev-1'])
  const floorReview = await judgeClaim(floorSession, '我认为是管家')
  check('未达 floor 时 success=false', floorReview.success === false, floorReview.reason)
  check('未达 floor 时 evidenceMatched=false', floorReview.evidenceMatched === false)
  check('未达 floor 的 reason 由结构化字段合成', floorReview.reason === '已发现证据 1/2，未达到最低证据门槛', floorReview.reason)
  check('未达 floor 不进 missingEvidenceIds', JSON.stringify(floorReview.missingEvidenceIds) === '[]', JSON.stringify(floorReview.missingEvidenceIds))
  check('ClaimReview 暴露 discoveredEvidenceCount/evidenceFloor', floorReview.discoveredEvidenceCount === 1 && floorReview.evidenceFloor === 2, JSON.stringify({ count: floorReview.discoveredEvidenceCount, floor: floorReview.evidenceFloor }))

  const requiredTruth: CaseTruth = {
    ...truth,
    minEvidenceFloor: 1,
    keyEvidence: [
      { id: 'ev-1', evidence: '备用钥匙磨损', pointsTo: '管家使用过' },
      { id: 'ev-2', evidence: '账本缺页', pointsTo: '管家挪用遗产' },
    ],
    requiredEvidenceIds: ['ev-1', 'ev-2'],
  }
  installTransport(() => winArgs('目标、结论与证据三项均满足'))
  const requiredSession = makeSession(requiredTruth, ['ev-1'])
  const requiredReview = await judgeClaim(requiredSession, '我认为是管家')
  check('缺 required 时 success=false', requiredReview.success === false, requiredReview.reason)
  check('缺 required 时 evidenceMatched=false', requiredReview.evidenceMatched === false)
  check('缺 required 的 reason 指出缺失证据', requiredReview.reason === '缺少核心证据：ev-2', requiredReview.reason)
  check('缺 required 写入 missingEvidenceIds', JSON.stringify(requiredReview.missingEvidenceIds) === '["ev-2"]', JSON.stringify(requiredReview.missingEvidenceIds))

  const zeroTruth: CaseTruth = { ...truth, minEvidenceFloor: 0, keyEvidence: [{ id: 'ev-1', evidence: '备用钥匙磨损', pointsTo: '管家使用过' }], requiredEvidenceIds: [] }
  installTransport(() => winArgs('零证据案件凭结论成立'))
  const zeroReview = await judgeClaim(makeSession(zeroTruth, []), '我认为是管家')
  check('minEvidenceFloor=0 可凭结论成立', zeroReview.success === true, zeroReview.reason)
  check('minEvidenceFloor=0 保留 0(不被抬到 1)', zeroReview.evidenceFloor === 0, String(zeroReview.evidenceFloor))
  check('minEvidenceFloor=0 时 discoveredEvidenceCount=0', zeroReview.discoveredEvidenceCount === 0, String(zeroReview.discoveredEvidenceCount))

  console.log('\n── accuse pending 路径 missingEvidenceIds / 审计字段 ──')
  const accuseTruth: CaseTruth = {
    ...truth,
    minEvidenceFloor: 1,
    keyEvidence: [
      { id: 'ev-1', evidence: '备用钥匙磨损', pointsTo: '管家使用过' },
      { id: 'ev-2', evidence: '账本缺页', pointsTo: '管家挪用遗产' },
    ],
    requiredEvidenceIds: ['ev-1', 'ev-2'],
  }
  const accuseState = makeSession(accuseTruth, ['ev-1'])
  accuseState.state = { ...accuseState.state, turnId: 't1', pendingClaimVerdict: pendingVerdict() }
  const accused = accuse.executor(accuseState.state, {
    target: '管家',
    conclusion: '用备用钥匙进入书房',
    evidence: '备用钥匙磨损',
    summary: '结局摘要',
  })
  const judged = accused.state.lastJudgment
  check('pending 路径 missingEvidenceIds 由 required+discovered 计算', JSON.stringify(judged?.missingEvidenceIds) === '["ev-2"]', JSON.stringify(judged?.missingEvidenceIds))
  check('pending 路径缺 required 时 success=false', judged?.success === false, String(judged?.success))
  check('pending 路径 reason 指出缺失证据', judged?.reason === '缺少核心证据：ev-2', judged?.reason)
  check('JudgmentRecord 记录 discoveredEvidenceCount', judged?.discoveredEvidenceCount === 1, String(judged?.discoveredEvidenceCount))
  check('JudgmentRecord 记录 evidenceFloor', judged?.evidenceFloor === 1, String(judged?.evidenceFloor))
  check('JudgmentRecord 记录 evidenceFloorMet', judged?.evidenceFloorMet === true, String(judged?.evidenceFloorMet))

  const floorZeroState = makeSession({ ...truth, minEvidenceFloor: 0, requiredEvidenceIds: [] }, [])
  floorZeroState.state = { ...floorZeroState.state, turnId: 't2', pendingClaimVerdict: pendingVerdict({ citedClueIds: [] }) }
  const zeroAccused = accuse.executor(floorZeroState.state, {
    target: '管家',
    conclusion: '用备用钥匙进入书房',
    evidence: '无',
    summary: '零证据结局',
  })
  const zeroJudged = zeroAccused.state.lastJudgment
  check('pending 路径 floor=0 可通过', zeroJudged?.success === true, zeroJudged?.reason)
  check('pending 路径 floor=0 审计字段正确', zeroJudged?.evidenceFloor === 0 && zeroJudged?.evidenceFloorMet === true && zeroJudged?.discoveredEvidenceCount === 0, JSON.stringify(zeroJudged))

  __setChatTransportForTest(null)
  console.log('\n========== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ==========')
  if (fail) process.exit(1)
}

main().catch((e) => {
  __setChatTransportForTest(null)
  console.error(e)
  process.exit(1)
})
