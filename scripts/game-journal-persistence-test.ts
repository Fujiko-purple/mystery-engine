import {
  saveGameJournal,
  loadGameJournal,
  clearGameJournal,
  getJournalStorageError,
  journalKey,
  markJournalFilesUnreadable,
  setJournalCaseFolders,
  setJournalFileMirror,
  setJournalFileRemover,
  setJournalReadOnly,
  initializeJournalStore,
  JOURNAL_STORAGE_KEY,
  JOURNAL_MAX_RUNS,
  JOURNAL_MAX_TEXT,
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


/** 极简内存 IndexedDB：只实现 initializeJournalStore 用到的 open/getAll/put/delete。 */
function fakeJournalIdb(initial: Array<Record<string, unknown>> = []) {
  const store = new Map<string, Record<string, unknown>>()
  for (const row of initial) store.set(String(row.key), structuredClone(row))
  const factory = {
    open() {
      const request: Record<string, unknown> = {}
      setTimeout(() => {
        const db = {
          objectStoreNames: { contains: (name: string) => name === 'runs' },
          close() {},
          transaction() {
            let pending = 0
            const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null, error: null }
            const finish = () => { if (pending === 0) setTimeout(() => (tx.oncomplete as (() => void) | null)?.(), 0) }
            const schedule = (work: () => void) => {
              pending += 1
              setTimeout(() => {
                try { work() } catch (error) { tx.error = error; (tx.onerror as (() => void) | null)?.() }
                pending -= 1
                finish()
              }, 0)
            }
            tx.objectStore = () => ({
              getAll() {
                const req: Record<string, unknown> = {}
                schedule(() => { req.result = [...store.values()].map((row) => structuredClone(row)); (req.onsuccess as (() => void) | null)?.() })
                return req
              },
              put(value: Record<string, unknown>) { pending += 1; store.set(String(value.key), structuredClone(value)); pending -= 1 },
              delete(key: string) { pending += 1; store.delete(key); pending -= 1 },
            })
            setTimeout(finish, 0)
            return tx
          },
        }
        request.result = db
        ;(request.onsuccess as (() => void) | null)?.()
      }, 0)
      return request
    },
  }
  return { factory: factory as unknown as IDBFactory, rows: () => [...store.values()] }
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
  check('1 万字 request 完整保留', (loaded?.calls[0]?.request?.messages[0]?.content ?? '').length === '系统'.repeat(5000).length)
  check('1 万字 response 完整保留', (loaded?.calls[0]?.response?.content?.length ?? 0) === '正文'.repeat(5000).length)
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

console.log('\n── 3b. 完整保存 + 字数统计不受落盘影响 ──')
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
  check('1 万字的 system 完整保留，不再被 6000 截断', String(call.request?.messages?.[0].content ?? '').length === systemChars)
  check('没被截断时不打截断标记', callCharStats(call).truncated === false)
  check('统计用存下来的真实字数', callCharStats(call).request === systemChars + 1)
  check('没存字数的旧记录仍能现算', callCharStats({ ...call, charStats: undefined }).request > 0)
}
{
  // 只有异常超长（4 万字以上）才走兜底截断
  const storage = fakeStorage()
  const huge = bundle('字')
  huge.calls[0].request = { messages: [{ role: 'system', content: 'S'.repeat(50000) }] }
  huge.calls[0].response = { content: null, reasoning: null, toolCalls: [] }
  huge.calls[0].charStats = { request: 50000, tools: 0, response: 0 }
  saveGameJournal(huge, 'case-1', 'run-1', { storage })
  const call = loadGameJournal('case-1', 'run-1', { storage })!.calls[0]
  check('超长消息按 40000 字兜底截断', String(call.request?.messages?.[0].content ?? '').length === JOURNAL_MAX_TEXT + '…[truncated]'.length)
  check('极长记录的字数仍是真实值', callCharStats(call).request === 50000)
  check('极长记录标注为截断', callCharStats(call).truncated === true)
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

console.log('\n── 5. 淘汰按「最近写入」，正在保存的 run 永远不被淘汰 ──')
{
  const storage = fakeStorage()
  for (let i = 1; i <= JOURNAL_MAX_RUNS; i++) saveGameJournal(bundle('r' + i), 'case-1', 'run-' + i, { storage })
  // run-1 刚又写了一次：它是最近用过的，不该因为「最早插入」被挤掉
  saveGameJournal(bundle('again'), 'case-1', 'run-1', { storage })
  saveGameJournal(bundle('new'), 'case-1', 'run-new', { storage })
  check('最近写过的老 run 不会被挤掉', !!loadGameJournal('case-1', 'run-1', { storage }))
  check('真正最久没写的被淘汰', loadGameJournal('case-1', 'run-2', { storage }) === null)
  check('刚保存的 run 一定在', !!loadGameJournal('case-1', 'run-new', { storage }))
}

console.log('\n── 6. 文件后端：不按条数淘汰、读不出的文件不覆盖、删分支连文件一起删、只读不写 ──')
{
  const mirrored: string[] = []
  const removed: string[] = []
  setJournalCaseFolders(new Map([['case-f', '文件案-abc']]))
  setJournalFileMirror((record, folder) => { mirrored.push(folder + '/' + record.runId) })
  setJournalFileRemover((record, folder) => { removed.push(folder + '/' + record.runId) })
  for (let i = 1; i <= 12; i++) saveGameJournal(bundle('f' + i), 'case-f', 'run-f' + i)
  check('12 份记录都还在内存（文件模式不淘汰，否则下次写会覆盖磁盘上的完整记录）', Array.from({ length: 12 }, (_, i) => loadGameJournal('case-f', 'run-f' + (i + 1))).every(Boolean))
  check('每份都镜像到了文件', mirrored.length === 12)
  markJournalFilesUnreadable(['文件案-abc/journals/run-broken.json'])
  mirrored.length = 0
  saveGameJournal(bundle('x'), 'case-f', 'run-broken')
  check('启动时读不出来的记录文件不会被覆盖', mirrored.length === 0)
  check('并且告诉玩家为什么没写', (getJournalStorageError() ?? '').includes('没能读出来'))
  markJournalFilesUnreadable(['文件案-abc/journals/'])
  mirrored.length = 0
  saveGameJournal(bundle('dirfail'), 'case-f', 'run-any-unknown')
  check('目录列表失败时该目录下所有 run 都不写盘（包括内存里原本没有的 run）', mirrored.length === 0)
  check('目录级不可读同样告诉玩家原因', (getJournalStorageError() ?? '').includes('没能读出来'))
  markJournalFilesUnreadable(['文件案-abc/journals/run-broken.json'])
  clearGameJournal('case-f', 'run-f1')
  check('删分支时连记录文件一起删', removed.includes('文件案-abc/run-f1') && loadGameJournal('case-f', 'run-f1') === null)
  setJournalReadOnly(true)
  mirrored.length = 0
  saveGameJournal(bundle('ro'), 'case-f', 'run-f2')
  check('只读窗口不写记录文件', mirrored.length === 0)
  setJournalReadOnly(false)
  markJournalFilesUnreadable([])
  setJournalFileMirror(null)
  setJournalFileRemover(null)
  setJournalCaseFolders(new Map())
}

console.log('\n── 7. IndexedDB 初始化：先迁移 localStorage 旧 journal，成功后才清旧 key ──')
{
  const legacyStorage = fakeStorage()
  saveGameJournal(bundle('legacy-only'), 'case-legacy', 'run-legacy', { storage: legacyStorage })
  check('旧 localStorage 里确有 journal', (legacyStorage.getItem(JOURNAL_STORAGE_KEY) ?? '').includes('legacy-only'))
  const idb = fakeJournalIdb()
  await initializeJournalStore({ storage: legacyStorage, indexedDB: idb.factory })
  const migrated = loadGameJournal('case-legacy', 'run-legacy')
  check('空 IDB + 非空 localStorage：旧 journal 被迁移并仍可读取', !!migrated && migrated.calls.length === 1)
  check('IDB 中已有迁移后的记录', idb.rows().some((row) => row.key === journalKey('case-legacy', 'run-legacy')))
  check('确认迁移写入后旧 localStorage key 才被清理', legacyStorage.getItem(JOURNAL_STORAGE_KEY) === null)
  // 再启动一次（IDB 已有、localStorage 为空）不丢数据
  const again = fakeJournalIdb(idb.rows())
  await initializeJournalStore({ storage: fakeStorage(), indexedDB: again.factory })
  check('再次启动从 IDB 读回迁移记录', !!loadGameJournal('case-legacy', 'run-legacy'))
}

console.log('\n========== 结果 ==========')
console.log('通过: ' + pass + '，失败: ' + fail)
if (fail > 0) process.exit(1)