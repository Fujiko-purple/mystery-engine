/**
 * 案件存档的「本地文件」后端：一个案件一个目录，一条分支一个文件。
 *
 *   saves/cases/<案件名>-<caseInstanceId>/
 *     case.json                  ← 案件 + 蓝图 + 共享池（transcript / state）
 *     branches/<branchId>.json   ← 单条分支（transcriptSeqs + checkpoints，指向上面那份池）
 *     journals/<runId>.json      ← 该 run 的运行记录（由 journal-store 镜像进来）
 *
 * 为什么分支文件不内联整份正文/状态：它们是按内容寻址的共享池（journal / stateJournal），
 * 内联会让同一回合在每条分支里重复一份。要「把一条分支单独带走」用现有的导出分支 JSON。
 *
 * 写入是增量 + 原子的：只重写内容变化的文件，先写 .tmp 再改名，避免半截文件。
 *
 * 写入顺序与失败（2026-11-22）：
 * - 每个案件先写 case.json，**成功后**才写它的分支文件；case.json 失败就跳过这个案件的分支文件，
 *   否则磁盘上会出现「分支引用了 case.json 里没有的 seq」，下次启动整案读不出来；
 * - case.json 带修订号（revision），服务端比对后才覆盖：别的窗口/进程写过就拒绝（conflict），
 *   不再互相把对方的进度冲掉；
 * - 任何失败都会 reject（SaveWriteError），由 CaseStore 记成「未保存」显示给玩家，不再静默吞掉；
 * - 所有写盘（案件、运行记录、改名、删目录）排在同一条队列里串行执行。
 */

import { CASE_SCHEMA_VERSION, type StoredBranch, type StoredCase, type StoredDatabase } from './checkpoints'

export const SAVES_API = '/api/saves'
const FILE_KIND_CASE = 'mystery-engine-case'
const FILE_KIND_BRANCH = 'mystery-engine-branch'
/** case.json 序列化后的固定开头；修订号插在它后面（服务端只看文件开头就能比对）。 */
const CASE_HEAD_PREFIX = '{"kind":"' + FILE_KIND_CASE + '",'
/** 目录名里案件名部分最多保留多少个字符（按码点算，不会把 emoji 切成半个）。 */
const MAX_FOLDER_NAME = 40
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

export interface FileCaseEnvelope {
  kind: typeof FILE_KIND_CASE
  /** 写入修订号：每写一次 +1，用来发现「别的窗口改过这个案件」。老存档没有，按 0 算。 */
  revision?: number
  schemaVersion: number
  caseInstanceId: string
  caseName: string
  caseType: string
  createdAt: string
  activeBranchId: string
  blueprint: unknown
  journal: unknown
  stateJournal: unknown
}

export interface FileBranchEnvelope {
  kind: typeof FILE_KIND_BRANCH
  schemaVersion: number
  caseInstanceId: string
  branchId: string
  branch: StoredBranch
}

/**
 * 目录名：案件名（去掉文件名非法字符）+ 案件 ID 短码，保证可读也保证唯一。
 *
 * 必须永远能通过服务端的路径校验（server/api.mjs normalizeSavesRelPath）：
 * - 连续的点折叠成一个（服务端拒绝任何含 `..` 的路径，以前这种案名整局都存不进磁盘）；
 * - 按码点截断，并去掉孤立的代理字符（半个 emoji 会让 encodeURIComponent 直接抛错，启动卡死）；
 * - 控制字符与 Windows 非法字符一律换成 `_`。
 * 已经在磁盘上的案件沿用读档时的真实目录名（见 createFileWriter 的 folders），不按这里重算。
 */
