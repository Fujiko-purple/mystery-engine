/**
 * 回合层回归测试:turnId / submit_turn 幂等 / 失败回滚 / JudgmentEngine 接入 accuse
 * 运行:npx tsx scripts/turn-test.ts(纯逻辑,用注入的聊天传输替代真实网络)
 *
 * 覆盖 Phase 1 验收:
 * 1. 网络失败:AP/state/messages/turnId 完全回滚;
 * 2. 同一回合重复 submit:不重复线索/AP/结局(引擎 singleton + executor turnId 幂等);
 * 3. submit_turn 两阶段:校验失败不写任何状态(线索/证据/选项);
 * 4. AI 说 fail 但结构化判定 success => win;
 * 5. AI 说 success 但 target 错 => lose;
 * 6. 引用未发现证据 => lose;未发现必需证据 => 强制 lose;
 * 7. 旧 truth(无 aliases/ID)仍可判定;
 * 8. 叙事备忘录不包含完整 truth,只给证据视图。
 */

import { newSession, playerAction, accuse, generateTruth, resumeGenerateTruth } from '../src/engine/game'
import { applyTool, createInitialState } from '../src/engine/state'
import { __setChatTransportForTest, type ChatResult } from '../src/engine/llm'
import type { CaseTruth, GameState, ToolCall } from '../src/engine/types'
import { buildEvidenceSnapshot } from '../src/engine/evidence'
import { formatNarrativeMemo } from '../src/engine/prompt'

let pass = 0
let fail = 0
function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    pass++
    console.log('  ✅ ' + label)
  } else {
    fail++
    console.log('  ❌ ' + label + ' ' + detail)
  }
}

type ToolCallResult = ChatResult['toolCalls'][number]

function call(name: string, args: Record<string, unknown>, id: string): ToolCallResult {
  return {
    id,
    name,
    args,
    raw: { id, type: 'function', function: { name, arguments: JSON.stringify(args) } },
  }
}

function reply(content: string | null, toolCalls: ToolCallResult[] = []): ChatResult {
  return { content, reasoning: null, toolCalls }
}

function apply(state: GameState, name: string, args: Record<string, unknown>) {
  return applyTool(state, { name, args } as ToolCall)
}

const BODY =
  '你俯下身检查灯塔透镜,指尖摸到一道新鲜的折痕;窗外的潮声越来越近,老陈站在楼梯口,神色躲闪,他的袖口还沾着盐霜。你追问昨夜的值班记录,他却把目光移向那扇被撕去一页的日志本。'

const truth: CaseTruth = {
  caseType: 'murder',
  caseName: '雾港旧灯塔',
  premise: '守塔人深夜失踪,灯塔却照常亮起。',
  truth: '建筑师程砚利用灯塔透镜聚焦月光,配合潮汐制造延时机关,伪造了守塔人坠海的假象。',
  keyEvidence: [
    { id: 'ev-lens', evidence: '灯塔透镜上有新鲜折痕', pointsTo: '有人转动过透镜', aliases: ['透镜折痕'] },
    { id: 'ev-log', evidence: '值班日志被撕去一页', pointsTo: '有人掩盖登塔记录', aliases: ['日志缺页'] },
  ],
  npcs: [
    { name: '程砚', identity: '建筑师' },
    { name: '老陈', identity: '守塔人' },
  ],
  murderer: { identity: '程砚', motive: '掩盖工程事故' },
  method: { trick: '利用透镜与潮汐制造延时机关' },
  targetAliases: ['程砚', '建筑师'],
  conclusionAliases: ['透镜延时机关'],
  requiredEvidenceIds: ['ev-lens', 'ev-log'],
}

function makeSession(caseTruth: CaseTruth): ReturnType<typeof newSession> {
  const session = newSession()
  session.state = {
    ...createInitialState(),
    phase: 'playing',
    difficulty: '标准',
    caseName: caseTruth.caseName,
    sceneName: caseTruth.caseName,
    sceneDesc: '雾港的旧灯塔立在礁石上。',
    ap: 5,
    caseTruth,
  }
  return session
}

