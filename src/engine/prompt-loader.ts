/**
 * 阶段提示词加载器:治理中心的可编辑覆盖层。
 * 默认值仍在代码里;config/prompt-overrides.json 存在同名 id 时优先使用覆盖文本。
 * 浏览器经 /api/prompts 读取;Node 测试直接读文件。
 */

export interface PromptOverride {
  text: string
  version: number
  updatedAt?: string
}

let cache: Record<string, PromptOverride> | null = null

/** 读取全部覆盖(带缓存;保存后由 prompts-changed 事件失效) */
async function loadOverrides(): Promise<Record<string, PromptOverride>> {
  if (cache) return cache
  try {
    if (typeof window !== 'undefined') {
      const res = await fetch('/api/prompts')
      if (res.ok) {
        const data = (await res.json()) as { overrides?: Record<string, PromptOverride> }
        cache = data.overrides ?? {}
        return cache
      }
    } else {
      const fs = await import('node:fs')
      const file = new URL('../../config/prompt-overrides.json', import.meta.url)
      cache = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, PromptOverride>
      return cache
    }
  } catch {
    /* 没有覆盖文件 = 全用默认 */
  }
  cache = {}
  return cache
}

/** 取一份阶段提示词:有覆盖用覆盖,否则用代码内置默认值 */
export async function loadPrompt(id: string, fallback: string): Promise<string> {
  const overrides = await loadOverrides()
  return overrides[id]?.text ?? fallback
}

/** 当前覆盖版本(没有覆盖返回 null),用于 Trace 记录 */
export async function getPromptVersion(id: string): Promise<number | null> {
  const overrides = await loadOverrides()
  return overrides[id]?.version ?? null
}

/** 提示词保存后让缓存失效 */
export function invalidatePromptCache(): void {
  cache = null
}

if (typeof window !== 'undefined') {
  window.addEventListener('prompts-changed', invalidatePromptCache)
}
