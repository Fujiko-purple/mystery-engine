/**
 * 结局归档:已完结案件的本地档案(localStorage)
 * 只归档「走到结局」的故事;存档内容含完整剧情回放,可随时回看。
 * 开局时读取历史案件主题,注入 AI 避免同质化。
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
  turns: number
  clues: number
  keyClues: number
  /** 完整剧情回放 */
  history: TurnEntry[]
}

const STORAGE_KEY = 'mystery-archive'

function readLocal(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
  } catch {
    return null
  }
}

/** 读取全部档案(新的在前) */
export function getArchive(): ArchiveEntry[] {
  const raw = readLocal()
  if (!raw) return []
  try {
    const list = JSON.parse(raw) as ArchiveEntry[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/** 新增一条档案(存到最前,上限 50 条防止撑爆 localStorage) */
export function saveArchiveEntry(entry: ArchiveEntry): void {
  try {
    const list = [entry, ...getArchive()].slice(0, 50)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    /* 存储不可用(如隐私模式)时静默失败 */
  }
}

/** 生成防同质化提示:已玩过的案件主题列表 */
export function buildHistoryTopics(): string {
  const list = getArchive()
  if (list.length === 0) return ''
  return list
    .slice(0, 10)
    .map((a) => `《${a.sceneName}》(${a.difficulty}·${a.title})`)
    .join('、')
}
