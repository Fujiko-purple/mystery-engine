/**
 * 本地文件存档后端测试（不依赖浏览器/网络）。
 *
 * 覆盖：
 * - 库 ↔ 文件 的拆分与合并（案件 + 分支，共享池不重复）；
 * - 目录命名（中文/非法字符/唯一性）；
 * - 增量写入（只写变化的文件）与删除陈旧分支文件；
 * - 从文件读回整库；损坏/非本格式文件被忽略。
 * - 写入链（2026-11-22）：目录名永远通过服务端校验、case.json 失败不写分支文件且要报错、
 *   两个窗口写同一案件被修订号拦住、改名整目录搬走、读档告警与真实目录名。
 */

import {
  caseFolderOf,
  createFileLoadInfo,
  createFileWriter,
  fileBackendAvailable,
  joinCase,
  loadDatabaseFromFiles,
  loadJournalsFromFiles,
  mergeCases,
  SaveWriteError,
  splitDatabase,
  type SavesApi,
} from '../src/game/runtime/case-store-file'
import { CASE_SCHEMA_VERSION, type StoredCase, type StoredDatabase } from '../src/game/runtime/checkpoints'
import { normalizeSavesRelPath } from '../server/api.mjs'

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

/** 行为贴近 server/api.mjs 的假接口：case.json 修订号校验、整目录改名、可注入写失败。 */
function serverLikeApi(files = new Map<string, string>()) {
  const failWrites = new Set<string>()
  const writes: string[] = []
  const revisionOf = (path: string): number | null => {
    const data = files.get(path)
    if (data === undefined) return null
    const match = data.match(/^\{"kind":"mystery-engine-case","revision":(\d+),/)
    return match ? Number(match[1]) : 0
  }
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
    async write(path, data) {
      if (failWrites.has(path)) return false
      writes.push(path)
      files.set(path, data)
      return true
    },
    async remove(path) {
      for (const key of [...files.keys()]) if (key === path || key.startsWith(path + '/')) files.delete(key)
      return true
    },
    async writeGuarded(path, data, expectedRevision) {
      const current = revisionOf(path)
      if (current === null ? expectedRevision > 0 : current !== expectedRevision) return 'conflict'
      return (await api.write(path, data)) ? 'ok' : 'failed'
    },
    async renameDir(from, to) {
      if ([...files.keys()].some((key) => key.startsWith(to + '/'))) return { ok: false, error: '目标目录已存在' }
      for (const [key, value] of [...files.entries()]) {
        if (!key.startsWith(from + '/')) continue
        files.delete(key)
        files.set(to + key.slice(from.length), value)
      }
      return { ok: true }
    },
  }
  return { api, files, writes, failWrites }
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

console.log('\n=== 1b. 目录名永远能通过服务端校验（.. / emoji 截断 / 控制字符）===')
{
  const tricky = [
    'Mr..X 的遗书', '等等..不对', '...', '..', 'a/../b', '尾巴点...', '\u3000全角空格\u3000',
    '一'.repeat(39) + '😀', '一'.repeat(39) + '😀😀', '😀'.repeat(60), 'tab\tnew\nline\u0001ctrl',
    'CON', 'nul.', ' . ', '\uD83D孤立高位', '孤立低位\uDE00', 'a:b*c?d"e<f>g|h\\i',
  ]
  for (const name of tricky) {
    const folder = caseFolderOf({ caseName: name, caseInstanceId: 'case-mwot8vjr-h1ilfu' })
    let encoded = true
    try { encodeURIComponent(folder + '/journals') } catch { encoded = false }
    const namePart = folder.slice(0, folder.lastIndexOf('-'))
    check(
      JSON.stringify(name) + ' → ' + folder + ' 能通过服务端校验',
      normalizeSavesRelPath(folder + '/case.json') === folder + '/case.json'
        && normalizeSavesRelPath(folder + '/branches/b-1.json') !== null
        && encoded
        && Array.from(namePart).length <= 40,
      folder,
    )
  }
  check('普通案名的目录名保持不变（旧存档照常对得上）', caseFolderOf({ caseName: '高速车厢里的空盒', caseInstanceId: 'case-mwot8vjr-h1ilfu' }) === '高速车厢里的空盒-h1ilfu')
  // 注意：不能用 /[\uD800-\uDFFF]$/ 判断——完整 emoji 的最后一个 UTF-16 码元本来就是低位代理，
  // 那样会把「截断正确」误判成「切成半个」。真正要排除的是末尾的高位代理（半个 emoji）与任何孤立代理。
  check(
    'emoji 在第 40 个字处不会被切成半个',
    (() => {
      const namePart = caseFolderOf({ caseName: '一'.repeat(39) + '😀😀', caseInstanceId: 'case-1' }).split('-')[0]
      return (
        Array.from(namePart).length === 40
        && !/[\uD800-\uDBFF]$/.test(namePart)
        && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(namePart)
      )
    })(),
    caseFolderOf({ caseName: '一'.repeat(39) + '😀😀', caseInstanceId: 'case-1' }),
  )
  check('奇怪的 ID 也不会带出 ..', normalizeSavesRelPath(caseFolderOf({ caseName: 'x', caseInstanceId: 'case-a..b' }) + '/case.json') !== null)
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

console.log('\n=== 3aa. 删除旧分支文件失败：报错且下次重试，不让分支复活 ===')
{
  const { api, files } = serverLikeApi()
  let failRemove = true
  const realRemove = api.remove.bind(api)
  api.remove = async (path) => failRemove ? false : realRemove(path)
  const writer = createFileWriter(api)
  await writer.write(fixtureDatabase())
  const next = fixtureDatabase()
  next.cases[0].branches = next.cases[0].branches.slice(0, 1)
  let error: unknown = null
  try { await writer.write(next) } catch (caught) { error = caught }
  check('旧分支删除失败会报 SaveWriteError', error instanceof SaveWriteError && !error.conflict, String(error))
  check('删除失败时旧分支文件仍在磁盘（尚未删除）', [...files.keys()].some((path) => path.includes('b-branch2')))
  failRemove = false
  await writer.write(next)
  check('恢复后同一快照会重试删除', [...files.keys()].every((path) => !path.includes('b-branch2')))
  const reloaded = await loadDatabaseFromFiles(api)
  check('重载后已删分支不复活', reloaded?.cases[0]?.branches.length === 1)
}

console.log('\n=== 3ab. 目录列表失败不能当作空目录：不覆盖历史 journal、不静默跳过分支 ===')
{
  const { api, files } = fakeApi()
  const folder = caseFolderOf(fixtureCase())
  await createFileWriter(api).write(fixtureDatabase())
  files.set(folder + '/journals/run-1.json', JSON.stringify({ version: 1, caseInstanceId: fixtureCase().caseInstanceId, runId: 'run-1', savedAt: 'x', calls: [], turns: [], events: [] }))
  const realList = api.listFiles.bind(api)
  api.listFiles = async (dir) => dir.endsWith('/journals') ? null : realList(dir)
  const unreadable: string[] = []
  const records = await loadJournalsFromFiles(api, [folder], unreadable)
  check('journals 列表失败时没有伪造成空记录集后正常返回', records.length === 0)
  check('列表失败的目录被标成不可覆盖前缀', unreadable.includes(folder + '/journals/'))
  api.listFiles = async (dir) => dir.endsWith('/branches') ? null : realList(dir)
  const info = createFileLoadInfo()
  const loaded = await loadDatabaseFromFiles(api, info)
  check('branches 列表失败时案件不会被静默当成无分支加载', loaded !== null && loaded.cases.length === 0)
  check('branches 列表失败会给出可读告警', info.warnings.some((warning) => warning.includes('分支列表读取失败')))
  check('磁盘上的分支文件仍原样保留', [...files.keys()].some((path) => path.includes('/branches/')))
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

console.log('\n=== 3c. case.json 写失败：不写分支文件，写入要报错（不再静默）===')
{
  const { api, files, failWrites } = serverLikeApi()
  const writer = createFileWriter(api)
  const folder = caseFolderOf(fixtureCase())
  failWrites.add(folder + '/case.json')
  let error: unknown = null
  try { await writer.write(fixtureDatabase()) } catch (caught) { error = caught }
  check('写失败会 reject（以前被 .catch 吞掉）', error instanceof SaveWriteError && !error.conflict, String(error))
  check('case.json 失败时分支文件一个都不写', [...files.keys()].every((path) => !path.includes('/branches/')))
  failWrites.clear()
  await writer.write(fixtureDatabase())
  check('恢复后再写：全部写上', files.has(folder + '/case.json') && [...files.keys()].filter((path) => path.includes('/branches/')).length === 2)
  check('case.json 带上了修订号', (files.get(folder + '/case.json') ?? '').startsWith('{"kind":"mystery-engine-case","revision":1,'))
}

console.log('\n=== 3d. 两个窗口写同一个案件：后写的被拒绝，不互相覆盖 ===')
{
  const { api, files } = serverLikeApi()
  await createFileWriter(api).write(fixtureDatabase())
  const info = createFileLoadInfo()
  await loadDatabaseFromFiles(api, info)
  check('读档带回修订号', info.revisions.get(fixtureCase().caseInstanceId) === 1, String(info.revisions.get(fixtureCase().caseInstanceId)))
  const windowA = createFileWriter(api, info)
  const windowB = createFileWriter(api, info)
  const changedA = fixtureDatabase()
  changedA.cases[0].activeBranchId = 'b-branch2'
  await windowA.write(changedA)
  const changedB = fixtureDatabase()
  changedB.cases[0].branches[0] = { ...changedB.cases[0].branches[0], title: 'B 窗口改的标题' }
  let conflict: unknown = null
  try { await windowB.write(changedB) } catch (caught) { conflict = caught }
  check('另一个窗口写过：本窗口写入被拒（conflict）', conflict instanceof SaveWriteError && conflict.conflict, String(conflict))
  check('先写的那份没被覆盖', (files.get(caseFolderOf(fixtureCase()) + '/case.json') ?? '').includes('"activeBranchId":"b-branch2"'))
  check('被拒的窗口也没写分支文件', ![...files.values()].some((data) => data.includes('B 窗口改的标题')))
}

console.log('\n=== 3e. 改名：整目录搬走（运行记录跟着走）；失败不动内存；旧快照不在旧目录重建 ===')
{
  const { api, files } = serverLikeApi()
  const caseId = fixtureCase().caseInstanceId
  const oldFolder = caseFolderOf(fixtureCase())
  const writer = createFileWriter(api)
  await writer.write(fixtureDatabase())
  await writer.writeJournal(caseId, 'run-1', '{"version":1}', oldFolder)
  const renamed: StoredCase = { ...fixtureCase(), caseName: '改过名的空盒' }
  const newFolder = caseFolderOf(renamed)
  let applied = false
  const result = await writer.renameCase(caseId, newFolder, () => { applied = true })
  check('改名成功，且目录搬完才改内存', result.ok && applied, JSON.stringify(result))
  check('旧目录不在了，运行记录跟着到了新目录', ![...files.keys()].some((path) => path.startsWith(oldFolder + '/')) && files.has(newFolder + '/journals/run-1.json'))
  await writer.write({ ...fixtureDatabase(), cases: [renamed] })
  check('之后的写入落在新目录', (files.get(newFolder + '/case.json') ?? '').includes('改过名的空盒'))
  // 改名前就排好队的旧快照（还是旧名字）：照样写进新目录，不会把旧目录重新建出来
  await writer.write(fixtureDatabase())
  await writer.writeJournal(caseId, 'run-2', '{"version":1}', oldFolder)
  check('旧快照/旧目录的记录写入都落到新目录', ![...files.keys()].some((path) => path.startsWith(oldFolder + '/')) && files.has(newFolder + '/journals/run-2.json'))

  files.set('占用-h1ilfu/case.json', '{}')
  let appliedAgain = false
  const blocked = await writer.renameCase(caseId, '占用-h1ilfu', () => { appliedAgain = true })
  check('目标目录已存在：改名失败、内存不改', !blocked.ok && !appliedAgain)
  check('失败时原目录原封不动', files.has(newFolder + '/case.json') && files.has(newFolder + '/journals/run-1.json'))

  const removed = await writer.removeCase(caseId, newFolder)
  check('删除案件：整个目录（含运行记录）都删掉', removed && ![...files.keys()].some((path) => path.startsWith(newFolder + '/')))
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

console.log('\n=== 5b. 读档告警、真实目录名、存档服务不可用 ===')
{
  const { api, files } = fakeApi()
  await createFileWriter(api).write(fixtureDatabase())
  const folder = caseFolderOf(fixtureCase())
  files.set(folder + '/branches/b-broken.json', '{ 半截')
  files.set('孤儿目录-zzz/case.json', '{ 坏')
  const info = createFileLoadInfo()
  const loaded = await loadDatabaseFromFiles(api, info)
  check('坏分支文件跳过，案件照常读出', !!loaded && loaded.cases.length === 1 && loaded.cases[0].branches.length === 2)
  check('告警说明哪个案件少了分支文件', info.warnings.some((item) => item.includes('高速车厢里的空盒') && item.includes('1 个分支文件')), JSON.stringify(info.warnings))
  check('坏 case.json 也有告警', info.warnings.some((item) => item.includes('孤儿目录-zzz')))
  check('记下读档时的真实目录名', info.folders.get(fixtureCase().caseInstanceId) === folder)

  // 老版本按 UTF-16 截断留下的目录名和现在算出来的不一样：写回时沿用真实目录，不另起一个
  const legacyFolder = '老目录名-h1ilfu'
  await createFileWriter(api, { folders: new Map([[fixtureCase().caseInstanceId, legacyFolder]]) }).write(fixtureDatabase())
  check('写回沿用读档时的真实目录', files.has(legacyFolder + '/case.json'))

  const offline: SavesApi = { ...fakeApi().api, async listDirs() { return null } }
  check('存档服务不可用：fileBackendAvailable 为 false（以前恒为 true）', (await fileBackendAvailable(offline)) === false)
  check('存档服务不可用：loadDatabaseFromFiles 返回 null', (await loadDatabaseFromFiles(offline)) === null)
  check('存档服务正常：fileBackendAvailable 为 true', await fileBackendAvailable(fakeApi().api))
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