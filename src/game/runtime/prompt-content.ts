import { listPromptFolders, readPromptActive, readPromptVersion } from './content-client'

const cache = new Map<string, string>()

/** 启动时读取 content/prompts/<promptId>/active.txt 指向的版本文本。 */
export async function loadPromptContentFiles(): Promise<void> {
  try {
    const folders = await listPromptFolders()
    for (const folder of folders) {
      const active = (await readPromptActive(folder.id))?.trim() || 'default'
      const body = await readPromptVersion(folder.id, active)
      if (body && body.trim()) cache.set(folder.id, body)
    }
  } catch {
    /* content 接口不可用时回退内置提示词 */
  }
}

export function getContentPromptDefault(promptId: string): string | null {
  return cache.get(promptId) ?? null
}

export function setContentPromptDefault(promptId: string, text: string): void {
  if (text.trim()) cache.set(promptId, text)
  else cache.delete(promptId)
}

export function listContentPromptIds(): string[] {
  return [...cache.keys()]
}
