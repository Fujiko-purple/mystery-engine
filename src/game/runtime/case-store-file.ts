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
 */

import { CASE_SCHEMA_VERSION, type StoredBranch, type StoredCase, type StoredDatabase } from './checkpoints'

export const SAVES_API = '/api/saves'
const FILE_KIND_CASE = 'mystery-engine-case'
const FILE_KIND_BRANCH = 'mystery-engine-branch'

export interface FileCaseEnvelope {
  kind: typeof FILE_KIND_CASE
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

/** 目录名：案件名（去掉文件名非法字符）+ 案件 ID 短码，保证可读也保证唯一。 */
export function caseFolderOf(item: Pick<StoredCase, 'caseName' | 'caseInstanceId'>): string {
  const safeName = String(item.caseName || '未命名案件')
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 40) || '未命名案件'
  // 用 ID 的尾段（随机短码）做后缀：可读、唯一、不带分支/案件前缀的噪音
  const shortId = String(item.caseInstanceId || 'case').split('-').pop()!.slice(0, 8) || 'case'
  return safeName + '-' + shortId
}

/** 库 → 文件列表（纯函数，便于单测与「先写文件后落库」的核对）。 */
export function splitDatabase(db: StoredDatabase): Array<{ path: string; data: string }> {
  const files: Array<{ path: string; data: string }> = []
  for (const item of db.cases) {
    const folder = caseFolderOf(item)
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
    files.push({ path: folder + '/case.json', data: JSON.stringify(caseEnvelope) })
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
  }
  return files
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

/** 增量写入器用到的文件接口；浏览器走 /api/saves，测试可注入假实现。 */
export interface SavesApi {
  listDirs(): Promise<string[]>
  listFiles(dir: string): Promise<string[]>
  read(path: string): Promise<string | null>
  write(path: string, data: string): Promise<boolean>
  remove(path: string): Promise<boolean>
}

export function fetchSavesApi(): SavesApi {
  const call = async (query: string, init?: RequestInit): Promise<Record<string, unknown> | null> => {
    try {
      const response = await fetch(SAVES_API + query, init)
      if (!response.ok) return null
      return await response.json() as Record<string, unknown>
    } catch {
      return null
    }
  }
  return {
    async listDirs() {
      const data = await call('?action=list')
      return Array.isArray(data?.dirs) ? (data!.dirs as string[]).map(String) : []
    },
    async listFiles(dir) {
      const data = await call('?action=list&path=' + encodeURIComponent(dir))
      return Array.isArray(data?.files) ? (data!.files as string[]).map(String) : []
    },
    async read(path) {
      const data = await call('?action=read&path=' + encodeURIComponent(path))
      return data && data.exists === true && typeof data.data === 'string' ? data.data : null
    },
    async write(path, data) {
      const result = await call('', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'write', path, data }),
      })
      return result?.ok === true
    },
    async remove(path) {
      const result = await call('', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', path }),
      })
      return result?.ok === true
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

/** 删除某个案件目录（重命名/删除案件后清理旧目录）。 */
export async function removeCaseFolder(folder: string): Promise<boolean> {
  try {
    const response = await fetch(SAVES_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', path: folder }),
    })
    return response.ok
  } catch {
    return false
  }
}

/** 服务端是否提供 /api/saves（没有就回退浏览器存储）。 */
export async function fileBackendAvailable(api: SavesApi = fetchSavesApi()): Promise<boolean> {
  const dirs = await api.listDirs()
  return Array.isArray(dirs)
}

function parseJson(raw: string | null): unknown {
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

/** 从文件读整库；文件后端不可用或为空返回 null。 */
export async function loadDatabaseFromFiles(api: SavesApi = fetchSavesApi()): Promise<StoredDatabase | null> {
  const dirs = await api.listDirs()
  if (!Array.isArray(dirs)) return null
  const cases: StoredCase[] = []
  for (const dir of dirs) {
    const head = parseJson(await api.read(dir + '/case.json'))
    if (!head) continue
    const files = await api.listFiles(dir + '/branches')
    const branches: unknown[] = []
    for (const name of files) {
      if (!name.endsWith('.json')) continue
      branches.push(parseJson(await api.read(dir + '/branches/' + name)))
    }
    const joined = joinCase(head, branches)
    if (joined) cases.push(joined)
  }
  return { schemaVersion: CASE_SCHEMA_VERSION, savedAt: new Date().toISOString(), cases }
}

/** 读某个案件目录下的全部运行记录（journals/*.json）。 */
export async function loadJournalsFromFiles(api: SavesApi, folders: readonly string[]): Promise<unknown[]> {
  const records: unknown[] = []
  for (const folder of folders) {
    const files = await api.listFiles(folder + '/journals')
    for (const name of files) {
      if (!name.endsWith('.json')) continue
      const raw = await api.read(folder + '/journals/' + name)
      if (!raw) continue
      const parsed = parseJson(raw) as { version?: unknown } | null
      if (parsed && parsed.version === 1) records.push(parsed)
    }
  }
  return records
}

/** 运行记录的文件镜像：每条 run 一个文件。 */
export function createJournalMirror(api: SavesApi) {
  return (record: { runId: string; caseInstanceId: string }, folder: string): void => {
    void api.write(folder + '/journals/' + record.runId + '.json', JSON.stringify(record))
  }
}

/**
 * 增量写入器：只写内容变化过的文件，并删掉已经不存在于库里的分支文件。
 * 每个文件先写 .tmp 再改名（服务端做 rename），避免写到一半断电留下坏文件。
 */
export function createFileWriter(api: SavesApi = fetchSavesApi()) {
  const written = new Map<string, string>()
  let chain: Promise<void> = Promise.resolve()

  async function writeOnce(db: StoredDatabase): Promise<void> {
    const files = splitDatabase(db)
    const next = new Set<string>()
    for (const file of files) {
      next.add(file.path)
      if (written.get(file.path) === file.data) continue
      if (await api.write(file.path, file.data)) written.set(file.path, file.data)
    }
    for (const stale of [...written.keys()]) {
      if (next.has(stale)) continue
      if (stale.endsWith('.json') && stale.includes('/branches/')) await api.remove(stale)
      written.delete(stale)
    }
  }

  return {
    /**
     * 写整库快照。**必须串行**：两个分支同时生成时，两次快照交错会让后写的旧快照
     * 覆盖先写的新内容；排队后每次写的都是它自己那一刻的完整快照。
     */
    write(db: StoredDatabase): Promise<void> {
      chain = chain.then(() => writeOnce(db)).catch(() => { /* 单次失败不影响后续写入 */ })
      return chain
    },
    /** 测试/诊断：已经写过的文件数。 */
    size(): number { return written.size },
  }
}
