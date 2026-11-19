import { listPromptFolders, readPromptActive, readPromptVersion } from './content-client'

export interface PromptContentMeta {
  /** active.txt 指向的版本名；没有 active.txt 时为 default。 */
  active: string
}

const cache = new Map<string, string>()
const meta = new Map<string, PromptContentMeta>()
let available = false

/** content 接口不可用/无目录时通知外壳刷新（提示词面板据此显示「内置默认」）。 */
function notifyPromptContentChanged(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('prompt-content-changed'))
  } catch {
    /* 忽略 */
  }
}

/** 启动时读取 content/prompts/<promptId>/active.txt 指向的版本文本，并记下生效版本名。 */
export async function loadPromptContentFiles(): Promise<void> {
  try {
    const folders = await listPromptFolders()
    available = folders.length > 0
    await Promise.all(folders.map(async (folder) => {
      try {
        const active = (await readPromptActive(folder.id))?.trim() || 'default'
        const body = await readPromptVersion(folder.id, active)
        if (body && body.trim()) cache.set(folder.id, body)
        meta.set(folder.id, { active })
      } catch {
        /* 单份提示词读取失败不影响其它 */
      }
    }))
  } catch {
    /* content 接口不可用时回退内置提示词 */
  }
  notifyPromptContentChanged()
}

export function getContentPromptDefault(promptId: string): string | null {
  return cache.get(promptId) ?? null
}

export function setContentPromptDefault(promptId: string, text: string): void {
  if (text.trim()) cache.set(promptId, text)
  else cache.delete(promptId)
  notifyPromptContentChanged()
}

export function listContentPromptIds(): string[] {
  return [...cache.keys()]
}

/** 某份提示词的 content 生效版本；没读到 content 目录时为 null。 */
export function getPromptContentMeta(promptId: string): PromptContentMeta | null {
  return meta.get(promptId) ?? null
}

/** 设置里切换/重命名/删除版本后同步缓存，避免核验面板显示旧版本名。 */
export function notePromptActiveVersion(promptId: string, version: string): void {
  if (!promptId) return
  meta.set(promptId, { active: version || 'default' })
  notifyPromptContentChanged()
}

/** content 提示词目录是否可用；启动时一个目录都没读到就是 false。 */
export function isPromptContentAvailable(): boolean {
  return available
}
