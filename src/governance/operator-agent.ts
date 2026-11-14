/**
 * 受控治理 Agent(Phase 5):只读工具 + dry-run + 确认写入 + 版本回滚 + 审计。
 *
 * 设计边界:
 * - 纯 TypeScript,不直接访问 DOM / 文件系统;所有读写通过 OperatorHost 端口注入。
 * - 只读工具只暴露治理元数据;提供商 Key 永远不出现在返回值/审计里。
 * - 任何写入都必须先 plan(dry-run diff),再显式确认 apply,并生成可回滚版本。
 * - .env / API Key / 任意文件路径不在工具白名单内,参数里出现直接拒绝。
 * - 审计与版本由 Host 持久化(浏览器实现: /api/operator/* + localStorage 兜底)。
 */

import { getStageDef } from './stage-catalog'
import { validateToolSchemaInput, type ToolSchemaBase } from './tool-schema'
import type { StateDiffEntry } from './trace'

/* ---------------- 数据类型 ---------------- */

export interface OperatorModelChoice {
  profileId: string
  model: string
}

export interface OperatorStageParams {
  temperature?: number
  maxTokens?: number
}

/** 与 LlmRouting 结构兼容;此处不依赖 config.ts,便于 Node 测试注入。 */
export interface OperatorRouting {
  roles: Record<string, OperatorModelChoice>
  stages: Record<string, OperatorModelChoice>
  params: Record<string, OperatorStageParams>
}

export interface OperatorProviderRecord {
  id: string
  name: string
  baseUrl: string
  protocol: string
  /** 仅 Host 内部使用;OperatorAgent 的红acted视图不会返回该字段。 */
  apiKey?: string
  models: Array<{ id: string; label?: string }>
}

export interface OperatorSelection {
  profileId: string
  model: string
}

export interface OperatorProviderView {
  id: string
  name: string
  /** 已移除 URL 中的账号密码与 key/token 查询参数。 */
  baseUrl: string
  protocol: string
  /** 只告诉 Agent「是否已配置 Key」,不返回 Key 本身。 */
  keyConfigured: boolean
  modelCount: number
}

export interface OperatorModelView {
  profileId: string
  profileName: string
  modelId: string
  label: string
  selected: boolean
}

export interface OperatorPromptCatalogItem {
  id: string
  name: string
  stage: string
  role: string
  defaultText?: string
}

export interface OperatorPromptOverride {
  text: string
  version: number
  updatedAt?: string
}

export interface OperatorPromptView extends OperatorPromptCatalogItem {
  overridden: boolean
  version: number | null
  /** 覆盖文本或代码默认文本;只读工具允许读取提示词内容。 */
  text: string
}

export interface OperatorPromptSummary {
  id: string
  name: string
  stage: string
  role: string
  overridden: boolean
  version: number | null
}

export interface OperatorSchemaCatalogItem extends ToolSchemaBase {}

export interface OperatorSchemaOverride {
  description: string
  parameters: Record<string, unknown>
  version: number
  updatedAt?: string
}

export interface OperatorSchemaView {
  name: string
  description: string
  parameters: Record<string, unknown>
  overridden: boolean
  version: number | null
}

export interface OperatorTraceSummary {
  ts?: string
  runId?: string
  stage?: string
  promptId?: string
  model?: string
  durationMs?: number
  ok?: boolean
}

export interface OperatorVersion {
  id: string
  ts: string
  kind: 'stage-model' | 'prompt' | 'schema'
  /** stage:<stageId> / prompt:<promptId> / schema:<toolName> */
  target: string
  label: string
  before: unknown
  after: unknown
  planId: string
  auditId: string
  /** 本次版本是否由回滚某个版本产生。 */
  rollbackOf?: string
}

export type OperatorAuditAction = 'read' | 'plan' | 'apply' | 'rollback-plan' | 'rollback' | 'error'

export interface OperatorAuditEntry {
  id: string
  ts: string
  action: OperatorAuditAction
  tool: string
  target: string
  summary: string
  ok: boolean
  planId?: string
  versionId?: string
}

export interface OperatorSnapshot {
  providers: OperatorProviderView[]
  models: OperatorModelView[]
  prompts: OperatorPromptSummary[]
  schemas: OperatorSchemaView[]
  trace: OperatorTraceSummary[]
  routing: OperatorRouting
  versions: OperatorVersion[]
  audit: OperatorAuditEntry[]
  readTools: readonly string[]
}

/* ---------------- 意图 / 计划 ---------------- */

export type OperatorIntent =
  | { kind: 'set-stage-model'; stageId: string; choice: OperatorModelChoice | null }
  | { kind: 'update-prompt'; id: string; text: string }
  | { kind: 'reset-prompt'; id: string }
  | { kind: 'update-schema'; name: string; description: string; parameters: Record<string, unknown> }
  | { kind: 'reset-schema'; name: string }

