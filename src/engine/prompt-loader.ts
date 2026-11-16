/**
 * 阶段提示词加载器:文件默认值 + 治理中心覆盖层。
 * 默认值来自 public/prompts/<id>.md(见 governance/prompt-files.ts);
 * config/prompt-overrides.json 存在同名 id 时优先使用覆盖文本。
 * 浏览器 fetch('/prompts/<file>'),Node 测试 fs 读 public/prompts。
 */

import { PROMPT_FILES } from '../governance/prompt-files'

export interface PromptOverride {
  text: string
  version: number
  updatedAt?: string
}

let cache: Record<string, PromptOverride> | null = null
const defaultCache = new Map<string, string>()

/** 读取 public/prompts 下的默认提示词;浏览器/Node 两套实现,失败返回 null。 */
async function loadDefaultPrompt(id: string): Promise<string | null> {
  const file = PROMPT_FILES[id]
  if (!file) return null
  if (defaultCache.has(id)) return defaultCache.get(id) ?? null
  try {
    if (typeof window !== 'undefined') {
      const res = await fetch('/prompts/' + file, { cache: 'no-cache' })
      if (res.ok) {
        const text = await res.text()
        defaultCache.set(id, text)
        return text
      }
    } else {
      const fs = await import('node:fs')
      const text = fs.readFileSync(new URL('../../public/prompts/' + file, import.meta.url), 'utf-8')
      defaultCache.set(id, text)
      return text
    }
  } catch {
    /* 文件缺失时回退代码常量 */
  }
  return null
}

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
  if (overrides[id]?.text !== undefined) return overrides[id].text
  return (await loadDefaultPrompt(id)) ?? fallback
}

/** 当前覆盖版本(没有覆盖返回 null),用于 Trace 记录 */
export async function getPromptVersion(id: string): Promise<number | null> {
  const overrides = await loadOverrides()
  return overrides[id]?.version ?? null
}

/** 提示词保存后让缓存失效 */
export function invalidatePromptCache(): void {
  cache = null
  defaultCache.clear()
}

if (typeof window !== 'undefined') {
  window.addEventListener('prompts-changed', invalidatePromptCache)
}
