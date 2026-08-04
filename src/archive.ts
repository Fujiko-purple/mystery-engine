/**
 * 案件归档:已完结案件的本地档案
 * 单一数据源 = 本地文件 saves/cases/<id>.json(经 vite 代理 /api/cases 读写)
 * 一局 = 一个文件:结局摘要 + 完整剧情回放 + 案件真相大纲(有真相预生成的局)。
 * 优点:换浏览器/清缓存不丢;文件可直接打开交给 AI/脚本分析。
 * localStorage 仅用于一次性迁移旧版本数据(见 migrateLegacyArchive)。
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
  /** 结局摘要(AI 结局判定时写:剧情核心/手法诡计/核心人物/结构特点,防同质化注入用) */
  summary: string
  turns: number
  clues: number
  keyClues: number
  /** 完整剧情回放 */
  history: TurnEntry[]
  /** 案件真相大纲(真相预生成的局才有;结局时才落盘,中途退出不留文件) */
  truth?: import('./engine/types').CaseTruth
}

/** 旧版本 localStorage 存储键(仅迁移用) */
const STORAGE_KEY = 'mystery-archive'

/** 读取全部档案(新的在前)。读取失败返回 [] */
export async function getArchive(): Promise<ArchiveEntry[]> {
  try {
    const res = await fetch('/api/cases')
    if (!res.ok) return []
    const list = (await res.json()) as ArchiveEntry[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/** 新增一条档案(写入本地文件,同 id 覆盖;返回是否成功,
 *  调用方据此决定是否标记「已归档」——写盘失败不误标,否则刷新后档案凭空消失) */
export async function saveArchiveEntry(entry: ArchiveEntry): Promise<boolean> {
  try {
    const res = await fetch('/api/cases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    })
    return res.ok
  } catch {
    return false
  }
}

/** 删除一条档案(返回是否成功,供 UI 决定是否刷新列表) */
export async function deleteArchiveEntry(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/cases?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    return res.ok
  } catch {
    return false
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
 * 生成防同质化提示:已玩过的案件摘要列表(注入 AI 避免剧情雷同)
 * 摘要完整注入不截断(仅防异常数据截到 500 字);最多 10 条
 */
export function buildHistoryTopics(list: ArchiveEntry[]): string {
  if (list.length === 0) return ''
  const items = list
    .slice(0, 10)
    .map((a) => `《${a.sceneName}》(${a.difficulty}·${a.title}):${(a.summary ?? '').slice(0, 500)}`)
    .join('\n')
  return `【历史案件摘要】(以下剧情你都已主持过,新案件的诡计/核心人物/设定不得与其雷同,务必创新;允许变体,但手法机制与核心人物必须变化):\n${items}`
}
