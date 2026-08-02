/**
 * 结局归档:已完结案件的本地档案
 * 单一数据源 = 本地文件 saves/archive/<id>.json(经 vite 代理 /api/archive 读写)
 * 优点:换浏览器/清缓存不丢;文件可直接打开交给 AI/脚本分析。
 * localStorage 仅用于一次性迁移旧版本数据(见 migrateLegacyArchive)。
 * 只归档「走到结局」的故事;存档内容含完整剧情回放。
 */

/** 剧情回放条目(引擎快照不含,仅 UI 层记录) */
export interface TurnEntry {
  turn: number
  action: string
  text: string
  reward: string | null
  warning: string | null
}

/** 一局归档 */
export interface ArchiveEntry {
  id: string
  /** 归档日期 */
  date: string
  /** 案件名 */
  sceneName: string
  difficulty: string
  /** 结局类型:win/lose/ap-exhausted/social-fail */
  result: string
  /** 结局标题(如:真相大白) */
  title: string
  /** 真相/结局摘要 */
  summary: string
  /** 案件套路总结(结局后 AI 单独提炼,防同质化注入用;生成中可为空) */
  review?: string
  turns: number
  clues: number
  keyClues: number
  /** 完整剧情回放 */
  history: TurnEntry[]
}

/** 旧版本 localStorage 存储键(仅迁移用) */
const STORAGE_KEY = 'mystery-archive'

/** 读取全部档案(新的在前)。读取失败返回 [] */
export async function getArchive(): Promise<ArchiveEntry[]> {
  try {
    const res = await fetch('/api/archive')
    if (!res.ok) return []
    const list = (await res.json()) as ArchiveEntry[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/** 新增一条档案(写入本地文件,失败静默不影响游戏) */
export async function saveArchiveEntry(entry: ArchiveEntry): Promise<void> {
  try {
    await fetch('/api/archive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    })
  } catch {
    /* 写入失败不影响游戏 */
  }
}

/** 删除一条档案(返回是否成功,供 UI 决定是否刷新列表) */
export async function deleteArchiveEntry(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/archive?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    return res.ok
  } catch {
    return false
  }
}

/** 案件真相(落盘用:真相 + 案件信息) */
export interface TruthRecord {
  id: string
  /** 生成时间 */
  createdAt: string
  sceneName: string
  difficulty: string
  /** 审查是否通过(失败重试后最终通过的为 true) */
  reviewed: boolean
  /** 案件真相本体 */
  truth: import('./engine/types').CaseTruth
}

/** 保存案件真相到本地文件 saves/truths/(失败静默,不阻塞游戏) */
export async function saveTruth(record: TruthRecord): Promise<void> {
  try {
    await fetch('/api/truths', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    })
  } catch {
    /* 落盘失败不影响游戏(真相已在内存) */
  }
}

/** 一次性迁移:旧版本存于 localStorage 的档案写入本地文件后清空 */
export async function migrateLegacyArchive(): Promise<void> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    const list = JSON.parse(raw) as ArchiveEntry[]
    if (Array.isArray(list) && list.length > 0) {
      for (const e of list) await saveArchiveEntry(e)
    }
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* 迁移失败不阻塞(旧数据仍在 localStorage,不会丢) */
  }
}

/**
 * 生成防同质化提示:已玩过的案件套路列表(注入 AI 避免剧情雷同)
 * 优先用结局后提炼的 review(套路级:诡计/核心人物/手法),没有则退用 summary
 */
export function buildHistoryTopics(list: ArchiveEntry[]): string {
  if (list.length === 0) return ''
  const items = list
    .slice(0, 10)
    .map((a) => `《${a.sceneName}》(${a.difficulty}·${a.title}):${(a.review || a.summary).slice(0, 80)}`)
    .join('\n')
  return `【历史案件套路】(你已主持过以下案件,新案件的诡计/核心人物/设定不得与其雷同,务必创新;允许变体,但手法机制与核心人物必须变化):\n${items}`
}
