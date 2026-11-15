/**
 * QA-D 故障注入 / 持久化回归（纯逻辑 + fetch/localStorage mock，不调真实 API）
 * 运行:npx tsx scripts/qa-failure-test.ts
 *
 * 覆盖:
 * 1. 超时 / 4xx / 网络失败:chatCompletion 错误 + runTurn 完整回滚
 * 2. 非法 SSE JSON / 非法工具参数 JSON
 * 3. 重复 submit / 部分提交:幂等与两阶段原子性
 * 4. 日志失败:append/clear 网络拒绝或 5xx 不影响游戏调用方
 * 5. 刷新恢复:LLM profiles/routing、pipeline topology 的 localStorage 往返
 * 6. 档案失败:读取/保存/删除 500、坏 JSON、网络拒绝
 * 7. 路由失效:stage/role/selection 逐级回退 + 损坏 routing 兜底
 */

import { newSession, playerAction, type GameSession } from '../src/engine/game'
import { applyTool, createInitialState } from '../src/engine/state'
import { __setChatTransportForTest, chatCompletion, type ChatResult } from '../src/engine/llm'
import type { GameState, ToolCall } from '../src/engine/types'
import type { LlmConfig } from '../src/config'
import {
  loadLlmProfiles,
  resolveLlmChoice,
  saveLlmProfiles,
  saveLlmRouting,
  loadLlmRouting,
  type LlmProfilesState,
  type LlmRouting,
} from '../src/config'
import {
  createDefaultPipeline,
  loadPipelineTopology,
  savePipelineTopology,
} from '../src/governance/stage-registry'
import { getArchive, saveArchiveEntry, deleteArchiveEntry, migrateLegacyArchive, type ArchiveEntry } from '../src/archive'
import { logAppend, logChat, logClear, traceAppend, traceClear, turnAppend } from '../src/log'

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

const QA_TRUTH = {
  caseType: 'mystery' as const,
  caseName: 'QA 故障案',
  premise: '一处足够长的测试谜题描述,用于通过最小长度校验条件。',
  truth: '一处足够长的测试真相解释,用于通过最小长度校验条件。',
  keyEvidence: [{ id: 'ev-qa', evidence: '测试证据', pointsTo: '指向真相' }],
  npcs: [{ name: '测试角色', identity: '关系人' }],
}

function makePlaying(extra: Partial<GameState> = {}): GameState {
  return {
    ...createInitialState(),
    phase: 'playing',
    difficulty: '标准',
    caseName: QA_TRUTH.caseName,
    sceneName: 'QA 现场',
    sceneDesc: 'QA 测试现场',
    caseTruth: QA_TRUTH,
    ...extra,
  }
}

function makeSession(): GameSession {
  const session = newSession()
  session.state = makePlaying()
  return session
}

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size },
    clear() { values.clear() },
    getItem(key: string) { return values.get(key) ?? null },
    key(index: number) { return [...values.keys()][index] ?? null },
    removeItem(key: string) { values.delete(key) },
    setItem(key: string, value: string) { values.set(key, String(value)) },
  }
}

