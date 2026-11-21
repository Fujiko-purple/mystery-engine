/**
 * 本地文件存档后端测试（不依赖浏览器/网络）。
 *
 * 覆盖：
 * - 库 ↔ 文件 的拆分与合并（案件 + 分支，共享池不重复）；
 * - 目录命名（中文/非法字符/唯一性）；
 * - 增量写入（只写变化的文件）与删除陈旧分支文件；
 * - 从文件读回整库；损坏/非本格式文件被忽略。
 */

import {
  caseFolderOf,
  createFileWriter,
  joinCase,
  loadDatabaseFromFiles,
  mergeCases,
  splitDatabase,
  type SavesApi,
} from '../src/game/runtime/case-store-file'
import { CASE_SCHEMA_VERSION, type StoredCase, type StoredDatabase } from '../src/game/runtime/checkpoints'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

function fakeApi() {
  const files = new Map<string, string>()
  const writes: string[] = []
  const api: SavesApi = {
    async listDirs() {
      const dirs = new Set<string>()
      for (const path of files.keys()) dirs.add(path.split('/')[0])
      return [...dirs]
    },
    async listFiles(dir) {
      return [...files.keys()].filter((path) => path.startsWith(dir + '/') && path.split('/').length === dir.split('/').length + 1).map((path) => path.split('/').pop()!)
    },
    async read(path) { return files.get(path) ?? null },
    async write(path, data) { writes.push(path); files.set(path, data); return true },
    async remove(path) { files.delete(path); return true },
  }
  return { api, files, writes }
}

function fixtureCase(): StoredCase {
  return {
    schemaVersion: CASE_SCHEMA_VERSION,
    caseInstanceId: 'case-mwot8vjr-h1ilfu',
    caseName: '高速车厢里的空盒',
    caseType: 'mystery',
    createdAt: '2026-11-20T05:00:00.000Z',
    activeBranchId: 'b-branch1',
    blueprint: { caseId: 'case-mwot8vjr-h1ilfu', caseName: '高速车厢里的空盒' } as never,
    journal: [{ turnId: 't1', stepType: 'action', narratorBody: '正文' } as never],
    stateJournal: [{ turnCount: 1 } as never],
    branches: [
      {
        branchId: 'b-branch1', runId: 'run-1', parentBranchId: null, forkFromTurnId: null,
        title: '根分支', status: 'active', manifest: { runId: 'run-1' } as never,
        transcriptSeqs: [0],
        checkpoints: [{ turnId: 't1', parentTurnId: null, stepType: 'action', turnNumber: 1, actionSummary: '开场', transcriptLength: 1, createdAt: 'x', stateSeq: 0 }],
      },
      {
        branchId: 'b-branch2', runId: 'run-2', parentBranchId: 'b-branch1', forkFromTurnId: 't1',
        title: '第 1 轮分支', status: 'active', manifest: { runId: 'run-2' } as never,
        transcriptSeqs: [0],
        checkpoints: [{ turnId: 't1', parentTurnId: null, stepType: 'action', turnNumber: 1, actionSummary: '开场', transcriptLength: 1, createdAt: 'x', stateSeq: 0 }],
      },
    ],
  }
}

function fixtureDatabase(): StoredDatabase {
  return { schemaVersion: CASE_SCHEMA_VERSION, savedAt: '2026-11-21T00:00:00.000Z', cases: [fixtureCase()] }
}

