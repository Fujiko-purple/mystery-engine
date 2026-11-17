import { listContentFiles, readContentFile } from './content-client'

const cache = new Map<string, string>()

/** 启动时从 content/prompts/*.md 加载默认提示词；失败保留内置生成值。 */
export async function loadPromptContentFiles(): Promise<void> {
  try {
    const files = await listContentFiles('prompts')
    for (const file of files) {
      const body = await readContentFile('prompts', file.id)
      if (body && body.trim()) cache.set(file.id, body)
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
