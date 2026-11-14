/**
 * 工具 schema registry：默认 schema 来自 ToolDef，治理中心只覆盖 description / parameters。
 *
 * 生效路径：
 *   浏览器 → GET /api/tool-schemas（保存后由 tool-schemas-changed 事件失效）
 *   Node 测试 → 直接读 config/tool-schema-overrides.json
 *
 * executor、limit、singleton 等机器行为永远来自代码，schema 覆盖不会改变执行器。
 */

import type { LlmTool, ToolDef } from '../engine/tool-def'
import { TOOL_DEFS } from '../engine/tools'
import { validateToolSchemaInput, type ToolSchemaBase, type ToolSchemaInput } from './tool-schema'

export interface ToolSchemaOverride extends ToolSchemaInput {
  version: number
  updatedAt?: string
}

export type ToolSchemaOverrideMap = Record<string, ToolSchemaOverride>

export interface ToolSchemaCatalogItem extends ToolSchemaBase {
  limit?: number
  singleton?: boolean
  isOptionsTool?: boolean
  isSceneChange?: boolean
  truthOnly?: boolean
}

/** 只暴露可展示的元数据，不把 executor 带到 UI */
export const TOOL_SCHEMA_CATALOG: ToolSchemaCatalogItem[] = TOOL_DEFS.map((d) => ({
  name: d.name,
  description: d.description,
  parameters: d.parameters,
  limit: d.limit,
  singleton: d.singleton,
  isOptionsTool: d.isOptionsTool,
  isSceneChange: d.isSceneChange,
  truthOnly: d.truthOnly,
}))

const BASE_BY_NAME = new Map(TOOL_SCHEMA_CATALOG.map((d) => [d.name, d]))

let overrideCache: ToolSchemaOverrideMap | null = null
let effectiveDefsCache: ToolDef[] | null = null

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** 把磁盘/API 数据归一化；无效项丢弃而不是让整局游戏起不来 */
export function normalizeToolSchemaOverrides(raw: unknown): ToolSchemaOverrideMap {
  const out: ToolSchemaOverrideMap = {}
  if (!isRecord(raw)) return out
  for (const [name, value] of Object.entries(raw)) {
    const base = BASE_BY_NAME.get(name)
    if (!base || !isRecord(value)) continue
    const checked = validateToolSchemaInput(base, value)
    if (!checked.ok || !checked.value) continue
    const version = Number(value.version)
    out[name] = {
      ...checked.value,
      version: Number.isInteger(version) && version > 0 ? version : 1,
      ...(typeof value.updatedAt === 'string' ? { updatedAt: value.updatedAt } : {}),
    }
  }
  return out
}

/** 读取覆盖（带缓存）。browser 通过 API，Node 直接读文件。 */
export async function loadToolSchemaOverrides(): Promise<ToolSchemaOverrideMap> {
  if (overrideCache) return overrideCache
  try {
    if (typeof window !== 'undefined') {
      const res = await fetch('/api/tool-schemas')
      if (res.ok) {
        const data = (await res.json()) as { overrides?: unknown }
        overrideCache = normalizeToolSchemaOverrides(data.overrides)
        return overrideCache
      }
    } else {
      const fs = await import('node:fs')
      const file = new URL('../../config/tool-schema-overrides.json', import.meta.url)
      const text = fs.readFileSync(file, 'utf-8')
      overrideCache = normalizeToolSchemaOverrides(JSON.parse(text))
      return overrideCache
    }
  } catch {
    /* 没有覆盖文件 / 文件损坏 = 全部使用默认 schema */
  }
  overrideCache = {}
  return overrideCache
}

/** 合并默认 ToolDef 与覆盖，executor/limit 等元数据保持不变（纯函数，便于测试） */
export function applyToolSchemaOverrides(defs: ToolDef[], overrides: ToolSchemaOverrideMap): ToolDef[] {
  return defs.map((d) => {
    const o = overrides[d.name]
    return o ? { ...d, description: o.description, parameters: o.parameters } : d
  })
}

export async function getEffectiveToolDefs(): Promise<ToolDef[]> {
  if (effectiveDefsCache) return effectiveDefsCache
  const overrides = await loadToolSchemaOverrides()
  effectiveDefsCache = applyToolSchemaOverrides(TOOL_DEFS, overrides)
  return effectiveDefsCache
}

/** 发给 LLM 的工具清单（已应用覆盖） */
export async function getEffectiveTools(): Promise<LlmTool[]> {
  return (await getEffectiveToolDefs()).map((d) => ({
    type: 'function',
    function: { name: d.name, description: d.description, parameters: d.parameters },
  }))
}

/** trace 记录用：同步读取缓存中的版本（调用前已 load） */
export function getCachedToolSchemaVersion(name: string): number | null {
  return overrideCache?.[name]?.version ?? null
}

/** 前端保存后让缓存失效；下一轮调用生效 */
export function invalidateToolSchemaCache(): void {
  overrideCache = null
  effectiveDefsCache = null
}

if (typeof window !== 'undefined') {
  window.addEventListener('tool-schemas-changed', invalidateToolSchemaCache)
}