export function caseFolderOf(item: Pick<StoredCase, 'caseName' | 'caseInstanceId'>): string {
  const cleaned = String(item.caseName || '未命名案件')
    .replace(LONE_SURROGATE, '')
    .replace(/[\\/:*?"<>|\s\u0000-\u001f\u007f]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._]+|[._]+$/g, '')
  const safeName = Array.from(cleaned).slice(0, MAX_FOLDER_NAME).join('') || '未命名案件'
  // 用 ID 的尾段（随机短码）做后缀：可读、唯一、不带分支/案件前缀的噪音
  const tail = String(item.caseInstanceId || 'case').split('-').pop() ?? ''
  const shortId = tail.replace(/[^0-9A-Za-z_]/g, '').slice(0, 8) || 'case'
  return safeName + '-' + shortId
}

/** 一个案件 → 它目录下的文件（case.json 永远排第一个）。 */
function splitCase(item: StoredCase, folder: string): Array<{ path: string; data: string }> {
  const caseEnvelope: FileCaseEnvelope = {
    kind: FILE_KIND_CASE,
    schemaVersion: CASE_SCHEMA_VERSION,
    caseInstanceId: item.caseInstanceId,
    caseName: item.caseName,
    caseType: item.caseType,
    createdAt: item.createdAt,
    activeBranchId: item.activeBranchId,
    blueprint: item.blueprint,
    journal: item.journal,
    stateJournal: item.stateJournal,
  }
  const files = [{ path: folder + '/case.json', data: JSON.stringify(caseEnvelope) }]
  for (const branch of item.branches) {
    const branchEnvelope: FileBranchEnvelope = {
      kind: FILE_KIND_BRANCH,
      schemaVersion: CASE_SCHEMA_VERSION,
      caseInstanceId: item.caseInstanceId,
      branchId: branch.branchId,
      branch,
    }
    files.push({ path: folder + '/branches/' + branch.branchId + '.json', data: JSON.stringify(branchEnvelope) })
  }
  return files
}

/** 库 → 文件列表（纯函数，便于单测与「先写文件后落库」的核对）。 */
export function splitDatabase(db: StoredDatabase): Array<{ path: string; data: string }> {
  const files: Array<{ path: string; data: string }> = []
  for (const item of db.cases) files.push(...splitCase(item, caseFolderOf(item)))
  return files
}

/** 给 case.json 的序列化结果插入修订号（放在 kind 后面，服务端只读文件开头就能比对）。 */
function withRevision(data: string, revision: number): string {
  if (!data.startsWith(CASE_HEAD_PREFIX)) return data
  return CASE_HEAD_PREFIX + '"revision":' + revision + ',' + data.slice(CASE_HEAD_PREFIX.length)
}

/** 文件内容 → 库（纯函数）：把一个案件的 case.json 与分支文件拼回 StoredCase。 */
export function joinCase(caseJson: unknown, branchJsons: unknown[]): StoredCase | null {
  const head = caseJson as Partial<FileCaseEnvelope> | null
  if (!head || head.kind !== FILE_KIND_CASE) return null
  if (typeof head.caseInstanceId !== 'string' || !head.blueprint) return null
  const branches: StoredBranch[] = []
  for (const raw of branchJsons) {
    const item = raw as Partial<FileBranchEnvelope> | null
    if (!item || item.kind !== FILE_KIND_BRANCH || !item.branch) continue
    if (item.caseInstanceId !== head.caseInstanceId) continue
    branches.push(item.branch)
  }
  if (branches.length === 0) return null
  return {
    schemaVersion: typeof head.schemaVersion === 'number' ? head.schemaVersion : CASE_SCHEMA_VERSION,
    caseInstanceId: head.caseInstanceId,
    caseName: String(head.caseName ?? '未命名案件'),
    caseType: head.caseType as StoredCase['caseType'],
    createdAt: String(head.createdAt ?? ''),
    activeBranchId: String(head.activeBranchId ?? branches[0].branchId),
    blueprint: head.blueprint as StoredCase['blueprint'],
    journal: (Array.isArray(head.journal) ? head.journal : []) as StoredCase['journal'],
    stateJournal: (Array.isArray(head.stateJournal) ? head.stateJournal : []) as StoredCase['stateJournal'],
    branches,
  }
}

/**
 * 把「浏览器存储里还有、文件里没有」的案件补进来。
 *
 * 文件是权威，但浏览器里可能留着更早的数据（例如另一个浏览器/换设备前存下的），
 * 直接以文件为准会让这些案件凭空消失——所以启动时做一次并集，文件里的版本优先。
 */
export function mergeCases(base: readonly StoredCase[], extra: readonly StoredCase[]): { cases: StoredCase[]; added: number } {
  const known = new Set(base.map((item) => item.caseInstanceId))
  const added = extra.filter((item) => item && typeof item.caseInstanceId === 'string' && !known.has(item.caseInstanceId))
  for (const item of added) known.add(item.caseInstanceId)
  // 只补「文件里完全没有」的案件：两边都有时以文件为准——
  // 否则 UI 里删掉的分支/案件会被浏览器里的旧副本悄悄还原。
  return { cases: [...base, ...added], added: added.length }
}

/** case.json 带修订号写入的结果：conflict = 磁盘上的版本已经被别的窗口/进程改过。 */
export type GuardedWriteOutcome = 'ok' | 'conflict' | 'failed'

/** 增量写入器用到的文件接口；浏览器走 /api/saves，测试可注入假实现。 */
export interface SavesApi {
  /** 顶层案件目录；服务不可用（网络失败 / 非 2xx / 返回格式不对）时返回 null。 */
  listDirs(): Promise<string[] | null>
  /** 目录不存在时返回 []；请求失败/服务不可用返回 null（不能与空目录混为一谈）。 */
  listFiles(dir: string): Promise<string[] | null>
  read(path: string): Promise<string | null>
  write(path: string, data: string): Promise<boolean>
  remove(path: string): Promise<boolean>
  /** 带修订号校验地写 case.json；不提供时退回普通 write（测试假实现）。 */
  writeGuarded?(path: string, data: string, expectedRevision: number): Promise<GuardedWriteOutcome>
  /** 整个案件目录原子改名（journals 跟着走）；不提供时视为没有需要搬的目录。 */
  renameDir?(from: string, to: string): Promise<{ ok: boolean; error?: string }>
}

export function fetchSavesApi(): SavesApi {
  // query 用函数延迟拼接：encodeURIComponent 遇到坏字符会抛错，必须落在 try 里
  const call = async (query: () => string, init?: RequestInit): Promise<Record<string, unknown> | null> => {
    try {
      const response = await fetch(SAVES_API + query(), init)
      if (!response.ok) return null
      const data = await response.json() as unknown
      return data && typeof data === 'object' ? data as Record<string, unknown> : null
    } catch {
      return null
    }
  }
  const post = (body: Record<string, unknown>) => call(() => '', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return {
    async listDirs() {
      const data = await call(() => '?action=list')
      return data && Array.isArray(data.dirs) ? (data.dirs as unknown[]).map(String) : null
    },
    async listFiles(dir) {
      const data = await call(() => '?action=list&path=' + encodeURIComponent(dir))
      return data && Array.isArray(data.files) ? (data.files as unknown[]).map(String) : null
    },
    async read(path) {
      const data = await call(() => '?action=read&path=' + encodeURIComponent(path))
      return data && data.exists === true && typeof data.data === 'string' ? data.data : null
    },
    async write(path, data) {
      const result = await post({ action: 'write', path, data })
      return result?.ok === true
    },
    async remove(path) {
      const result = await post({ action: 'delete', path })
      return result?.ok === true
    },
    async writeGuarded(path, data, expectedRevision) {
      const result = await post({ action: 'write', path, data, expectedRevision })
      if (result?.ok === true) return 'ok'
      if (result?.conflict === true) return 'conflict'
      return 'failed'
    },
    async renameDir(from, to) {
      const result = await post({ action: 'rename', path: from, to })
      if (!result) return { ok: false, error: '本地存档服务没有响应' }
      return result.ok === true ? { ok: true } : { ok: false, error: String(result.error ?? '目录改名失败') }
    },
  }
}

/** 在资源管理器里打开某个案件目录（侧栏「在文件夹显示」用）。 */
export async function revealCaseFolder(folder: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const response = await fetch(SAVES_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reveal', path: folder }),
    })
    if (!response.ok) return { ok: false, error: '本地服务没有响应（HTTP ' + response.status + '）' }
    const data = await response.json() as { ok?: unknown; error?: unknown }
    return data.ok === true ? { ok: true } : { ok: false, error: String(data.error ?? '打不开资源管理器') }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** 删除某个案件目录（没有文件后端时的兜底；文件后端下走写入队列 removeCase）。 */
export async function removeCaseFolder(folder: string): Promise<boolean> {
  try {
    const response = await fetch(SAVES_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', path: folder }),
    })
    if (!response.ok) return false
    const data = await response.json() as { ok?: unknown }
    return data.ok === true
  } catch {
    return false
  }
}

/** 服务端是否提供 /api/saves：看 HTTP 状态与返回格式，不再「拿到数组就算可用」。 */
export async function fileBackendAvailable(api: SavesApi = fetchSavesApi()): Promise<boolean> {
  return Array.isArray(await api.listDirs())
}

function parseJson(raw: string | null): unknown {
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

/** 读档的附带信息：真实目录名、修订号、玩家能看懂的告警。 */
export interface FileLoadInfo {
  /** caseInstanceId → 实际读到它的目录名（写回时沿用，不按案件名重算） */
  folders: Map<string, string>
  /** caseInstanceId → case.json 里的修订号（老存档为 0） */
  revisions: Map<string, number>
  /** 哪个目录 / 分支文件没读出来 */
  warnings: string[]
}

export function createFileLoadInfo(): FileLoadInfo {
  return { folders: new Map(), revisions: new Map(), warnings: [] }
}

/** 从文件读整库；文件后端不可用返回 null。传入 info 时顺带收集目录名、修订号与告警。 */
export async function loadDatabaseFromFiles(api: SavesApi = fetchSavesApi(), info?: FileLoadInfo): Promise<StoredDatabase | null> {
  const dirs = await api.listDirs()
  if (!Array.isArray(dirs)) return null
  const cases: StoredCase[] = []
  for (const dir of dirs) {
    const rawHead = await api.read(dir + '/case.json')
    const head = parseJson(rawHead)
    if (!head) {
      if (rawHead !== null) info?.warnings.push('存档目录「' + dir + '」的 case.json 读不出来，这个案件暂时没有加载（文件仍在 saves/cases 里）')
      continue
    }
    const files = await api.listFiles(dir + '/branches')
    if (files === null) {
      info?.warnings.push('存档目录「' + dir + '」的分支列表读取失败（本地存档服务暂时不可用），这个案件本次没有加载；磁盘文件未被改动')
      continue
    }
    const branches: unknown[] = []
    let unreadable = 0
    for (const name of files) {
      if (!name.endsWith('.json')) continue
      const parsed = parseJson(await api.read(dir + '/branches/' + name))
      if (parsed) branches.push(parsed)
      else unreadable += 1
    }
    const joined = joinCase(head, branches)
    if (!joined) {
      if ((head as { kind?: unknown }).kind === FILE_KIND_CASE) {
        info?.warnings.push('存档目录「' + dir + '」里没有能读出来的分支文件，这个案件暂时没有加载（文件仍在 saves/cases 里）')
      }
      continue
    }
    if (unreadable > 0) {
      info?.warnings.push('案件「' + joined.caseName + '」有 ' + unreadable + ' 个分支文件读不出来，已跳过（文件仍在 ' + dir + '/branches 里）')
    }
    if (info && !info.folders.has(joined.caseInstanceId)) {
      info.folders.set(joined.caseInstanceId, dir)
      const revision = (head as { revision?: unknown }).revision
      info.revisions.set(joined.caseInstanceId, typeof revision === 'number' && Number.isInteger(revision) && revision >= 0 ? revision : 0)
    }
    cases.push(joined)
  }
  return { schemaVersion: CASE_SCHEMA_VERSION, savedAt: new Date().toISOString(), cases }
}

/**
 * 读某些案件目录下的全部运行记录（journals/*.json）。
 * 传入 unreadable 时把「列出来了但读不出/解析不了」的文件路径记进去：
 * 这些 run 以后不能用内存里的空记录去覆盖它们。
 */
export async function loadJournalsFromFiles(api: SavesApi, folders: readonly string[], unreadable?: string[]): Promise<unknown[]> {
  const records: unknown[] = []
  for (const folder of folders) {
    const files = await api.listFiles(folder + '/journals')
    if (files === null) {
      // 目录级读取失败：不知道里面有哪些 run，标记整个目录不可覆盖（以 / 结尾的前缀）。
      unreadable?.push(folder + '/journals/')
      continue
    }
    for (const name of files) {
      if (!name.endsWith('.json')) continue
      const path = folder + '/journals/' + name
      const parsed = parseJson(await api.read(path)) as { version?: unknown } | null
      if (parsed && parsed.version === 1) records.push(parsed)
      else unreadable?.push(path)
    }
  }
  return records
}

/** 运行记录的文件镜像：每条 run 一个文件（不排队；文件后端启动时改用写入器的 writeJournal）。 */
export function createJournalMirror(api: SavesApi) {
  return (record: { runId: string; caseInstanceId: string }, folder: string): void => {
    void api.write(folder + '/journals/' + record.runId + '.json', JSON.stringify(record))
  }
}

/** 写盘失败：conflict = 别的窗口/进程改过同一个案件（需要刷新），否则是普通写入失败（可重试）。 */
export class SaveWriteError extends Error {
  readonly conflict: boolean

  constructor(message: string, conflict = false) {
    super(message)
    this.name = 'SaveWriteError'
    this.conflict = conflict
  }
}

export interface FileWriterOptions {
  /** caseInstanceId → 读档时的真实目录名 */
  folders?: ReadonlyMap<string, string>
  /** caseInstanceId → 读档时 case.json 的修订号 */
  revisions?: ReadonlyMap<string, number>
}

/**
 * 增量写入器：只写内容变化过的文件，并删掉已经不存在于库里的分支文件。
 * 每个文件先写 .tmp 再改名（服务端做 rename），避免写到一半断电留下坏文件。
 */
export function createFileWriter(api: SavesApi = fetchSavesApi(), options: FileWriterOptions = {}) {
  const written = new Map<string, string>()
  /** 固定目录：读档时的真实目录 / 改名后的新目录，优先于按案件名重算的结果 */
  const pinned = new Map<string, string>(options.folders ?? [])
  /** 最近一次写入时每个案件用的目录 */
  const known = new Map<string, string>()
  const revisions = new Map<string, number>(options.revisions ?? [])
  let chain: Promise<unknown> = Promise.resolve()

  function folderOf(item: Pick<StoredCase, 'caseName' | 'caseInstanceId'>): string {
    return pinned.get(item.caseInstanceId) ?? caseFolderOf(item)
  }

  function folderOfId(caseInstanceId: string): string | null {
    return pinned.get(caseInstanceId) ?? known.get(caseInstanceId) ?? null
  }

  /** 所有写盘串行：两条分支同时生成时，交错写入会让旧快照覆盖新内容。 */
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = chain.then(task)
    chain = run.catch(() => undefined)
    return run
  }

  function moveWritten(from: string, to: string): void {
    for (const [path, data] of [...written.entries()]) {
      if (!path.startsWith(from + '/')) continue
      written.delete(path)
      written.set(to + path.slice(from.length), data)
    }
  }

  async function writeHead(caseInstanceId: string, path: string, data: string): Promise<GuardedWriteOutcome> {
    const expected = revisions.get(caseInstanceId) ?? 0
    const payload = withRevision(data, expected + 1)
    const outcome: GuardedWriteOutcome = api.writeGuarded
      ? await api.writeGuarded(path, payload, expected)
      : (await api.write(path, payload)) ? 'ok' : 'failed'
    if (outcome === 'ok') revisions.set(caseInstanceId, expected + 1)
    return outcome
  }

  async function writeOnce(db: StoredDatabase): Promise<void> {
    const next = new Set<string>()
    const failed: string[] = []
    const conflicts: string[] = []
    for (const item of db.cases) {
      const folder = folderOf(item)
      known.set(item.caseInstanceId, folder)
      const files = splitCase(item, folder)
      for (const file of files) next.add(file.path)
      const [head, ...rest] = files
      const changed = rest.filter((file) => written.get(file.path) !== file.data)
      const stale = [...written.keys()].filter((path) => path.startsWith(folder + '/') && !next.has(path))
      if (written.get(head.path) === head.data && changed.length === 0 && stale.length === 0) continue
      // case.json 先写、并且必须成功：分支文件引用的是它里面的共享池
      const outcome = await writeHead(item.caseInstanceId, head.path, head.data)
      if (outcome === 'conflict') {
        conflicts.push(item.caseName)
        continue
      }
      if (outcome === 'failed') {
        failed.push('《' + item.caseName + '》case.json')
        continue
      }
      written.set(head.path, head.data)
      for (const file of changed) {
        if (await api.write(file.path, file.data)) written.set(file.path, file.data)
        else failed.push('《' + item.caseName + '》' + (file.path.split('/').pop() ?? file.path))
      }
      for (const path of stale) {
        if (path.includes('/branches/')) {
          // 删除失败（文件被占用/权限等）时保留 written 记录，下一次写入继续重试，并把失败上报给玩家；
          // 否则被删分支的旧文件留在磁盘，下次启动会被重新读回来“复活”。
          if (await api.remove(path)) written.delete(path)
          else failed.push('《' + item.caseName + '》' + (path.split('/').pop() ?? path) + '（删除失败）')
        } else {
          written.delete(path)
        }
      }
    }
    // 整个案件已经不在库里（删除）：清掉它写过的分支文件
    for (const stale of [...written.keys()]) {
      if (next.has(stale)) continue
      if (stale.endsWith('.json') && stale.includes('/branches/')) {
        if (await api.remove(stale)) written.delete(stale)
        else failed.push(stale + '（旧分支文件删除失败）')
      } else {
        written.delete(stale)
      }
    }
    if (conflicts.length > 0) {
      throw new SaveWriteError(
        '《' + conflicts.join('》《') + '》已经在另一个窗口（或另一个程序）里被改过。为了不互相覆盖，本窗口没有写入；请刷新页面后再继续。',
        true,
      )
    }
    if (failed.length > 0) {
      throw new SaveWriteError(
        '有 ' + failed.length + ' 个存档文件没能写进磁盘（' + failed.slice(0, 3).join('、') + (failed.length > 3 ? '…' : '')
          + '）。可能是文件被杀毒软件/同步盘占用、磁盘已满或目录只读。',
      )
    }
  }

  return {
    /**
     * 写整库快照。**必须串行**：两个分支同时生成时，两次快照交错会让后写的旧快照
     * 覆盖先写的新内容；排队后每次写的都是它自己那一刻的完整快照。失败时 reject。
     */
    write(db: StoredDatabase): Promise<void> {
      return enqueue(() => writeOnce(db))
    },
    /** 这个案件现在（或下次）写在哪个目录。 */
    folderOf,
    /** 按 ID 查已登记的目录；从没写过也没读过时返回 null。 */
    folderOfId,
    /** 运行记录也排进同一条队列：改名/删目录时不会被它在旧目录里重新建出来。 */
    writeJournal(caseInstanceId: string, runId: string, data: string, fallbackFolder: string): Promise<boolean> {
      return enqueue(async () => {
        const folder = folderOfId(caseInstanceId) ?? fallbackFolder
        return api.write(folder + '/journals/' + runId + '.json', data)
      })
    },
    removeJournal(caseInstanceId: string, runId: string, fallbackFolder: string): Promise<boolean> {
      return enqueue(async () => {
        const folder = folderOfId(caseInstanceId) ?? fallbackFolder
        return api.remove(folder + '/journals/' + runId + '.json')
      })
    },
    /**
     * 改案件目录：先在服务端整目录改名（journals 跟着走），成功后才调用 apply（改内存里的案件名）。
     * 失败时什么都不动，调用方提示玩家。apply 抛错时把目录改回去。
     */
    renameCase(caseInstanceId: string, toFolder: string, apply: () => void): Promise<{ ok: boolean; error?: string }> {
      return enqueue(async () => {
        const from = folderOfId(caseInstanceId)
        if (!from || from === toFolder) {
          pinned.set(caseInstanceId, toFolder)
          apply()
          return { ok: true }
        }
        const result: { ok: boolean; error?: string } = api.renameDir ? await api.renameDir(from, toFolder) : { ok: true }
        if (!result.ok) return { ok: false, error: result.error ?? '目录改名失败' }
        moveWritten(from, toFolder)
        pinned.set(caseInstanceId, toFolder)
        known.set(caseInstanceId, toFolder)
        try {
          apply()
        } catch (error) {
          const back: { ok: boolean; error?: string } = api.renameDir ? await api.renameDir(toFolder, from) : { ok: true }
          if (back.ok) {
            moveWritten(toFolder, from)
            pinned.set(caseInstanceId, from)
            known.set(caseInstanceId, from)
          }
          return { ok: false, error: error instanceof Error ? error.message : String(error) }
        }
        return { ok: true }
      })
    },
    /** 删除整个案件目录（排在之前的写入之后，不会被还没写完的快照重新建出来）。 */
    removeCase(caseInstanceId: string, fallbackFolder: string): Promise<boolean> {
      return enqueue(async () => {
        const folder = folderOfId(caseInstanceId) ?? fallbackFolder
        const ok = await api.remove(folder)
        for (const path of [...written.keys()]) {
          if (path.startsWith(folder + '/')) written.delete(path)
        }
        pinned.delete(caseInstanceId)
        known.delete(caseInstanceId)
        revisions.delete(caseInstanceId)
        return ok
      })
    },
    /** 测试/诊断：已经写过的文件数。 */
    size(): number { return written.size },
  }
}

export type FileWriter = ReturnType<typeof createFileWriter>
