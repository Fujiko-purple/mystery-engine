/**
 * 完整 NarrativeTranscript 契约测试(纯逻辑,不调真实 API)
 * 覆盖:
 * - 玩家输入/正文原文完整保留,工具协议与选项列表不进入 transcript;
 * - 叙事阶段 messages 由 transcript 全量重建,长局不触发 NarrativeMemory 压缩;
 * - 推理/最终指控的玩家原文进入 transcript;
 * - 失败回滚 transcript;
 * - 旧快照消息可反推 transcript。
 */
import { newSession, playerAction, mindPalaceSubmit, accuse } from '../src/engine/game'
import { createInitialState } from '../src/engine/tools/shared'
import { __setChatTransportForTest, type ChatResult } from '../src/engine/llm'
import type { CaseTruth } from '../src/engine/types'
import {
  appendTranscriptEntry,
  transcriptFromMessages,
  transcriptToMessages,
} from '../src/engine/transcript'

let passed = 0
let failed = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) { passed++; console.log('  ✅ ' + name) }
  else { failed++; console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')) }
}

const truth: CaseTruth = {
  caseType: 'mystery',
  caseName: '雾港旧灯塔',
  premise: '灯塔在无人值守的夜里亮起了不该亮的光',
  truth: '守塔人用透镜与潮汐制造了延时机关,掩盖自己私藏走私货的事实',
  keyEvidence: [
    { id: 'ev-lens', evidence: '透镜上有新鲜折痕', pointsTo: '有人动过透镜' },
    { id: 'ev-log', evidence: '值班日志被撕去一页', pointsTo: '有人掩盖登塔记录' },
  ],
  npcs: [{ name: '老陈', identity: '守塔人', secret: '私藏走私货' }],
  minEvidenceFloor: 1,
  requiredEvidenceIds: ['ev-lens'],
}

function makeSession(): ReturnType<typeof newSession> {
  const session = newSession()
  session.state = {
    ...createInitialState(),
    phase: 'playing',
    difficulty: '标准',
    caseName: truth.caseName,
    sceneName: truth.caseName,
    sceneDesc: '雾港的旧灯塔立在礁石上。',
    ap: 99,
    maxAp: 99,
    caseTruth: truth,
    options: [{ id: 'A', kind: 'action', text: '继续调查', cost: 1 }],
  }
  return session
}

function reply(bodyText: string, toolName: string, args: Record<string, unknown>, id: string): ChatResult {
  return {
    content: bodyText,
    reasoning: null,
    toolCalls: [{
      id, name: toolName, args,
      raw: { id, type: 'function', function: { name: toolName, arguments: JSON.stringify(args) } },
    }],
  }
}