console.log('\n=== 1. 目录命名 ===')
{
  const folder = caseFolderOf({ caseName: '高速车厢里的空盒', caseInstanceId: 'case-mwot8vjr-h1ilfu' })
  check('目录名带案件 ID 短码', folder.endsWith('-wr-h1ilfu') || folder.includes('h1ilfu'), folder)
  check('非法字符被替换', !/[\\/:*?"<>|]/.test(caseFolderOf({ caseName: 'a/b:c*d?', caseInstanceId: 'case-1' })))
  check('空案件名有兜底', caseFolderOf({ caseName: '', caseInstanceId: 'case-1' }).startsWith('未命名案件'))
  check('同名不同 ID 目录不同', caseFolderOf({ caseName: 'X', caseInstanceId: 'case-aaaa1111' }) !== caseFolderOf({ caseName: 'X', caseInstanceId: 'case-bbbb2222' }))
}

console.log('\n=== 2. 库 → 文件 → 库 ===')
{
  const files = splitDatabase(fixtureDatabase())
  check('一个案件 = case.json + 每条分支一个文件', files.length === 3, String(files.length))
  check('分支文件在 branches/ 下', files.filter((item) => item.path.includes('/branches/')).length === 2)
  const head = files.find((item) => item.path.endsWith('/case.json'))!
  const envelope = JSON.parse(head.data) as { kind: string; branches?: unknown }
  check('case.json 不内联分支', envelope.branches === undefined)
  const caseFile = JSON.parse(head.data)
  const branchFiles = files.filter((item) => item.path.includes('/branches/')).map((item) => JSON.parse(item.data))
  const joined = joinCase(caseFile, branchFiles)!
  check('读回来还是同一个案件', joined.caseInstanceId === fixtureCase().caseInstanceId)
  check('分支数量一致', joined.branches.length === 2)
  check('共享池只存一份', joined.journal.length === 1 && joined.stateJournal.length === 1)
  check('蓝图原样带回', String((joined.blueprint as { caseName?: string }).caseName) === '高速车厢里的空盒')
  check('分支顺序稳定（按文件名排序）', joined.branches.map((b) => b.branchId).join(',') === 'b-branch1,b-branch2')
}

console.log('\n=== 3. 增量写入与陈旧文件清理 ===')
{
  const { api, files, writes } = fakeApi()
  const writer = createFileWriter(api)
  await writer.write(fixtureDatabase())
  check('首次写入写 3 个文件', writes.length === 3, String(writes.length))
  writes.length = 0
  await writer.write(fixtureDatabase())
  check('内容没变时不再写（增量）', writes.length === 0, String(writes.length))

  const next = fixtureDatabase()
  next.cases[0].branches = next.cases[0].branches.slice(0, 1)
  await writer.write(next)
  const branchFiles = [...files.keys()].filter((path) => path.includes('/branches/'))
  check('删掉的分支文件被清理', branchFiles.length === 1, String(branchFiles.length))
  check('删除走的是 remove 而不是留垃圾', [...files.keys()].every((path) => !path.includes('b-branch2')))
}

console.log('\n=== 3b. 并发写会排队（两条分支同时生成时）===')
{
  const { api, files } = fakeApi()
  const writer = createFileWriter(api)
  const first = fixtureDatabase()
  const second = fixtureDatabase()
  second.cases[0].branches[0] = { ...second.cases[0].branches[0], title: '第二次写入的标题' }
  await Promise.all([writer.write(first), writer.write(second)])
  const head = [...files.entries()].find(([path]) => path.includes('/branches/') && path.includes('b-branch1'))?.[1] ?? ''
  check('两次并发写都完成，最后一份生效', head.includes('第二次写入的标题'))
  check('并发写没有破坏 case.json', [...files.keys()].some((path) => path.endsWith('/case.json')))
}

console.log('\n=== 4. 从文件读整库 ===')
{
  const { api } = fakeApi()
  const writer = createFileWriter(api)
  await writer.write(fixtureDatabase())
  const loaded = await loadDatabaseFromFiles(api)
  check('读回 1 个案件', loaded?.cases.length === 1)
  check('分支数正确', loaded?.cases[0].branches.length === 2)
  check('案件名正确', loaded?.cases[0].caseName === '高速车厢里的空盒')
}

console.log('\n=== 5. 坏文件被忽略 ===')
{
  const { api, files } = fakeApi()
  await createFileWriter(api).write(fixtureDatabase())
  const head = [...files.keys()].find((path) => path.endsWith('/case.json'))!
  files.set(head, '{ 这不是 JSON')
  const loaded = await loadDatabaseFromFiles(api)
  check('坏 case.json 跳过，不炸整个库', loaded?.cases.length === 0)

  const broken = joinCase({ kind: 'other' }, [])
  check('非本格式的邮件返回 null', broken === null)
  check('分支属于别的案件被丢弃', joinCase(
    JSON.parse(JSON.stringify({ kind: 'mystery-engine-case', caseInstanceId: 'case-a', blueprint: {}, journal: [], stateJournal: [] })),
    [{ kind: 'mystery-engine-branch', caseInstanceId: 'case-b', branch: { branchId: 'b1' } }],
  ) === null)
}

console.log('\n=== 6. 浏览器老数据合并（只补缺失，不让删除被还原）===')
{
  const inFiles = fixtureCase()
  const browserOnly: StoredCase = { ...fixtureCase(), caseInstanceId: 'case-other-1234', caseName: '只在浏览器里的案件' }
  const merged = mergeCases([inFiles], [browserOnly])
  check('文件里没有的案件被补进来', merged.added === 1 && merged.cases.length === 2)
  check('不同 ID 的案件各留一份', merged.cases.map((item) => item.caseInstanceId).sort().join(',') === 'case-mwot8vjr-h1ilfu,case-other-1234')

  // 两边都有同一案件：以文件为准（否则 UI 里删掉的分支会被旧副本还原）
  const stale = { ...fixtureCase(), branches: [...fixtureCase().branches, { ...fixtureCase().branches[0], branchId: 'b-branch3' }] }
  const same = mergeCases([inFiles], [stale])
  check('同一案件不被浏览器旧副本覆盖', same.added === 0 && same.cases[0].branches.length === 2, String(same.cases[0].branches.length))
  check('旧副本里多出来的分支不会复活', !same.cases[0].branches.some((item) => item.branchId === 'b-branch3'))
}

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) { console.error('失败: ' + fail); process.exit(1) }