export interface OperatorPlan {
  planId: string
  createdAt: string
  expiresAt: string
  status: 'ready' | 'noop'
  kind: OperatorIntent['kind']
  target: string
  targetLabel: string
  summary: string
  diffs: StateDiffEntry[]
  warnings: string[]
  baseHash: string
  requiresConfirmation: true
  confirmationToken: string
  intent: OperatorIntent
  rollbackOf?: string
}

export interface OperatorApplyResult {
  ok: true
  version: OperatorVersion
  audit: OperatorAuditEntry
}

/* ---------------- Host 端口 ---------------- */

export interface OperatorHost {
  readProviders(): Promise<OperatorProviderRecord[]>
  readSelection(): Promise<OperatorSelection | null>
  readRouting(): Promise<OperatorRouting>

  readPromptCatalog(): Promise<OperatorPromptCatalogItem[]>
  readPromptOverrides(): Promise<Record<string, OperatorPromptOverride>>
  readSchemaCatalog(): Promise<OperatorSchemaCatalogItem[]>
  readSchemaOverrides(): Promise<Record<string, OperatorSchemaOverride>>
  readTrace(limit: number): Promise<OperatorTraceSummary[]>

  writeRouting(routing: OperatorRouting): Promise<void>
  /** text=null 表示删除覆盖、恢复默认。 */
  writePrompt(id: string, text: string | null): Promise<void>
  /** description=null 表示删除覆盖、恢复默认。 */
  writeSchema(name: string, description: string | null, parameters?: Record<string, unknown>): Promise<void>

  readVersions(): Promise<OperatorVersion[]>
  appendVersion(version: OperatorVersion): Promise<void>
  readAudit(): Promise<OperatorAuditEntry[]>
  appendAudit(entry: OperatorAuditEntry): Promise<void>
}

export interface OperatorAgentOptions {
  now?: () => Date
  planTtlMs?: number
  idFactory?: (prefix: string) => string
  maxTrace?: number
  maxPlans?: number
}

/* ---------------- 工具白名单 ---------------- */

export const OPERATOR_READ_TOOL_NAMES = [
  'readProviders',
  'readModels',
  'readPrompts',
  'readSchemas',
  'readTrace',
] as const

export const OPERATOR_WRITE_TOOL_NAMES = [
  'planStageModel',
  'planPromptUpdate',
  'planPromptReset',
  'planSchemaUpdate',
  'planSchemaReset',
  'applyPlan',
  'rollbackVersion',
] as const

export const OPERATOR_TOOL_NAMES = [...OPERATOR_READ_TOOL_NAMES, ...OPERATOR_WRITE_TOOL_NAMES] as const

export interface OperatorToolDescriptor {
  name: (typeof OPERATOR_TOOL_NAMES)[number]
  kind: 'read' | 'plan' | 'write'
  description: string
}

export const OPERATOR_TOOL_DESCRIPTORS: OperatorToolDescriptor[] = [
  { name: 'readProviders', kind: 'read', description: '读取提供商元数据(Key 只返回是否配置)' },
  { name: 'readModels', kind: 'read', description: '读取模型目录与当前选择' },
  { name: 'readPrompts', kind: 'read', description: '读取提示词目录/覆盖版本/文本' },
  { name: 'readSchemas', kind: 'read', description: '读取工具输出 schema 目录/覆盖版本' },
  { name: 'readTrace', kind: 'read', description: '读取最近调用摘要(不含请求体)' },
  { name: 'planStageModel', kind: 'plan', description: '预览阶段模型变更(不写入)' },
  { name: 'planPromptUpdate', kind: 'plan', description: '预览提示词覆盖变更(不写入)' },
  { name: 'planPromptReset', kind: 'plan', description: '预览提示词恢复默认(不写入)' },
  { name: 'planSchemaUpdate', kind: 'plan', description: '预览 schema 覆盖变更(不写入)' },
  { name: 'planSchemaReset', kind: 'plan', description: '预览 schema 恢复默认(不写入)' },
  { name: 'applyPlan', kind: 'write', description: '确认并应用一份 dry-run 计划' },
  { name: 'rollbackVersion', kind: 'write', description: '预览回滚指定版本(仍需确认)' },
]

/* ---------------- 错误 ---------------- */

export class OperatorAgentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OperatorAgentError'
  }
}

export class OperatorSecurityError extends OperatorAgentError {
  constructor(message: string) {
    super(message)
    this.name = 'OperatorSecurityError'
  }
}

/* ---------------- 纯函数工具 ---------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** 稳定序列化(键排序),用于 diff 判定与计划基线哈希。 */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined'
  if (Array.isArray(value)) return '[' + value.map((v) => stableStringify(v)).join(',') + ']'
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + stableStringify(record[key])).join(',') + '}'
}

/** FNV-1a 32 位哈希;计划基线/测试可复现。 */
export function operatorHash(value: unknown): string {
  const text = stableStringify(value)
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function deepEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b)
}