async function main(): Promise<void> {
  console.log('========== NarrativeTranscript 完整上下文测试 ==========')

  console.log('\n── 1. 普通回合:原文完整保留,工具协议不进入 transcript ──')
  {
    const session = makeSession()
    let turn = 0
    __setChatTransportForTest(async () => {
      turn++
      const bodyText = '你俯下身检查透镜,指尖摸到一道新鲜的折痕。\n老陈压低声音说:「第三夜我什么也没看见,日志本本来就在那里。」\n他的袖口还沾着盐霜,你注意到他的目光一直躲向那扇被撕去一页的日志本。'
      return reply(bodyText, 'submit_turn', { body: bodyText, options: [{ text: '继续调查', cost: 1 }] }, 's' + turn)
    })
    const action = '自由行动:检查灯塔透镜\n顺便看看窗台的盐霜'
    await playerAction(session, action)
    check('transcript 记录 1 条', session.transcript.length === 1, String(session.transcript.length))
    check('玩家输入原文完整(含换行)', session.transcript[0]?.player === '【行动】玩家:' + action, JSON.stringify(session.transcript[0]?.player))
    check('正文完整保留', String(session.transcript[0]?.narration ?? '').includes('第三夜我什么也没看见'))
    check('messages 只含 user/assistant 对', session.messages.length === 2 && session.messages.every((m) => m.role === 'user' || m.role === 'assistant'), JSON.stringify(session.messages.map((m) => m.role)))
    check('messages 不含工具协议', !session.messages.some((m) => String(m.content ?? '').includes('【本回合协议】')))
    check('messages 不含工具消息', !session.messages.some((m) => m.role === 'tool'))
    check('transcript 模式不产生 NarrativeMemory', session.narrativeMemory === undefined)
  }

  console.log('\n── 2. 长局:20 回合仍全量保留,不压缩 ──')
  {
    const session = makeSession()
    let turn = 0
    __setChatTransportForTest(async () => {
      turn++
      const bodyText = '第' + turn + '回合正文:' + '你沿着潮湿的石阶往下走,墙缝里渗着冷风。'.repeat(4)
      return reply(bodyText, 'submit_turn', { body: bodyText, options: [{ text: '继续调查', cost: 1 }] }, 'l' + turn)
    })
    for (let i = 0; i < 20; i++) {
      await playerAction(session, '自由行动:第' + (i + 1) + '次调查灯塔')
    }
    check('transcript 记录 20 条', session.transcript.length === 20, String(session.transcript.length))
    check('messages 保留 40 条(20 对)', session.messages.length === 40, String(session.messages.length))
    check('第 1 回合玩家输入仍在', session.transcript[0]?.player.includes('第1次调查灯塔'))
    check('第 1 回合正文仍在', session.transcript[0]?.narration.includes('第1回合正文'))
    check('长局不产生 NarrativeMemory', session.narrativeMemory === undefined)
    check('messages 不含工具/协议残留', !session.messages.some((m) => m.role === 'tool' || String(m.content ?? '').includes('【本回合协议】')))
  }

  console.log('\n── 3. 推理 / 最终指控:玩家原文进入 transcript ──')
  {
    const session = makeSession()
    __setChatTransportForTest(async (_messages, _tools, opts) => {
      if (opts.stage === 'reasoning') {
        return reply('主人公在心里把线索串起来。', 'feedback_mind_palace', { mode: 'guide', feedback: '还差一条关键证据' }, 'r1')
      }
      return reply('真相在灯下摊开。', 'accuse', { target: '老陈', conclusion: '延时机关', evidence: '透镜折痕', summary: '真相大白' }, 'a1')
    })
    const hypothesis = '我认为老陈在灯塔里做了手脚,他提到第三夜时眼神躲闪。'
    await mindPalaceSubmit(session, hypothesis)
    check('推理回合记录 1 条', session.transcript.length === 1, String(session.transcript.length))
    check('推理玩家原文完整', session.transcript[0]?.player === '【推理】玩家:' + hypothesis, JSON.stringify(session.transcript[0]?.player))
    check('推理回合 stage=reasoning', session.transcript[0]?.stage === 'reasoning')
    const accusation = '我指认老陈。他用透镜和潮汐制造延时机关,证据是透镜上的折痕。'
    await accuse(session, accusation)
    check('指控回合记录第 2 条', session.transcript.length === 2, String(session.transcript.length))
    check('指控玩家原文完整', session.transcript[1]?.player === '【最终指控】玩家:' + accusation, JSON.stringify(session.transcript[1]?.player))
    check('指控回合 stage=accuse', session.transcript[1]?.stage === 'accuse')
  }

  console.log('\n── 4. 失败回滚 transcript ──')
  {
    const session = makeSession()
    let turn = 0
    __setChatTransportForTest(async () => {
      turn++
      const bodyText = '正常的第' + turn + '回合正文。'
      return reply(bodyText, 'submit_turn', { body: bodyText, options: [{ text: '继续调查', cost: 1 }] }, 'ok' + turn)
    })
    await playerAction(session, '自由行动:第一次调查')
    const before = session.transcript.length
    __setChatTransportForTest(async () => { throw new Error('模拟网络失败') })
    let threw = false
    try { await playerAction(session, '自由行动:第二次调查') } catch { threw = true }
    check('异常向上抛出', threw)
    check('transcript 回滚到失败前', session.transcript.length === before, String(session.transcript.length))
    check('messages 回滚到失败前', session.messages.length === before * 2, String(session.messages.length))
  }

  console.log('\n── 5. 旧快照消息反推 transcript ──')
  {
    const messages = [
      { role: 'user' as const, content: '【行动】玩家:检查门窗' },
      { role: 'assistant' as const, content: '门锁有撬动痕迹。' },
      { role: 'user' as const, content: '【推理】玩家:我认为是内部人员。' },
      { role: 'assistant' as const, content: '主人公若有所思。' },
    ]
    const entries = transcriptFromMessages(messages)
    check('反推 2 条', entries.length === 2, String(entries.length))
    check('保留玩家原文', entries[0]?.player === '【行动】玩家:检查门窗')
    check('保留正文', entries[1]?.narration === '主人公若有所思。')
    const roundTrip = transcriptToMessages(entries)
    check('round-trip 消息数一致', roundTrip.length === 4, String(roundTrip.length))
  }

  console.log('\n── 6. append 不原地修改 ──')
  {
    const base = [] as ReturnType<typeof appendTranscriptEntry>
    const next = appendTranscriptEntry(base, { turnId: 't1', turnNumber: 1, stage: 'turn', player: 'p', narration: 'n' })
    check('append 返回新数组', base.length === 0 && next.length === 1)
    check('createdAt 自动补齐', typeof next[0]?.createdAt === 'number' && next[0].createdAt > 0)
  }

  __setChatTransportForTest(null)
  console.log('\n========== 结果: ' + passed + ' 通过 / ' + failed + ' 失败 ==========')
  if (failed > 0) process.exitCode = 1
}

main().catch((e) => { console.error(e); process.exit(1) })
