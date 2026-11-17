export type ContentKind = 'prompts' | 'constraint-packs'

export interface ContentFileInfo {
  id: string
  updatedAt?: string
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) throw new Error('内容接口失败：' + response.status)
  return await response.json() as T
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

export async function writeContentFile(kind: ContentKind, id: string, content: string): Promise<boolean> {
  try {
    await request('/api/content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: kind, id, content }),
    })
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