function withClues(state: GameState): GameState {
  return {
    ...state,
    clues: [
      { id: 'c-lens', category: '物证', text: '灯塔透镜上有新鲜折痕', isKey: true, isNew: false, evidenceId: 'ev-lens' },
      { id: 'c-log', category: '物证', text: '值班日志被撕去一页', isKey: true, isNew: false, evidenceId: 'ev-log' },
    ],
  }
}

async function main() {
  console.log('========== 回合/幂等/回滚/判定接入测试 ==========')
  console.log('')

  // 1. 网络失败回滚
  console.log('── 1. 网络失败:AP/state/messages 回滚 ──')
  {
    const session = makeSession(truth)
    const before = JSON.stringify(session.state)
    let step = 0
    __setChatTransportForTest(async () => {
      step++
      if (step === 1) {
        return reply(null, [call('add_scene_image', { scene_prompt: '灯塔内部,月光穿过透镜,尘埃在光柱里浮动' }, 'img-1')])
      }
      throw new Error('fetch failed: network down')
    })
    let threw = false
    try {
      await playerAction(session, '自由行动:检查灯塔透镜')
    } catch {
      threw = true
    }
    check('网络失败向上抛出', threw)
    check('AP 回滚到回合前', session.state.ap === 5, 'ap=' + session.state.ap)
    check('state 完全回滚(含 turnId/scenePrompt)', JSON.stringify(session.state) === before)
    check('messages 回滚为空', session.messages.length === 0, 'len=' + session.messages.length)
    check('turnId 未残留', !session.state.turnId, 'turnId=' + session.state.turnId)
  }

  // 2. 同一回合重复 submit
  console.log('')
  console.log('── 2. 同一回合重复 submit 幂等 ──')
  {
    const session = makeSession(truth)
    const submitArgs = {
      body: BODY,
      options: [{ text: '继续调查', cost: 1 }],
      clues: [{ category: '物证', text: '灯塔透镜上有新鲜折痕', ref: 'c1' }],
    }
    __setChatTransportForTest(async () =>
      reply(BODY, [
        call('submit_turn', submitArgs, 's1'),
        call('submit_turn', submitArgs, 's2'),
      ]),
    )
    await playerAction(session, '自由行动:检查灯塔透镜')
    check('回合成功且 AP 只扣一次', session.state.ap === 4, 'ap=' + session.state.ap)
    check('turnCount 只 +1', session.state.turnCount === 1, 'turn=' + session.state.turnCount)
    check('重复 submit 不重复线索', session.state.clues.length === 1, 'clues=' + session.state.clues.length)
    check('线索已关联 evidenceId=ev-lens', session.state.clues[0]?.evidenceId === 'ev-lens', String(session.state.clues[0]?.evidenceId))
    check('evidenceDiscovered 记录 ev-lens', (session.state.evidenceDiscovered ?? []).includes('ev-lens'))
    check('lastSubmitTurnId = 当前 turnId', !!session.state.turnId && session.state.lastSubmitTurnId === session.state.turnId, 'turnId=' + session.state.turnId)

    const beforeClues = session.state.clues.length
    const again = apply(session.state, 'submit_turn', { ...submitArgs, clues: [{ category: '物证', text: '另一条线索' }] })
    check('executor 层同 turn 重复提交返回 ok', again.result.ok)
    check('executor 层重复提交不新增线索', again.state.clues.length === beforeClues, 'clues=' + again.state.clues.length)
    check('反馈说明重复提交已忽略', again.result.ok && (again.result.feedback ?? '').includes('已提交过'))
  }

  // 3. 两阶段失败不写 state
  console.log('')
  console.log('── 3. submit_turn 校验失败不写 state ──')
  {
    const state = makeSession(truth).state
    const failed = apply(state, 'submit_turn', {
      body: BODY,
      options: [{ text: '继续', cost: 1 }],
      clues: [{ category: '物证', text: '灯塔透镜上有新鲜折痕' }],
      links: [{ fromRef: '[99]', toRef: '[98]', relation: '→' }],
    })
    check('无效 links 提交失败', !failed.result.ok)
    check('失败不写线索', failed.state.clues.length === 0, 'clues=' + failed.state.clues.length)
    check('失败不写 evidenceDiscovered', (failed.state.evidenceDiscovered ?? []).length === 0, JSON.stringify(failed.state.evidenceDiscovered))
    check('失败不写选项', failed.state.options.length === 0, 'options=' + failed.state.options.length)
    check('失败保留原 state 引用', failed.state === state)
  }

  // 4. AI fail => 引擎 win
  console.log('')
  console.log('── 4. JudgmentEngine 覆盖 AI:AI fail => 引擎 win ──')
  {
    const session = makeSession(truth)
    session.state = withClues({ ...session.state, evidenceDiscovered: ['ev-lens', 'ev-log'] })
    __setChatTransportForTest(async () =>
      reply('灯塔的真相被揭开,潮声吞没了最后的辩解。', [
        call(
          'accuse',
          {
            target: '建筑师程砚',
            conclusion: '他利用透镜和潮汐做了延时机关',
            evidence: '透镜折痕与日志缺页',
            citedClueIds: ['ev-lens', 'ev-log'],
            result: 'fail',
            summary: '程砚利用透镜与潮汐制造延时机关,伪造守塔人坠海。',
          },
          'a1',
        ),
      ]),
    )
    await accuse(session, '就是建筑师程砚,他利用透镜和潮汐做了延时机关', {}, { citedClueIds: ['ev-lens', 'ev-log'] })
    check('最终胜利', session.state.ending?.result === 'win', String(session.state.ending?.result))
    check('结局标题由引擎写', session.state.ending?.title === '真相大白', String(session.state.ending?.title))
    check('judgment.decidedBy=judgment-engine', session.state.lastJudgment?.decidedBy === 'judgment-engine')
    check('三个匹配条件全 true', !!session.state.lastJudgment?.targetMatched && !!session.state.lastJudgment?.conclusionMatched && !!session.state.lastJudgment?.evidenceMatched, JSON.stringify(session.state.lastJudgment))
    check('stats 由引擎统计(2/2)', session.state.ending?.stats.cluesFound === 2 && session.state.ending?.stats.keyCluesFound === 2, JSON.stringify(session.state.ending?.stats))
  }

  // 5. AI success + 错误 target => lose
  console.log('')
  console.log('── 5. AI success + 错误 target => 引擎 lose ──')
  {
    const session = makeSession(truth)
    session.state = withClues({ ...session.state, evidenceDiscovered: ['ev-lens', 'ev-log'] })
    __setChatTransportForTest(async () =>
      reply('后日谈正文。', [
        call(
          'accuse',
          {
            target: '守塔人老陈',
            conclusion: '他利用透镜和潮汐做了延时机关',
            evidence: '透镜折痕与日志缺页',
            citedClueIds: ['ev-lens', 'ev-log'],
            result: 'success',
            summary: '错误结局摘要',
          },
          'a1',
        ),
      ]),
    )
    await accuse(session, '凶手是守塔人老陈', {}, { citedClueIds: ['ev-lens', 'ev-log'] })
    check('最终失败', session.state.ending?.result === 'lose', String(session.state.ending?.result))
    check('targetMatched=false', session.state.lastJudgment?.targetMatched === false)
    check('失败原因可解释', (session.state.lastJudgment?.reason ?? '').includes('指认对象'), String(session.state.lastJudgment?.reason))
  }

  // 6. 引用未发现证据 / 未发现必需证据
  console.log('')
  console.log('── 6. 引用未发现证据 / 未发现必需证据 => lose ──')
  {
    const session = makeSession(truth)
    session.state = {
      ...session.state,
      clues: [{ id: 'c-lens', category: '物证', text: '灯塔透镜上有新鲜折痕', isKey: true, isNew: false, evidenceId: 'ev-lens' }],
      evidenceDiscovered: ['ev-lens'],
    }
    __setChatTransportForTest(async () =>
      reply('后日谈正文。', [
        call(
          'accuse',
          {
            target: '建筑师程砚',
            conclusion: '他利用透镜和潮汐做了延时机关',
            evidence: '透镜折痕与日志缺页',
            citedClueIds: ['ev-lens', 'ev-log'],
            result: 'success',
            summary: '错误结局摘要',
          },
          'a1',
        ),
      ]),
    )
    await accuse(session, '凶手是建筑师程砚', {}, { citedClueIds: ['ev-lens', 'ev-log'] })
    check('引用未发现证据最终 lose', session.state.ending?.result === 'lose', String(session.state.ending?.result))
    check('evidenceMatched=false', session.state.lastJudgment?.evidenceMatched === false)
    check('原因说明未发现证据', /尚未发现|缺少必需证据|不存在/.test(session.state.lastJudgment?.reason ?? ''), String(session.state.lastJudgment?.reason))

    const session2 = makeSession(truth)
    session2.state = {
      ...session2.state,
      clues: [{ id: 'c-lens', category: '物证', text: '灯塔透镜上有新鲜折痕', isKey: true, isNew: false, evidenceId: 'ev-lens' }],
      evidenceDiscovered: ['ev-lens'],
    }
    __setChatTransportForTest(async () =>
      reply('后日谈正文。', [
        call(
          'accuse',
          {
            target: '建筑师程砚',
            conclusion: '他利用透镜和潮汐做了延时机关',
            evidence: '透镜折痕',
            result: 'success',
            summary: '错误结局摘要',
          },
          'a1',
        ),
      ]),
    )
    await accuse(session2, '凶手是建筑师程砚')
    check('未发现必需证据(ev-log)强制 lose', session2.state.ending?.result === 'lose', String(session2.state.ending?.result))
    check('missingEvidenceIds 指向 ev-log', session2.state.lastJudgment?.missingEvidenceIds.join(',') === 'ev-log', JSON.stringify(session2.state.lastJudgment?.missingEvidenceIds))
  }

  // 7. 旧 truth 兼容
  console.log('')
  console.log('── 7. 旧 truth 兼容 ──')
  {
    const legacy: CaseTruth = {
      caseType: 'mystery',
      caseName: '旧案',
      premise: '钟表每天慢三分钟,管家却总能在整点出现。',
      truth: '管家把钥匙藏在钟表机芯里,利用报时声掩盖开锁声。',
      keyEvidence: [{ evidence: '钟表比标准时间慢三分钟', pointsTo: '有人调过钟' }],
      npcs: [
        { name: '管家', identity: '老仆' },
        { name: '小姐', identity: '委托人' },
      ],
    }
    const session = makeSession(legacy)
    session.state = { ...session.state, evidenceDiscovered: ['ev-1'] }
    __setChatTransportForTest(async () =>
      reply('旧案后日谈。', [
        call(
          'accuse',
          {
            target: '管家',
            conclusion: legacy.truth,
            evidence: '钟表比标准时间慢三分钟',
            result: 'success',
            summary: '旧案摘要',
          },
          'a1',
        ),
      ]),
    )
    await accuse(session, '管家')
    check('旧 truth 无结构化字段仍 win', session.state.ending?.result === 'win', String(session.state.ending?.result))
    check('旧 truth judged by engine', session.state.lastJudgment?.decidedBy === 'judgment-engine')
  }

  // 8. 叙事备忘录不泄露完整 truth
  console.log('')
  console.log('── 8. 叙事视图/备忘录不泄露完整 truth ──')
  {
    const session = makeSession(truth)
    const bound = apply(session.state, 'add_clue', { category: '物证', text: '灯塔透镜上有新鲜折痕' })
    const snapshot = buildEvidenceSnapshot(bound.state)
    check('add_clue 关联 evidenceId', bound.state.clues[0]?.evidenceId === 'ev-lens', String(bound.state.clues[0]?.evidenceId))
    check('add_clue 登记 discovered', snapshot.discoveredIds.includes('ev-lens'), JSON.stringify(snapshot.discoveredIds))
    check('叙事视图包含已发现证据', snapshot.narrative.some((v) => v.id === 'ev-lens' && v.discovered))
    check('导演视图包含全部证据', snapshot.director.length === 2, String(snapshot.director.length))
    const memo = formatNarrativeMemo(truth, snapshot.narrative)
    check('叙事备忘录不含完整真相句', !memo.includes(truth.truth))
    check('叙事备忘录不含凶手/手法字段', !memo.includes('凶手') && !memo.includes('手法'))
    check('叙事备忘录只给证据标题,不含 pointsTo', !memo.includes('有人转动过透镜'))
    check('叙事备忘录保留核心人物', memo.includes('程砚') && memo.includes('老陈'))
  }

  // 9. Game 状态机入口真实接入 PipelineRuntime(truth 段)
  console.log('')
  console.log('── 9. 真相段 PipelineRuntime 接入 ──')
  {
    const session = newSession()
    session.state = {
      ...session.state,
      phase: 'difficulty-select',
      caseName: truth.caseName,
      sceneName: truth.caseName,
      sceneDesc: '雾港的旧灯塔立在礁石上。',
      difficulty: '标准',
    }
    __setChatTransportForTest(async (_messages, _tools, opts) => {
      if (opts.stage === 'truth_generate') return reply(null, [call('save_case_outline', { ...truth } as unknown as Record<string, unknown>, 'truth-1')])
      if (opts.stage === 'truth_review') return reply('审查结论:PASS\n修改意见:', [])
      return reply('意外阶段:' + opts.stage, [])
    })
    const generated = await generateTruth(session, '标准', '')
    check('generateTruth 经 Runtime 返回真相', generated.caseName === truth.caseName, generated.caseName)
    check('真相写入 state.caseTruth', session.state.caseTruth?.caseName === truth.caseName, String(session.state.caseTruth?.caseName))
    check('导演阶段消息清理后不残留真相预生成提示', !session.messages.some((m) => String(m.content ?? '').includes('【真相预生成】')), String(session.messages.length))
    check('成功后无流程暂停点', session.pipelinePause === undefined)
    // FAIL → 修正路径:审查 FAIL 后 Runtime 进入 truth_revise,修正后直接接受
    const revisedTruth: CaseTruth = { ...truth, premise: truth.premise + '(修正后)' }
    const failSession = newSession()
    failSession.state = {
      ...failSession.state,
      phase: 'difficulty-select',
      caseName: truth.caseName,
      sceneName: truth.caseName,
      sceneDesc: '雾港的旧灯塔立在礁石上。',
      difficulty: '标准',
    }
    __setChatTransportForTest(async (_messages, _tools, opts) => {
      if (opts.stage === 'truth_generate') return reply(null, [call('save_case_outline', { ...truth } as unknown as Record<string, unknown>, 'fail-1')])
      if (opts.stage === 'truth_review') return reply('审查结论:FAIL\n修改意见:请补充证据', [])
      if (opts.stage === 'truth_revise') return reply(null, [call('save_case_outline', { ...revisedTruth } as unknown as Record<string, unknown>, 'fail-2')])
      return reply('意外阶段:' + opts.stage, [])
    })
    const revised = await generateTruth(failSession, '标准', '')
    check('审查 FAIL 后经 Runtime 修正并接受', revised.premise === revisedTruth.premise, revised.premise)

    let resumeError = ''
    try {
      await resumeGenerateTruth(session, { action: 'submit', input: 'x' })
    } catch (e) {
      resumeError = e instanceof Error ? e.message : String(e)
    }
    check('无暂停点时拒绝恢复', /没有可恢复/.test(resumeError), resumeError)
  }

  __setChatTransportForTest(null)
  console.log('')
  console.log('========== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ==========')
  if (fail > 0) process.exit(1)
}

main().catch((e) => {
  console.error('测试异常:', e)
  process.exit(1)
})