/** URL 脱敏:账号密码 + key/token/secret 查询参数。 */
export function redactOperatorUrl(raw: string): string {
  const value = String(raw ?? '').trim()
  if (!value) return ''
  try {
    const url = new URL(value)
    url.username = ''
    url.password = ''
    for (const key of Array.from(url.searchParams.keys())) {
      if (/key|token|secret|auth|password/i.test(key)) url.searchParams.set(key, '[redacted]')
    }
    return url.toString()
  } catch {
    return value
      .replace(/([?&](?:api[_-]?key|key|token|secret|auth|password)=)[^&]*/gi, '$1[redacted]')
      .replace(/\/\/[^/@\s]+@/g, '//[redacted]@')
  }
}

function cloneModelChoice(value: unknown): OperatorModelChoice | null {
  if (!isRecord(value)) return null
  const profileId = asString(value.profileId).trim()
  const model = asString(value.model).trim()
  if (!profileId || !model) return null
  return { profileId, model }
}

function normalizeRouting(raw: OperatorRouting | null | undefined): OperatorRouting {
  const routing: OperatorRouting = { roles: {}, stages: {}, params: {} }
  if (!raw) return routing
  for (const [role, choice] of Object.entries(raw.roles ?? {})) {
    const normalized = cloneModelChoice(choice)
    if (normalized) routing.roles[role] = normalized
  }
  for (const [stage, choice] of Object.entries(raw.stages ?? {})) {
    const normalized = cloneModelChoice(choice)
    if (normalized) routing.stages[stage] = normalized
  }
  for (const [stage, params] of Object.entries(raw.params ?? {})) {
    if (!isRecord(params)) continue
    const next: OperatorStageParams = {}
    if (typeof params.temperature === 'number' && Number.isFinite(params.temperature)) next.temperature = params.temperature
    if (typeof params.maxTokens === 'number' && Number.isFinite(params.maxTokens)) next.maxTokens = params.maxTokens
    routing.params[stage] = next
  }
  return routing
}

const FORBIDDEN_ARG_KEYS = new Set(['path', 'file', 'filepath', 'filename', 'env', 'envfile', 'key', 'apikey', 'api_key', 'secret', 'token'])

/**
 * 工具参数安全闸门:
 * - 工具名必须来自白名单;
 * - 不允许 path/file/env/key 等字段(Agent 永远没有文件系统访问);
 * - 非文本字段出现 .env 直接拒绝;
 * - 提示词/schema 正文允许提到 ".env" 字样(它们是内容,不是路径)。
 */
function assertSafeInvocation(tool: string, args: Record<string, unknown>): void {
  if (!(OPERATOR_TOOL_NAMES as readonly string[]).includes(tool)) {
    throw new OperatorSecurityError('工具「' + tool + '」不在受控白名单内;禁止读取 .env / API Key / 文件系统')
  }
  for (const [key, value] of Object.entries(args)) {
    if (FORBIDDEN_ARG_KEYS.has(key.toLowerCase())) {
      throw new OperatorSecurityError('禁止传入文件/密钥参数：' + key)
    }
    if (typeof value !== 'string') continue
    const isContent = key === 'text' || key === 'description' || key === 'summary'
    if (!isContent && /(^|[\s\\/])\.env(?:[\s./\\]|$)/i.test(value)) {
      throw new OperatorSecurityError('禁止读取 .env')
    }
  }
}

/** 去除审计/版本记录里可能混入的 Key 字段。 */
export function assertOperatorJournalSafe(value: unknown): void {
  const text = stableStringify(value)
  if (/"(?:apiKey|api_key|authorization|password|secretKey|privateKey)"\s*:/i.test(text) || /sk-[a-z0-9_-]{8,}/i.test(text)) {
    throw new OperatorSecurityError('审计/版本记录包含疑似密钥字段,已拒绝写入')
  }
}

/* ---------------- 记录归一化(服务端/浏览器共用) ---------------- */

export function normalizeOperatorVersion(raw: unknown): OperatorVersion | null {
  if (!isRecord(raw)) return null
  const id = asString(raw.id).trim()
  const ts = asString(raw.ts).trim()
  const kind = asString(raw.kind)
  const target = asString(raw.target).trim()
  const label = asString(raw.label).trim()
  const planId = asString(raw.planId).trim()
  const auditId = asString(raw.auditId).trim()
  if (!id || !ts || !target || !planId || !auditId) return null
  if (kind !== 'stage-model' && kind !== 'prompt' && kind !== 'schema') return null
  const rollbackOf = asString(raw.rollbackOf).trim()
  return {
    id,
    ts,
    kind,
    target,
    label,
    before: raw.before ?? null,
    after: raw.after ?? null,
    planId,
    auditId,
    ...(rollbackOf ? { rollbackOf } : {}),
  }
}

const AUDIT_ACTIONS: OperatorAuditAction[] = ['read', 'plan', 'apply', 'rollback-plan', 'rollback', 'error']