async function withFetch<T>(handler: typeof fetch, fn: () => Promise<T>): Promise<T> {
  const previous = globalThis.fetch
  globalThis.fetch = handler
  try {
    return await fn()
  } finally {
    globalThis.fetch = previous
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const QA_CONFIG: LlmConfig = {
  id: 'qa-profile',
  name: 'QA',
  baseUrl: 'https://qa.invalid/v1',
  apiKey: '',
  models: [{ id: 'qa-model' }],
  protocol: 'openai',
  model: 'qa-model',
}

async function main() {
  console.log('========== QA-D 故障注入 / 持久化 ==========\n')

  // ------------------------------------------------------------------
  console.log('── 1. 超时 / 4xx / 网络失败 ──')
  {
    const cases: Array<[string, string]> = [
      ['超时', 'The operation was aborted due to timeout'],
      ['400', 'LLM 请求失败 (400): bad request'],
      ['网络拒绝', 'fetch failed: ECONNREFUSED'],
    ]
    for (const [label, message] of cases) {
      const session = makeSession()
      const beforeState = JSON.stringify(session.state)
      const beforeMessages = session.messages.length
      __setChatTransportForTest(async () => { throw new Error(message) })
      let threw = false
      try {
        await playerAction(session, '自由行动:检查现场')
      } catch {
        threw = true
      }
      check(label + ':错误向上抛出', threw)
      check(label + ':state 完整回滚', JSON.stringify(session.state) === beforeState)
      check(label + ':messages 回滚', session.messages.length === beforeMessages)
      check(label + ':AP 不被白扣', session.state.ap === 5, 'ap=' + session.state.ap)
    }
    __setChatTransportForTest(null)

    const previousEndpoint = process.env.LLM_ENDPOINT
    delete process.env.LLM_ENDPOINT
    try {
      await withFetch(async () => jsonResponse(400, { error: { message: 'bad request' } }), async () => {
        let caught = ''
        try {
          await chatCompletion([{ role: 'user', content: 'x' }], [], { silent: true }, {}, QA_CONFIG)
        } catch (e) {
          caught = e instanceof Error ? e.message : String(e)
        }
        check('真实 chatCompletion 4xx 报错包含状态码', caught.includes('400') && caught.includes('bad request'), caught)
      })

      await withFetch(async () => { throw new Error('The operation was aborted due to timeout') }, async () => {
        let caught = ''
        try {
          await chatCompletion([{ role: 'user', content: 'x' }], [], { silent: true }, {}, QA_CONFIG)
        } catch (e) {
          caught = e instanceof Error ? e.message : String(e)
        }
        check('真实 chatCompletion 超时报错向上抛出', /timeout|abort/i.test(caught), caught)
      })
    } finally {
      if (previousEndpoint !== undefined) process.env.LLM_ENDPOINT = previousEndpoint
    }
  }

  // ------------------------------------------------------------------
  console.log('\n── 2. 非法 JSON ──')
  {
    await withFetch(async (input) => {
      const url = String(input)
      if (url === '/api/log') return jsonResponse(200, { ok: true })
      const sse = [
        'data: {"choices":[{"delta":{"content":"前半"}}]}',
        '',
        'data: {这不是合法JSON}',
        '',
        'data: {"choices":[{"delta":{"content":"后半"},"finish_reason":"stop"}]}',
        '',
        'data: [DONE]',
        '',
      ].join('\n')
      return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    }, async () => {
      const result = await chatCompletion([{ role: 'user', content: 'x' }], [], { silent: true }, {}, QA_CONFIG)
      check('坏 SSE 事件被跳过,合法内容仍拼接', result.content === '前半后半', String(result.content))
    })

    const malformedState = makePlaying()
    const before = JSON.stringify(malformedState)
    const malformed = apply(malformedState, 'add_clue', {})
    check('非法工具参数不崩溃', !malformed.result.ok)
    check('非法工具参数不写状态', JSON.stringify(malformed.state) === before)
  }

  // ------------------------------------------------------------------
  console.log('\n── 3. 重复 submit / 部分提交 ──')
  {
    const base = makePlaying({ turnId: 'qa-turn-1' })
    const firstArgs = {
      body: '你俯下身检查门厅地板,指腹在木纹深处摸到一枚不属于屋主的铜纽扣;窗外的雨声压低了屋内的呼吸,管家站在楼梯口,反复整理袖口,却始终没有解释昨夜为何有人从后门进来。',
      options: [{ text: '继续调查', cost: 1 }],
      clues: [{ category: '物证', text: '不属于屋主的纽扣', ref: 'c1' }],
    }
    const first = apply(base, 'submit_turn', firstArgs)
    check('首次 submit 成功', first.result.ok, first.result.ok ? '' : first.result.error)
    const second = apply(first.state, 'submit_turn', {
      ...firstArgs,
      clues: [{ category: '物证', text: '重复提交不应出现', ref: 'c2' }],
    })
    check('同 turn 重复 submit 返回成功幂等', second.result.ok && !!second.result.feedback?.includes('已提交过'), second.result.ok ? String(second.result.feedback) : second.result.error)
    check('重复 submit 不重复线索', second.state.clues.length === 1, 'clues=' + second.state.clues.length)
    check('重复 submit 不重复选项', second.state.options.filter((o) => o.kind === 'action').length === 1)
    check('重复 submit 不重复 turnCount', second.state.turnCount === first.state.turnCount)

    const partial = apply(makePlaying({ turnId: 'qa-turn-partial' }), 'submit_turn', {
      body: '你试图移动,但目的地为空。',
      options: [{ text: '继续', cost: 1 }],
      clues: [{ category: '物证', text: '这条线索不应被提交', ref: 'c1' }],
      links: [{ fromRef: '[99]', toRef: '[98]', relation: '→' }],
    })
    check('部分提交(后段校验失败)返回失败', !partial.result.ok)
    check('部分提交不残留线索', partial.state.clues.length === 0, 'clues=' + partial.state.clues.length)
    check('部分提交不残留选项', partial.state.options.length === 0, 'options=' + partial.state.options.length)
    check('部分提交不残留证据', (partial.state.evidenceDiscovered ?? []).length === 0, JSON.stringify(partial.state.evidenceDiscovered))

    let calls = 0
    __setChatTransportForTest(async () => {
      calls++
      return reply('现场描述。', [
        call('submit_turn', firstArgs, 'dup-1'),
        call('submit_turn', firstArgs, 'dup-2'),
      ])
    })
    const session = makeSession()
    await playerAction(session, '自由行动:检查现场')
    check('引擎单回合重复 submit 只请求一次', calls === 1, 'calls=' + calls)
    check('引擎单回合重复 submit 只扣一次 AP', session.state.ap === 4, 'ap=' + session.state.ap)
    check('引擎单回合重复 submit 只登记一条线索', session.state.clues.length === 1, 'clues=' + session.state.clues.length)
  }

  // ------------------------------------------------------------------
  console.log('\n── 4. 日志失败 ──')
  {
    const operations = async () => {
      await Promise.all([
        logAppend({ qa: true }),
        logChat({ qa: true }),
        traceAppend({ qa: true }),
        turnAppend({ qa: true }),
        logClear(),
        traceClear(),
      ])
    }
    let rejected = false
    try {
      await withFetch(async () => { throw new Error('disk full') }, operations)
    } catch {
      rejected = true
    }
    check('日志网络拒绝不向调用方抛错', !rejected)

    let failed5xx = false
    try {
      await withFetch(async () => new Response('server error', { status: 500 }), operations)
    } catch {
      failed5xx = true
    }
    check('日志 500 不向调用方抛错', !failed5xx)
  }

  // ------------------------------------------------------------------
  console.log('\n── 5. 刷新恢复(localStorage) ──')
  {
    const storage = memoryStorage()
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
    try {
      const profileState: LlmProfilesState = {
        profiles: [{
          id: 'qa-p1',
          name: 'QA Provider',
          baseUrl: 'https://api.qa.example/v1',
          apiKey: '',
          models: [{ id: 'qa-m1' }, { id: 'qa-m2' }],
          protocol: 'openai',
        }],
        selection: { profileId: 'qa-p1', model: 'qa-m2' },
      }
      saveLlmProfiles(profileState)
      const loaded = loadLlmProfiles()
      check('刷新后 LLM profiles 恢复', loaded.profiles.length === 1 && loaded.profiles[0]?.models.length === 2)
      check('刷新后模型选择恢复', loaded.selection?.model === 'qa-m2', String(loaded.selection?.model))

      const routing: LlmRouting = {
        roles: { narrator: { profileId: 'qa-p1', model: 'qa-m1' } },
        stages: { turn: { profileId: 'qa-p1', model: 'qa-missing' } },
        params: { turn: { temperature: 0.3 } },
      }
      saveLlmRouting(routing)
      const loadedRouting = loadLlmRouting()
      check('刷新后 routing 恢复', loadedRouting.roles.narrator?.model === 'qa-m1')
      check('失效 stage 覆盖回退 role', resolveLlmChoice('turn')?.model === 'qa-m1', JSON.stringify(resolveLlmChoice('turn')))

      storage.setItem('mystery-llm-routing', '{bad json')
      check('损坏 routing 读取为空表', Object.keys(loadLlmRouting().roles).length === 0 && Object.keys(loadLlmRouting().stages).length === 0)
      check('损坏 routing 回退 selection', resolveLlmChoice('turn')?.model === 'qa-m2', JSON.stringify(resolveLlmChoice('turn')))

      const topology = createDefaultPipeline()
      const first = topology.nodes[0]
      if (first) first.enabled = false
      savePipelineTopology(topology, { storage })
      const reloaded = loadPipelineTopology({ storage })
      check('刷新后 pipeline topology 恢复', reloaded.nodes[0]?.enabled === false, JSON.stringify(reloaded.nodes[0]))
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
      else delete (globalThis as unknown as { localStorage?: Storage }).localStorage
    }
  }

  // ------------------------------------------------------------------
  console.log('\n── 6. 档案失败 ──')
  {
    const entry: ArchiveEntry = {
      id: 'qa-case', date: '2026-11-15', caseName: 'QA 档案案', sceneName: 'QA 现场',
      difficulty: '标准', result: 'win', title: '测试结局', summary: '测试摘要',
      turns: 1, clues: 1, keyClues: 0, history: [],
    }
    await withFetch(async (input, init) => {
      const url = String(input)
      if (url === '/api/cases' && (init?.method ?? 'GET') === 'GET') return jsonResponse(200, [entry])
      if (url === '/api/cases' && init?.method === 'POST') return jsonResponse(200, { ok: true, entry: { ...entry, id: 'qa-saved' } })
      if (url.startsWith('/api/cases?id=') && init?.method === 'DELETE') return jsonResponse(200, { ok: true })
      return jsonResponse(500, {})
    }, async () => {
      check('档案 GET 正常读取', (await getArchive()).length === 1)
      const saved = await saveArchiveEntry(entry)
      check('档案 POST 成功返回落盘条目', saved?.id === 'qa-saved', JSON.stringify(saved))
      check('档案 DELETE 成功返回 true', await deleteArchiveEntry('qa-saved'))
    })

    await withFetch(async () => jsonResponse(500, {}), async () => {
      check('档案 GET 500 返回空数组', (await getArchive()).length === 0)
      check('档案 POST 500 返回 null', (await saveArchiveEntry(entry)) === null)
      check('档案 DELETE 500 返回 false', (await deleteArchiveEntry('qa-case')) === false)
    })

    await withFetch(async (input) => {
      const url = String(input)
      if (url === '/api/cases') return new Response('not-json', { status: 200 })
      return new Response('x', { status: 200 })
    }, async () => {
      check('档案 GET 坏 JSON 返回空数组', (await getArchive()).length === 0)
      check('档案 POST 坏 JSON 返回 null', (await saveArchiveEntry(entry)) === null)
    })

    await withFetch(async () => { throw new Error('network down') }, async () => {
      check('档案 GET 网络拒绝返回空数组', (await getArchive()).length === 0)
      check('档案 DELETE 网络拒绝返回 false', (await deleteArchiveEntry('qa-case')) === false)
    })

    const storage = memoryStorage()
    storage.setItem('mystery-archive', '{bad legacy json')
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
    try {
      await migrateLegacyArchive()
      check('坏旧档案迁移不删除原键', storage.getItem('mystery-archive') !== null)
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
      else delete (globalThis as unknown as { localStorage?: Storage }).localStorage
    }
  }

  console.log('\n========== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ==========')
  if (fail > 0) process.exit(1)
}

main().catch((e) => {
  __setChatTransportForTest(null)
  console.error('\n❌ QA-D 测试异常:', e instanceof Error ? e.stack ?? e.message : e)
  process.exit(1)
})
