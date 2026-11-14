/**
 * 浏览器端 OperatorHost:把 config.ts(localStorage)、/api/prompts、/api/tool-schemas、
 * /api/trace 与治理审计接口接到受控 Agent 的纯逻辑上。
 *
 * - 提供商 Key 只留在本机 localStorage,交给 Agent 前也只用于 keyConfigured 判断;
 * - 版本/审计优先写 /api/operator/*(logs/*.jsonl),静态部署无后端时 localStorage 兜底。
 */

import { loadLlmProfiles, loadLlmRouting, saveLlmRouting } from '../config'
import { PROMPT_DEFS } from './prompt-defs'
import { TOOL_SCHEMA_CATALOG } from './tool-schema-registry'
import { normalizeOperatorAuditEntry, normalizeOperatorVersion, type OperatorAuditEntry, type OperatorHost, type OperatorPromptCatalogItem, type OperatorPromptOverride, type OperatorRouting, type OperatorSchemaCatalogItem, type OperatorSchemaOverride, type OperatorTraceSummary, type OperatorVersion } from './operator-agent'
import type { TraceCall } from './trace'

const VERSION_FALLBACK_KEY = 'mystery-operator-versions'
const AUDIT_FALLBACK_KEY = 'mystery-operator-audit'
const FALLBACK_LIMIT = 200

function readLocalArray(key: string): unknown[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function appendLocalArray(key: string, entry: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return
    const list = readLocalArray(key)
    list.push(entry)
    localStorage.setItem(key, JSON.stringify(list.slice(-FALLBACK_LIMIT)))
  } catch {
    /* 存储不可用:服务端日志仍可工作 */
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok) throw new Error((await res.text().catch(() => '')) || '请求失败 HTTP ' + res.status)
  return (await res.json()) as T
}

async function readJournal<T>(kind: 'versions' | 'audit'): Promise<T[]> {
  try {
    const rows = await fetchJson<unknown[]>('/api/operator/' + kind)
    if (Array.isArray(rows)) return rows as T[]
  } catch {
    /* 静态预览 / 后端未启动:走 localStorage */
  }
  const fallback = kind === 'versions' ? VERSION_FALLBACK_KEY : AUDIT_FALLBACK_KEY
  return readLocalArray(fallback) as T[]
}

async function appendJournal(kind: 'versions' | 'audit', entry: unknown): Promise<void> {
  const localKey = kind === 'versions' ? VERSION_FALLBACK_KEY : AUDIT_FALLBACK_KEY
  appendLocalArray(localKey, entry)
  try {
    await fetchJson('/api/operator/' + kind, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    })
  } catch {
    /* 后端不可用时仅保留本地审计;下一轮仍可在设置里看到 */
  }
}

async function readGmRulesText(): Promise<string> {
  try {
    const res = await fetch('/api/config/system-prompt')
    return res.ok ? await res.text() : ''
  } catch {
    return ''
  }
}

function summarizeTrace(row: TraceCall): OperatorTraceSummary {
  return {
    ...(row.ts ? { ts: row.ts } : {}),
    ...(row.runId ? { runId: row.runId } : {}),
    ...(row.stage ? { stage: row.stage } : {}),
    ...(row.promptId ? { promptId: row.promptId } : {}),
    ...(row.model ? { model: row.model } : {}),
    ...(typeof row.durationMs === 'number' ? { durationMs: row.durationMs } : {}),
    ...(typeof row.ok === 'boolean' ? { ok: row.ok } : {}),
  }
}

export function createBrowserOperatorHost(): OperatorHost {
  return {
    async readProviders() {
      return loadLlmProfiles().profiles.map((profile) => ({
        id: profile.id,
        name: profile.name,
        baseUrl: profile.baseUrl,
        protocol: profile.protocol,
        apiKey: profile.apiKey,
        models: profile.models.map((model) => ({ id: model.id, ...(model.label ? { label: model.label } : {}) })),
      }))
    },
    async readSelection() {
      return loadLlmProfiles().selection
    },
    async readRouting(): Promise<OperatorRouting> {
      const routing = loadLlmRouting()
      return {
        roles: { ...routing.roles },
        stages: { ...routing.stages },
        params: { ...routing.params },
      }
    },

    async readPromptCatalog(): Promise<OperatorPromptCatalogItem[]> {
      const gmRules = await readGmRulesText()
      return PROMPT_DEFS.map((def) => ({
        id: def.id,
        name: def.name,
        stage: def.stage,
        role: def.role,
        defaultText: def.id === 'gm-rules' ? gmRules : def.defaultText,
      }))
    },
    async readPromptOverrides(): Promise<Record<string, OperatorPromptOverride>> {
      try {
        const data = await fetchJson<{ overrides?: Record<string, OperatorPromptOverride> }>('/api/prompts')
        return data.overrides ?? {}
      } catch {
        return {}
      }
    },
    async readSchemaCatalog(): Promise<OperatorSchemaCatalogItem[]> {
      return TOOL_SCHEMA_CATALOG.map((item) => ({
        name: item.name,
        description: item.description,
        parameters: item.parameters,
      }))
    },
    async readSchemaOverrides(): Promise<Record<string, OperatorSchemaOverride>> {
      try {
        const data = await fetchJson<{ overrides?: Record<string, OperatorSchemaOverride> }>('/api/tool-schemas')
        return data.overrides ?? {}
      } catch {
        return {}
      }
    },
    async readTrace(limit: number): Promise<OperatorTraceSummary[]> {
      try {
        const rows = await fetchJson<TraceCall[]>('/api/trace')
        return Array.isArray(rows) ? rows.slice(-limit).map(summarizeTrace) : []
      } catch {
        return []
      }
    },

    async writeRouting(routing: OperatorRouting): Promise<void> {
      saveLlmRouting(routing)
    },
    async writePrompt(id: string, text: string | null): Promise<void> {
      if (text === null) {
        const res = await fetch('/api/prompts?id=' + encodeURIComponent(id), { method: 'DELETE' })
        if (!res.ok) throw new Error(await res.text())
      } else {
        const res = await fetch('/api/prompts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, text }),
        })
        if (!res.ok) throw new Error(await res.text())
      }
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('prompts-changed'))
    },
    async writeSchema(name: string, description: string | null, parameters?: Record<string, unknown>): Promise<void> {
      if (description === null) {
        const res = await fetch('/api/tool-schemas?name=' + encodeURIComponent(name), { method: 'DELETE' })
        if (!res.ok) throw new Error(await res.text())
      } else {
        const res = await fetch('/api/tool-schemas', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, description, parameters }),
        })
        if (!res.ok) throw new Error(await res.text())
      }
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('tool-schemas-changed'))
    },

    async readVersions(): Promise<OperatorVersion[]> {
      const rows = await readJournal<unknown>('versions')
      return rows.map(normalizeOperatorVersion).filter((item): item is OperatorVersion => !!item)
    },
    async appendVersion(version: OperatorVersion): Promise<void> {
      await appendJournal('versions', version)
    },
    async readAudit(): Promise<OperatorAuditEntry[]> {
      const rows = await readJournal<unknown>('audit')
      return rows.map(normalizeOperatorAuditEntry).filter((item): item is OperatorAuditEntry => !!item)
    },
    async appendAudit(entry: OperatorAuditEntry): Promise<void> {
      await appendJournal('audit', entry)
    },
  }
}