export function normalizeOperatorAuditEntry(raw: unknown): OperatorAuditEntry | null {
  if (!isRecord(raw)) return null
  const id = asString(raw.id).trim()
  const ts = asString(raw.ts).trim()
  const action = asString(raw.action)
  const tool = asString(raw.tool).trim()
  const target = asString(raw.target).trim()
  const summary = asString(raw.summary).trim()
  if (!id || !ts || !tool || !AUDIT_ACTIONS.includes(action as OperatorAuditAction)) return null
  const planId = asString(raw.planId).trim()
  const versionId = asString(raw.versionId).trim()
  return {
    id,
    ts,
    action: action as OperatorAuditAction,
    tool,
    target,
    summary,
    ok: raw.ok !== false,
    ...(planId ? { planId } : {}),
    ...(versionId ? { versionId } : {}),
  }
}

/* ---------------- Agent ---------------- */

export class OperatorAgent {
  private readonly host: OperatorHost
  private readonly now: () => Date
  private readonly planTtlMs: number
  private readonly idFactory: (prefix: string) => string
  private readonly maxTrace: number
  private readonly maxPlans: number
  private readonly plans = new Map<string, OperatorPlan>()

  constructor(host: OperatorHost, options: OperatorAgentOptions = {}) {
    this.host = host
    this.now = options.now ?? (() => new Date())
    this.planTtlMs = options.planTtlMs ?? 10 * 60 * 1000
    let seq = 0
    this.idFactory =
      options.idFactory ??
      ((prefix) => prefix + '-' + Date.now().toString(36) + '-' + (seq++).toString(36) + Math.random().toString(36).slice(2, 6))
    this.maxTrace = options.maxTrace ?? 50
    this.maxPlans = options.maxPlans ?? 100
  }

  /* -------- 只读工具 -------- */

  async invoke(tool: string, args: Record<string, unknown> = {}): Promise<unknown> {
    assertSafeInvocation(tool, args)
    switch (tool) {
      case 'readProviders':
        return this.readProviders()
      case 'readModels':
        return this.readModels()
      case 'readPrompts':
        return this.readPrompts()
      case 'readSchemas':
        return this.readSchemas()
      case 'readTrace': {
        const limit = Math.max(1, Math.min(this.maxTrace, Number(args.limit ?? 20) || 20))
        return this.readTrace(limit)
      }
      case 'planStageModel': {
        const stageId = asString(args.stageId).trim()
        const profileId = asString(args.profileId).trim()
        const model = asString(args.model).trim()
        const choice = profileId && model ? { profileId, model } : null
        return this.plan({ kind: 'set-stage-model', stageId, choice })
      }
      case 'planPromptUpdate':
        return this.plan({ kind: 'update-prompt', id: asString(args.id).trim(), text: asString(args.text) })
      case 'planPromptReset':
        return this.plan({ kind: 'reset-prompt', id: asString(args.id).trim() })
      case 'planSchemaUpdate': {
        const parameters = isRecord(args.parameters) ? args.parameters : {}
        return this.plan({ kind: 'update-schema', name: asString(args.name).trim(), description: asString(args.description), parameters })
      }
      case 'planSchemaReset':
        return this.plan({ kind: 'reset-schema', name: asString(args.name).trim() })
      case 'applyPlan':
        return this.apply(asString(args.planId).trim(), args.confirm === true)
      case 'rollbackVersion':
        return this.planRollback(asString(args.versionId).trim())
      default:
        throw new OperatorSecurityError('工具「' + tool + '」不在受控白名单内')
    }
  }

  async readProviders(): Promise<OperatorProviderView[]> {
    const providers = await this.host.readProviders()
    const views = providers.map((p) => ({
      id: p.id,
      name: p.name,
      baseUrl: redactOperatorUrl(p.baseUrl),
      protocol: p.protocol,
      keyConfigured: Boolean(p.apiKey && p.apiKey.trim()),
      modelCount: Array.isArray(p.models) ? p.models.length : 0,
    }))
    await this.recordRead('readProviders', 'providers', '读取 ' + views.length + ' 个提供商(Key 仅返回是否配置)')
    return views
  }

  async readModels(): Promise<OperatorModelView[]> {
    const [providers, selection] = await Promise.all([this.host.readProviders(), this.host.readSelection()])
    const models: OperatorModelView[] = []
    for (const provider of providers) {
      for (const model of provider.models ?? []) {
        models.push({
          profileId: provider.id,
          profileName: provider.name,
          modelId: model.id,
          label: model.label || model.id,
          selected: Boolean(selection && selection.profileId === provider.id && selection.model === model.id),
        })
      }
    }
    await this.recordRead('readModels', 'models', '读取 ' + models.length + ' 个模型')
    return models
  }

