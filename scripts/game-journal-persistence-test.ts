import {
  saveGameJournal,
  loadGameJournal,
  clearGameJournal,
  journalKey,
  JOURNAL_STORAGE_KEY,
  JOURNAL_MAX_RUNS,
  type JournalBundle,
  type JournalStorage,
} from '../src/game/runtime/journal-store'
import type { JournalCall, JournalEvent, JournalTurn } from '../src/game/governance/journal'
import { callCharStats } from '../src/game/ui/call-stats'

let pass = 0
let fail = 0
function check(name: string, ok: boolean) {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name) }
}

function fakeStorage(): JournalStorage {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
    removeItem: (key) => { map.delete(key) },
  }
}

function bundle(prefix = 'a'): JournalBundle {
  const call: JournalCall = {
    turnId: 'run:turn:1', stage: 'turn', promptId: 'action-protocol', model: 'm',
    startedAt: new Date().toISOString(), durationMs: 12, ok: true, tools: ['submit_turn'],
    request: { messages: [{ role: 'system', content: '系统'.repeat(5000) }, { role: 'user', content: prefix }] },
    response: { content: '正文'.repeat(5000) },
  }
  const turn: JournalTurn = {
    turnId: 'run:turn:1', turnNumber: 1, stepType: 'turn', action: prefix,
    body: 'b', options: ['继续'], stateBefore: { big: 'x'.repeat(1000) }, stateAfter: { big: 'y'.repeat(1000) },
    stateDiff: [{ path: 'risk', kind: 'changed', before: 0, after: 1 }],
  }
  const event: JournalEvent = { turnId: 'run:turn:1', ts: new Date().toISOString(), kind: 'scene_select', label: prefix }
  return { calls: [call], turns: [turn], events: [event] }
}

console.log('\n── 1. 保存 / 读取 ──')
{
  const storage = fakeStorage()
  check('保存返回 true', saveGameJournal(bundle(), 'case-1', 'run-1', { storage }))
  const loaded = loadGameJournal('case-1', 'run-1', { storage })
  check('读取成功', !!loaded)
  check('calls 保留', loaded?.calls.length === 1)
  check('turns 保留', loaded?.turns.length === 1)
  check('events 保留', loaded?.events.length === 1)
  check('turnId 保留', loaded?.turns[0]?.turnId === 'run:turn:1')
  check('stateBefore 被剥离', loaded?.turns[0]?.stateBefore === null)
  check('stateAfter 被剥离', loaded?.turns[0]?.stateAfter === null)
  check('request 长文本被截断', (loaded?.calls[0]?.request?.messages[0]?.content ?? '').length <= 6100)
  check('response 长文本被截断', (loaded?.calls[0]?.response?.content?.length ?? 0) <= 6100)
}
{
  const storage = fakeStorage()
  check('未知 run 返回 null', loadGameJournal('case-x', 'run-x', { storage }) === null)
  check('无 storage 返回 null', loadGameJournal('case-1', 'run-1', { storage: null }) === null)
}

console.log('\n── 2. 多 run 隔离 / 上限 ──')
{
  const storage = fakeStorage()
  for (let i = 1; i <= 10; i++) saveGameJournal(bundle('r' + i), 'case-1', 'run-' + i, { storage })
  const all = JSON.parse(storage.getItem(JOURNAL_STORAGE_KEY) ?? '{}') as { runs: Record<string, unknown> }
  check('只保留上限条数', Object.keys(all.runs).length === JOURNAL_MAX_RUNS)
  check('最新 run 在', !!loadGameJournal('case-1', 'run-10', { storage }))
  check('最旧 run 被淘汰', loadGameJournal('case-1', 'run-1', { storage }) === null)
  check('key 含 case 与 run', journalKey('c', 'r') === 'c:r')
}
{
  const storage = fakeStorage()
  saveGameJournal(bundle('a'), 'case-1', 'run-1', { storage })
  saveGameJournal(bundle('b'), 'case-2', 'run-1', { storage })
  check('同 run 不同案件隔离', loadGameJournal('case-1', 'run-1', { storage })?.calls[0]?.request?.messages[1]?.content === 'a')
  check('同 run 不同案件 2', loadGameJournal('case-2', 'run-1', { storage })?.calls[0]?.request?.messages[1]?.content === 'b')
}

console.log('\n── 3. 损坏隔离 / 清理 ──')
{
  const storage = fakeStorage()
  storage.setItem(JOURNAL_STORAGE_KEY, '{bad json')
  check('损坏 JSON 读取 null', loadGameJournal('case-1', 'run-1', { storage }) === null)
  check('损坏后仍可保存', saveGameJournal(bundle(), 'case-1', 'run-1', { storage }))
  check('保存后可读', !!loadGameJournal('case-1', 'run-1', { storage }))
}
{
  const storage = fakeStorage()
  saveGameJournal(bundle(), 'case-1', 'run-1', { storage })
  clearGameJournal('case-1', 'run-1', { storage })
  check('clear 后为 null', loadGameJournal('case-1', 'run-1', { storage }) === null)
}
{
  const storage = fakeStorage()
  check('空 case/run 保存 false', saveGameJournal(bundle(), '', 'run-1', { storage }) === false)
  check('空 run 保存 false', saveGameJournal(bundle(), 'case-1', '', { storage }) === false)
}

console.log('\n── 3b. 字数统计不受落盘截断影响 ──')
{
  const storage = fakeStorage()
  const big = bundle('字')
  const systemChars = '系统'.repeat(5000).length
  // 调用发生时的真实字数（system 10000 + user 1）
  big.calls[0].charStats = { request: systemChars + 1, tools: 120, response: 55 }
  saveGameJournal(big, 'case-1', 'run-1', { storage })
  const loaded = loadGameJournal('case-1', 'run-1', { storage })!
  const call = loaded.calls[0]
  check('落盘仍保存 charStats', call.charStats?.request === systemChars + 1)
  check('落盘确实截断了正文', String(call.request?.messages?.[0].content ?? '').length < systemChars)
  const stats = callCharStats(call)
  check('统计优先用存下来的真实字数', stats.request === systemChars + 1)
  check('统计能识别出记录被截断', stats.truncated === true)
  check('没存字数的旧记录仍能现算', callCharStats({ ...call, charStats: undefined }).request > 0)
}

console.log('\n── 4. 序列化稳定性 ──')
{
  const storage = fakeStorage()
  saveGameJournal(bundle('x'), 'case-1', 'run-1', { storage })
  const raw = storage.getItem(JOURNAL_STORAGE_KEY) ?? ''
  check('落盘为 JSON', raw.startsWith('{'))
  check('不含函数', !raw.includes('function'))
  check('含 version=1', raw.includes('"version":1'))
  check('不含 stateBefore 大对象', !raw.includes('"big"'))
}

console.log('\n========== 结果 ==========')
console.log('通过: ' + pass + '，失败: ' + fail)
if (fail > 0) process.exit(1)
