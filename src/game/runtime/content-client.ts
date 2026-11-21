export type ContentKind = 'prompts' | 'constraint-packs' | 'prompt-versions'

export interface ContentFileInfo {
  id: string
  updatedAt?: string
}

/** 最近一次写内容文件失败的原因（服务端会回一句中文原因，例如「非法内容」）。 */
let lastContentError = ''

export function getLastContentError(): string {
  return lastContentError
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) {
    // 服务端失败会回一句纯文本原因（如「非法内容」「active 是保留名」），带出来给面板显示
    const reason = await response.text().catch(() => '')
    throw new Error('内容接口失败：' + response.status + (reason ? ' ' + reason.trim().slice(0, 120) : ''))
  }
  const text = await response.text()
  if (!text) return undefined as T
  try { return JSON.parse(text) as T } catch { return text as unknown as T }
}

export async function listContentFiles(kind: ContentKind): Promise<ContentFileInfo[]> {
  const data = await request<unknown>('/api/content?type=' + encodeURIComponent(kind))
  if (!Array.isArray(data)) return []
  return data.map((item) => {
    const raw = item && typeof item === 'object' ? item as Record<string, unknown> : {}
    return { id: String(raw.id ?? ''), updatedAt: String(raw.updatedAt ?? '') }
  }).filter((item) => item.id.length > 0)
}

export async function readContentFile(kind: ContentKind, id: string): Promise<string | null> {
  try {
    const data = await request<{ content?: unknown }>('/api/content?type=' + encodeURIComponent(kind) + '&id=' + encodeURIComponent(id))
    return typeof data.content === 'string' ? data.content : null
  } catch {
    return null
  }
}

export async function writeContentFile(kind: ContentKind, id: string, content: string, promptId = ''): Promise<boolean> {
  lastContentError = ''
  try {
    await request('/api/content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: kind, promptId, id, content }),
    })
    return true
  } catch (error) {
    lastContentError = error instanceof Error ? error.message : String(error)
    return false
  }
}

export async function listPromptFolders(): Promise<ContentFileInfo[]> {
  const data = await request<unknown>('/api/content?type=prompt-folders')
  if (!Array.isArray(data)) return []
  return data.map((item) => {
    const raw = item && typeof item === 'object' ? item as Record<string, unknown> : {}
    return { id: String(raw.id ?? ''), updatedAt: String(raw.updatedAt ?? '') }
  }).filter((item) => item.id.length > 0)
}

export async function readPromptActive(promptId: string): Promise<string | null> {
  try {
    const data = await request<{ content?: unknown }>('/api/content?type=prompt-active&promptId=' + encodeURIComponent(promptId) + '&id=active')
    return typeof data.content === 'string' ? data.content : null
  } catch {
    return null
  }
}

export async function writePromptActive(promptId: string, version: string): Promise<boolean> {
  try {
    await request('/api/content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'prompt-active', promptId, id: 'active', content: version }),
    })
    return true
  } catch {
    return false
  }
}

export async function listPromptVersions(promptId: string): Promise<ContentFileInfo[]> {
  const data = await request<unknown>('/api/content?type=prompt-versions&promptId=' + encodeURIComponent(promptId))
  if (!Array.isArray(data)) return []
  return data.map((item) => {
    const raw = item && typeof item === 'object' ? item as Record<string, unknown> : {}
    return { id: String(raw.id ?? ''), updatedAt: String(raw.updatedAt ?? '') }
  }).filter((item) => item.id.length > 0)
}

export async function readPromptVersion(promptId: string, id: string): Promise<string | null> {
  try {
    const data = await request<{ content?: unknown }>('/api/content?type=prompt-versions&promptId=' + encodeURIComponent(promptId) + '&id=' + encodeURIComponent(id))
    return typeof data.content === 'string' ? data.content : null
  } catch {
    return null
  }
}

export async function writePromptVersion(promptId: string, id: string, content: string): Promise<boolean> {
  return writeContentFile('prompt-versions', id, content, promptId)
}

export async function deletePromptVersion(promptId: string, id: string): Promise<boolean> {
  try {
    await request('/api/content?type=prompt-versions&promptId=' + encodeURIComponent(promptId) + '&id=' + encodeURIComponent(id), { method: 'DELETE' })
    return true
  } catch {
    return false
  }
}

export async function deleteContentFile(kind: ContentKind, id: string): Promise<boolean> {
  try {
    await request('/api/content?type=' + encodeURIComponent(kind) + '&id=' + encodeURIComponent(id), { method: 'DELETE' })
    return true
  } catch {
    return false
  }
}