  async readPrompts(): Promise<OperatorPromptView[]> {
    const [catalog, overrides] = await Promise.all([this.host.readPromptCatalog(), this.host.readPromptOverrides()])
    const views = catalog.map((item) => {
      const override = overrides[item.id]
      return {
        ...item,
        overridden: Boolean(override),
        version: override?.version ?? null,
        text: override?.text ?? item.defaultText ?? '',
      }
    })
    await this.recordRead('readPrompts', 'prompts', '读取 ' + views.length + ' 份提示词')
    return views
  }

  async readSchemas(): Promise<OperatorSchemaView[]> {
    const [catalog, overrides] = await Promise.all([this.host.readSchemaCatalog(), this.host.readSchemaOverrides()])
    const views = catalog.map((item) => {
      const override = overrides[item.name]
      return {
        name: item.name,
        description: override?.description ?? item.description,
        parameters: override?.parameters ?? item.parameters,
        overridden: Boolean(override),
        version: override?.version ?? null,
      }
    })
    await this.recordRead('readSchemas', 'schemas', '读取 ' + views.length + ' 个工具 schema')
    return views
  }

  async readTrace(limit = 20): Promise<OperatorTraceSummary[]> {
    const safeLimit = Math.max(1, Math.min(this.maxTrace, Math.trunc(limit) || 20))
    const rows = await this.host.readTrace(safeLimit)
    const views = rows.slice(-safeLimit).map((row) => ({
      ...(row.ts ? { ts: row.ts } : {}),
      ...(row.runId ? { runId: row.runId } : {}),
      ...(row.stage ? { stage: row.stage } : {}),
      ...(row.promptId ? { promptId: row.promptId } : {}),
      ...(row.model ? { model: row.model } : {}),
      ...(typeof row.durationMs === 'number' ? { durationMs: row.durationMs } : {}),
      ...(typeof row.ok === 'boolean' ? { ok: row.ok } : {}),
    }))
    await this.recordRead('readTrace', 'trace', '读取最近 ' + views.length + ' 条调用摘要')
    return views
  }

  /* -------- 快照(给设置面板;不写审计,避免每次打开都污染) -------- */

  async snapshot(): Promise<OperatorSnapshot> {
    const [providers, models, prompts, schemas, trace, routing, versions, audit] = await Promise.all([
      this.readProvidersForView(),
      this.readModelsForView(),
      this.readPromptsForView(),
      this.readSchemasForView(),
      this.host.readTrace(10),
      this.host.readRouting(),
      this.host.readVersions(),
      this.host.readAudit(),
    ])
    return {
      providers,
      models,
      prompts,
      schemas,
      trace: trace.slice(-10),
      routing: normalizeRouting(routing),
      versions: sortNewestFirst(versions),
      audit: sortNewestFirst(audit),
      readTools: OPERATOR_READ_TOOL_NAMES,
    }
  }

  private async readProvidersForView(): Promise<OperatorProviderView[]> {
    const providers = await this.host.readProviders()
    return providers.map((p) => ({
      id: p.id,
      name: p.name,
      baseUrl: redactOperatorUrl(p.baseUrl),
      protocol: p.protocol,
      keyConfigured: Boolean(p.apiKey && p.apiKey.trim()),
      modelCount: Array.isArray(p.models) ? p.models.length : 0,
    }))
  }

  private async readModelsForView(): Promise<OperatorModelView[]> {
    const [providers, selection] = await Promise.all([this.host.readProviders(), this.host.readSelection()])
    const models: OperatorModelView[] = []
    for (const provider of providers) {
      for (const model of provider.models ?? []) {
        models.push({
          profileId: provider.id,
          profileName: provider.name,
          modelId: model.id,
          label: model.label || model.id,
          selected: Boolean(selection && selection.profileId === provider.id && selection.model === model.id),
        })
      }
    }
    return models
  }

  private async readPromptsForView(): Promise<OperatorPromptSummary[]> {
    const [catalog, overrides] = await Promise.all([this.host.readPromptCatalog(), this.host.readPromptOverrides()])
    return catalog.map((item) => ({
      id: item.id,
      name: item.name,
      stage: item.stage,
      role: item.role,
      overridden: Boolean(overrides[item.id]),
      version: overrides[item.id]?.version ?? null,
    }))
  }

  private async readSchemasForView(): Promise<OperatorSchemaView[]> {
    const [catalog, overrides] = await Promise.all([this.host.readSchemaCatalog(), this.host.readSchemaOverrides()])
    return catalog.map((item) => {
      const override = overrides[item.name]
      return {
        name: item.name,
        description: override?.description ?? item.description,
        parameters: override?.parameters ?? item.parameters,
        overridden: Boolean(override),
        version: override?.version ?? null,
      }
    })
  }

  /* -------- 计划(dry-run) -------- */

  async plan(intent: OperatorIntent): Promise<OperatorPlan> {
    switch (intent.kind) {
      case 'set-stage-model':
        return this.planStageModel(intent.stageId, intent.choice)
      case 'update-prompt':
        return this.planPromptUpdate(intent.id, intent.text)
      case 'reset-prompt':
        return this.planPromptReset(intent.id)
      case 'update-schema':
        return this.planSchemaUpdate(intent.name, intent.description, intent.parameters)
      case 'reset-schema':
        return this.planSchemaReset(intent.name)
    }
  }

  private async planStageModel(
    stageId: string,
    choice: OperatorModelChoice | null,
    rollbackOf?: string,
  ): Promise<OperatorPlan> {
    const stage = getStageDef(stageId)
    if (!stage || !stage.promptId) throw new OperatorAgentError('阶段「' + stageId + '」不调用模型，不能设置阶段模型')
    const [providers, routing] = await Promise.all([this.host.readProviders(), this.host.readRouting()])
    if (choice) {
      const provider = providers.find((p) => p.id === choice.profileId)
      if (!provider) throw new OperatorAgentError('模型档案不存在：' + choice.profileId)
      if (!provider.models.some((m) => m.id === choice.model)) throw new OperatorAgentError('模型不在该档案的模型目录中：' + choice.model)
    }
    const before = normalizeRouting(routing).stages[stageId] ?? null
    const after = choice ? { profileId: choice.profileId, model: choice.model } : null
    const diffs: StateDiffEntry[] = deepEqual(before, after)
      ? []
      : [{
          path: 'routing.stages.' + stageId,
          kind: before === null ? 'added' : after === null ? 'removed' : 'changed',
          ...(before === null ? {} : { before }),
          ...(after === null ? {} : { after }),
        }]
    const summary = before === null && after === null
      ? '阶段「' + stage.name + '」保持继承,没有变化'
      : after === null
        ? '清除阶段「' + stage.name + '」的模型覆盖,恢复继承角色/全局'
        : '把阶段「' + stage.name + '」的模型设为 ' + after.profileId + '/' + after.model
    return this.createPlan(
      { kind: 'set-stage-model', stageId, choice: after },
      'stage:' + stageId,
      '阶段模型：' + stage.name,
      summary,
      diffs,
      before,
      [],
      rollbackOf,
    )
  }

  private async planPromptUpdate(id: string, text: string, rollbackOf?: string): Promise<OperatorPlan> {
    const [catalog, overrides] = await Promise.all([this.host.readPromptCatalog(), this.host.readPromptOverrides()])
    const def = catalog.find((item) => item.id === id)
    if (!def) throw new OperatorAgentError('提示词不存在：' + id)
    if (!text.trim()) throw new OperatorAgentError('提示词不能为空')
    if (text.length > 200_000) throw new OperatorAgentError('提示词过长（上限 200000 字符）')
    const before = overrides[id] ?? null
    const diffs: StateDiffEntry[] = !before || before.text !== text
      ? [{ path: 'prompts.' + id + '.text', kind: before ? 'changed' : 'added', ...(before ? { before: before.text } : {}), after: text }]
      : []
    const summary = before ? '更新提示词「' + def.name + '」' : '新增提示词「' + def.name + '」覆盖'
    return this.createPlan(
      { kind: 'update-prompt', id, text },
      'prompt:' + id,
      '提示词：' + def.name,
      summary,
      diffs,
      before,
      [],
      rollbackOf,
    )
  }

  private async planPromptReset(id: string, rollbackOf?: string): Promise<OperatorPlan> {
    const [catalog, overrides] = await Promise.all([this.host.readPromptCatalog(), this.host.readPromptOverrides()])
    const def = catalog.find((item) => item.id === id)
    if (!def) throw new OperatorAgentError('提示词不存在：' + id)
    const before = overrides[id] ?? null
    const diffs: StateDiffEntry[] = before
      ? [{ path: 'prompts.' + id, kind: 'removed', before }]
      : []
    const summary = before ? '删除提示词「' + def.name + '」覆盖,恢复代码默认值' : '提示词「' + def.name + '」当前已是默认值,没有变化'
    return this.createPlan(
      { kind: 'reset-prompt', id },
      'prompt:' + id,
      '提示词：' + def.name,
      summary,
      diffs,
      before,
      [],
      rollbackOf,
    )
  }

  private async planSchemaUpdate(name: string, description: string, parameters: Record<string, unknown>, rollbackOf?: string): Promise<OperatorPlan> {
    const [catalog, overrides] = await Promise.all([this.host.readSchemaCatalog(), this.host.readSchemaOverrides()])
    const base = catalog.find((item) => item.name === name)
    if (!base) throw new OperatorAgentError('工具 schema 不存在：' + name)
    const checked = validateToolSchemaInput(base, { description, parameters })
    if (!checked.ok || !checked.value) throw new OperatorAgentError('schema 校验失败：' + checked.errors.join('; '))
    const before = overrides[name] ?? null
    const effectiveDescription = before?.description ?? base.description
    const effectiveParameters = before?.parameters ?? base.parameters
    const diffs: StateDiffEntry[] = []
    if (effectiveDescription !== checked.value.description) {
      diffs.push({ path: 'schemas.' + name + '.description', kind: 'changed', before: effectiveDescription, after: checked.value.description })
    }
    if (!deepEqual(effectiveParameters, checked.value.parameters)) {
      diffs.push({ path: 'schemas.' + name + '.parameters', kind: 'changed', before: effectiveParameters, after: checked.value.parameters })
    }
    const summary = before ? '更新工具「' + name + '」schema 覆盖' : '新增工具「' + name + '」schema 覆盖'
    return this.createPlan(
      { kind: 'update-schema', name, description: checked.value.description, parameters: checked.value.parameters },
      'schema:' + name,
      '输出 Schema：' + name,
      summary,
      diffs,
      before,
      [],
      rollbackOf,
    )
  }

  private async planSchemaReset(name: string, rollbackOf?: string): Promise<OperatorPlan> {
    const [catalog, overrides] = await Promise.all([this.host.readSchemaCatalog(), this.host.readSchemaOverrides()])
    const base = catalog.find((item) => item.name === name)
    if (!base) throw new OperatorAgentError('工具 schema 不存在：' + name)
    const before = overrides[name] ?? null
    const diffs: StateDiffEntry[] = before ? [{ path: 'schemas.' + name, kind: 'removed', before }] : []
    const summary = before ? '删除工具「' + name + '」schema 覆盖,恢复代码默认值' : '工具「' + name + '」当前已是默认 schema,没有变化'
    return this.createPlan(
      { kind: 'reset-schema', name },
      'schema:' + name,
      '输出 Schema：' + name,
      summary,
      diffs,
      before,
      [],
      rollbackOf,
    )
  }

  private async createPlan(
    intent: OperatorIntent,
    target: string,
    targetLabel: string,
    summary: string,
    diffs: StateDiffEntry[],
    before: unknown,
    warnings: string[],
    rollbackOf?: string,
  ): Promise<OperatorPlan> {
    const now = this.now()
    const planId = this.idFactory('plan')
    const plan: OperatorPlan = {
      planId,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + this.planTtlMs).toISOString(),
      status: diffs.length === 0 ? 'noop' : 'ready',
      kind: intent.kind,
      target,
      targetLabel,
      summary,
      diffs,
      warnings,
      baseHash: operatorHash({ kind: intent.kind, target, before }),
      requiresConfirmation: true,
      confirmationToken: planId,
      intent,
      ...(rollbackOf ? { rollbackOf } : {}),
    }
    this.plans.set(planId, plan)
    while (this.plans.size > this.maxPlans) {
      const oldest = this.plans.keys().next().value
      if (oldest === undefined) break
      this.plans.delete(oldest)
    }
    await this.recordAudit({
      action: rollbackOf ? 'rollback-plan' : 'plan',
      tool: 'plan:' + intent.kind,
      target,
      summary,
      ok: true,
      planId,
    })
    return plan
  }

  /* -------- 写入(确认 + 版本) -------- */

  async apply(planId: string, confirmed: boolean): Promise<OperatorApplyResult> {
    const plan = this.plans.get(planId)
    if (!plan) throw new OperatorAgentError('计划不存在或已过期,请重新预览')
    if (!confirmed) throw new OperatorAgentError('写入需要用户确认(dry-run 预览后点击确认)')
    if (Date.parse(plan.expiresAt) < this.now().getTime()) {
      this.plans.delete(planId)
      throw new OperatorAgentError('计划已过期,请重新预览')
    }
    if (plan.status === 'noop') throw new OperatorAgentError('没有可写入的变化')
    const current = await this.currentTarget(plan.intent)
    const currentHash = operatorHash({ kind: plan.intent.kind, target: plan.target, before: current })
    if (currentHash !== plan.baseHash) {
      throw new OperatorAgentError('计划已过期:目标已被修改,请重新预览')
    }
    try {
      await this.performWrite(plan.intent)
      const after = await this.currentTarget(plan.intent)
      const version: OperatorVersion = {
        id: this.idFactory('ver'),
        ts: this.now().toISOString(),
        kind: versionKindOf(plan.intent),
        target: plan.target,
        label: plan.targetLabel,
        before: current,
        after,
        planId,
        auditId: this.idFactory('audit'),
        ...(plan.rollbackOf ? { rollbackOf: plan.rollbackOf } : {}),
      }
      assertOperatorJournalSafe(version)
      await this.host.appendVersion(version)
      const audit = await this.recordAudit({
        id: version.auditId,
        action: plan.rollbackOf ? 'rollback' : 'apply',
        tool: 'applyPlan',
        target: plan.target,
        summary: plan.summary,
        ok: true,
        planId,
        versionId: version.id,
      })
      this.plans.delete(planId)
      return { ok: true, version, audit }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      await this.recordAudit({
        action: 'error',
        tool: 'applyPlan',
        target: plan.target,
        summary: '写入失败:' + message,
        ok: false,
        planId,
      })
      throw e
    }
  }

  async planRollback(versionId: string): Promise<OperatorPlan> {
    const versions = await this.host.readVersions()
    const version = versions.find((item) => item.id === versionId)
    if (!version) throw new OperatorAgentError('版本不存在：' + versionId)
    const current = await this.currentTargetFromVersion(version)
    if (!deepEqual(current, version.after)) {
      throw new OperatorAgentError('当前值与版本写入后的值不一致,说明目标又被修改过;请先回滚更近的版本')
    }
    const targetId = targetIdOf(version.target)
    switch (version.kind) {
      case 'stage-model':
        return this.planStageModel(targetId, cloneModelChoice(version.before), version.id)
      case 'prompt': {
        const before = version.before as OperatorPromptOverride | null
        if (before === null) return this.planPromptReset(targetId, version.id)
        return this.planPromptUpdate(targetId, before.text, version.id)
      }
      case 'schema': {
        const before = version.before as OperatorSchemaOverride | null
        if (before === null) return this.planSchemaReset(targetId, version.id)
        return this.planSchemaUpdate(targetId, before.description, before.parameters, version.id)
      }
    }
  }

  private async currentTarget(intent: OperatorIntent): Promise<unknown> {
    switch (intent.kind) {
      case 'set-stage-model': {
        const routing = normalizeRouting(await this.host.readRouting())
        return routing.stages[intent.stageId] ?? null
      }
      case 'update-prompt':
      case 'reset-prompt': {
        const overrides = await this.host.readPromptOverrides()
        return overrides[intent.id] ?? null
      }
      case 'update-schema':
      case 'reset-schema': {
        const overrides = await this.host.readSchemaOverrides()
        return overrides[intent.name] ?? null
      }
    }
  }

  private async currentTargetFromVersion(version: OperatorVersion): Promise<unknown> {
    const targetId = targetIdOf(version.target)
    if (version.kind === 'stage-model') {
      const routing = normalizeRouting(await this.host.readRouting())
      return routing.stages[targetId] ?? null
    }
    if (version.kind === 'prompt') {
      const overrides = await this.host.readPromptOverrides()
      return overrides[targetId] ?? null
    }
    const overrides = await this.host.readSchemaOverrides()
    return overrides[targetId] ?? null
  }

  private async performWrite(intent: OperatorIntent): Promise<void> {
    switch (intent.kind) {
      case 'set-stage-model': {
        const routing = normalizeRouting(await this.host.readRouting())
        if (intent.choice) routing.stages[intent.stageId] = { ...intent.choice }
        else delete routing.stages[intent.stageId]
        await this.host.writeRouting(routing)
        return
      }
      case 'update-prompt':
        await this.host.writePrompt(intent.id, intent.text)
        return
      case 'reset-prompt':
        await this.host.writePrompt(intent.id, null)
        return
      case 'update-schema':
        await this.host.writeSchema(intent.name, intent.description, intent.parameters)
        return
      case 'reset-schema':
        await this.host.writeSchema(intent.name, null)
        return
    }
  }

  /* -------- 版本/审计读取 -------- */

  async versions(limit = 50): Promise<OperatorVersion[]> {
    const rows = sortNewestFirst(await this.host.readVersions())
    return rows.slice(0, Math.max(1, limit))
  }

  async audit(limit = 100): Promise<OperatorAuditEntry[]> {
    const rows = sortNewestFirst(await this.host.readAudit())
    return rows.slice(0, Math.max(1, limit))
  }

  /* -------- 审计写入 -------- */

  private async recordRead(tool: string, target: string, summary: string): Promise<void> {
    await this.recordAudit({ action: 'read', tool, target, summary, ok: true })
  }

  private async recordAudit(entry: Omit<OperatorAuditEntry, 'id' | 'ts'> & { id?: string }): Promise<OperatorAuditEntry> {
    const audit: OperatorAuditEntry = {
      id: entry.id ?? this.idFactory('audit'),
      ts: this.now().toISOString(),
      action: entry.action,
      tool: entry.tool,
      target: entry.target,
      summary: entry.summary,
      ok: entry.ok,
      ...(entry.planId ? { planId: entry.planId } : {}),
      ...(entry.versionId ? { versionId: entry.versionId } : {}),
    }
    assertOperatorJournalSafe(audit)
    await this.host.appendAudit(audit)
    return audit
  }
}

function versionKindOf(intent: OperatorIntent): OperatorVersion['kind'] {
  return intent.kind === 'set-stage-model' ? 'stage-model' : intent.kind === 'update-prompt' || intent.kind === 'reset-prompt' ? 'prompt' : 'schema'
}

function targetIdOf(target: string): string {
  const index = target.indexOf(':')
  return index >= 0 ? target.slice(index + 1) : target
}

function sortNewestFirst<T extends { ts?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => String(b.ts ?? '').localeCompare(String(a.ts ?? '')))
}
