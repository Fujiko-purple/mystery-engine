/**
 * 受控治理 Agent 测试(Phase 5):只读工具、防 Key/.env 读取、dry-run、确认写入、
 * 版本回滚、审计与 schema 校验。纯内存 Host,不依赖浏览器/网络/真实模型。
 * 运行:npx tsx scripts/operator-test.ts
 */

import {
  OperatorAgent,
  OperatorAgentError,
  OperatorSecurityError,
  assertOperatorJournalSafe,
  normalizeOperatorAuditEntry,
  normalizeOperatorVersion,
  redactOperatorUrl,
  type OperatorAuditEntry,
  type OperatorHost,
  type OperatorPromptOverride,
  type OperatorRouting,
  type OperatorSchemaOverride,
  type OperatorVersion,
} from '../src/governance/operator-agent'

let pass = 0
let fail = 0
function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    pass++
    console.log('  ✅ ' + label)
  } else {
    fail++
    console.log('  ❌ ' + label + (detail ? ' ' + detail : ''))
  }
}

async function rejects(fn: () => Promise<unknown>, pattern: RegExp): Promise<boolean> {
  try {
    await fn()
    return false
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return pattern.test(message)
  }
}

interface WorldState {
  providers: Array<{
    id: string
    name: string
    baseUrl: string
    protocol: string
    apiKey?: string
    models: Array<{ id: string; label?: string }>
  }>
  selection: { profileId: string; model: string } | null
  routing: OperatorRouting
  prompts: Array<{ id: string; name: string; stage: string; role: string; defaultText: string }>
  promptOverrides: Record<string, OperatorPromptOverride>
  schemas: Array<{ name: string; description: string; parameters: Record<string, unknown> }>
  schemaOverrides: Record<string, OperatorSchemaOverride>
  trace: Array<{ ts: string; runId: string; stage: string; promptId: string; model: string; durationMs: number; ok: boolean }>
  versions: OperatorVersion[]
  audit: OperatorAuditEntry[]
  writes: string[]
}

function makeWorld() {
  const state: WorldState = {
    providers: [
      {
        id: 'p1',
        name: '主提供商',
        baseUrl: 'https://user:pass@api.example.com/v1?api_key=sk-live-secret',
        protocol: 'openai',
        apiKey: 'sk-live-secret',
        models: [
          { id: 'm1', label: '模型一' },
          { id: 'm2', label: '模型二' },
        ],
      },
      { id: 'p2', name: '备用提供商', baseUrl: 'https://backup.example.com/v1', protocol: 'anthropic', apiKey: '', models: [{ id: 'x1' }] },
    ],
    selection: { profileId: 'p1', model: 'm1' },
    routing: { roles: {}, stages: {}, params: {} },
    prompts: [
      { id: 'action-protocol', name: '行动回合协议', stage: 'turn', role: 'narrator', defaultText: '默认行动提示词' },
      { id: 'truth-review', name: '真相审查官', stage: 'truth_review', role: 'reviewer', defaultText: '默认审查提示词' },
    ],
    promptOverrides: { 'action-protocol': { text: '旧提示词', version: 2, updatedAt: '2026-11-14T00:00:00.000Z' } },
    schemas: [
      {
        name: 'add_clue',
        description: '登记线索',
        parameters: { type: 'object', properties: { text: { type: 'string' }, isKey: { type: 'boolean' } }, required: ['text'] },
      },
    ],
    schemaOverrides: {},
    trace: Array.from({ length: 5 }, (_, i) => ({
      ts: '2026-11-15T00:00:0' + i + '.000Z',
      runId: 'r1',
      stage: i === 4 ? 'truth_review' : 'turn',
      promptId: 'p' + i,
      model: 'm' + i,
      durationMs: i * 10,
      ok: true,
    })),
    versions: [],
    audit: [],
    writes: [],
  }

  let versionSeq = 0
  const host: OperatorHost = {
    async readProviders() {
      return state.providers.map((p) => ({ ...p, models: p.models.map((m) => ({ ...m })) }))
    },
    async readSelection() {
      return state.selection
    },
    async readRouting() {
      return JSON.parse(JSON.stringify(state.routing)) as OperatorRouting
    },
    async readPromptCatalog() {
      return state.prompts.map((p) => ({ ...p }))
    },
    async readPromptOverrides() {
      return JSON.parse(JSON.stringify(state.promptOverrides)) as Record<string, OperatorPromptOverride>
    },
    async readSchemaCatalog() {
      return state.schemas.map((s) => ({ ...s, parameters: JSON.parse(JSON.stringify(s.parameters)) }))
    },
    async readSchemaOverrides() {
      return JSON.parse(JSON.stringify(state.schemaOverrides)) as Record<string, OperatorSchemaOverride>
    },
    async readTrace(limit: number) {
      return state.trace.slice(-limit).map((row) => ({ ...row }))
    },
    async writeRouting(routing) {
      state.routing = JSON.parse(JSON.stringify(routing)) as OperatorRouting
      state.writes.push('routing')
    },
    async writePrompt(id, text) {
      if (text === null) {
        delete state.promptOverrides[id]
        state.writes.push('prompt:reset:' + id)
      } else {
        const version = (state.promptOverrides[id]?.version ?? 0) + 1
        state.promptOverrides[id] = { text, version, updatedAt: '2026-11-15T00:00:00.000Z' }
        state.writes.push('prompt:update:' + id)
      }
    },
    async writeSchema(name, description, parameters) {
      if (description === null) {
        delete state.schemaOverrides[name]
        state.writes.push('schema:reset:' + name)
      } else {
        const version = (state.schemaOverrides[name]?.version ?? 0) + 1
        state.schemaOverrides[name] = { description, parameters: parameters ?? {}, version, updatedAt: '2026-11-15T00:00:00.000Z' }
        state.writes.push('schema:update:' + name)
      }
    },
    async readVersions() {
      return state.versions.map((v) => JSON.parse(JSON.stringify(v)) as OperatorVersion)
    },
    async appendVersion(version) {
      state.versions.push(JSON.parse(JSON.stringify(version)) as OperatorVersion)
      versionSeq++
    },
    async readAudit() {
      return state.audit.map((a) => ({ ...a }))
    },
    async appendAudit(entry) {
      state.audit.push({ ...entry })
    },
  }

  return { state, host, versionSeq: () => versionSeq }
}

async function main() {
  console.log('========== 受控治理 Agent 测试 ==========\n')

  let tick = 0
  let idSeq = 0
  const { state, host } = makeWorld()
  const agent = new OperatorAgent(host, {
    now: () => new Date(Date.UTC(2026, 10, 15, 0, 0, tick++)),
    idFactory: (prefix) => prefix + '-' + (++idSeq),
    planTtlMs: 10 * 60 * 1000,
  })

  console.log('── 只读工具与 Key 脱敏 ──')
  const providers = (await agent.invoke('readProviders')) as Array<Record<string, unknown>>
  const providerJson = JSON.stringify(providers)
  check('readProviders 返回 2 个提供商', providers.length === 2)
  check('提供商只返回 keyConfigured,不返回 Key', providers[0]?.keyConfigured === true && !providerJson.includes('sk-live-secret') && !providerJson.includes('"apiKey"') && !providerJson.includes('"api_key"'))
  check('baseUrl 账号密码与 key 查询参数已脱敏', /redacted/i.test(String(providers[0]?.baseUrl)) && !String(providers[0]?.baseUrl).includes('user:pass') && !String(providers[0]?.baseUrl).includes('sk-live-secret'))
  check('空 Key 的提供商 keyConfigured=false', providers[1]?.keyConfigured === false)

  const models = (await agent.invoke('readModels')) as Array<Record<string, unknown>>
  check('readModels 返回全部模型', models.length === 3, JSON.stringify(models))
  check('readModels 标出当前选择', models.find((m) => m.modelId === 'm1')?.selected === true && models.find((m) => m.modelId === 'm2')?.selected === false)

  const prompts = (await agent.invoke('readPrompts')) as Array<Record<string, unknown>>
  check('readPrompts 返回目录与覆盖版本', prompts.length === 2 && prompts[0]?.overridden === true && prompts[0]?.version === 2 && prompts[0]?.text === '旧提示词')
  check('未覆盖提示词回退默认文本', prompts[1]?.overridden === false && prompts[1]?.text === '默认审查提示词')

  const schemas = (await agent.invoke('readSchemas')) as Array<Record<string, unknown>>
  check('readSchemas 返回默认 schema', schemas.length === 1 && schemas[0]?.name === 'add_clue' && schemas[0]?.overridden === false)

  const trace = (await agent.invoke('readTrace', { limit: 2 })) as Array<Record<string, unknown>>
  check('readTrace 只返回最近 N 条摘要', trace.length === 2 && trace[0]?.promptId === 'p3' && trace[1]?.promptId === 'p4')
  check('readTrace 不包含请求/响应正文', trace.every((row) => !('request' in row) && !('response' in row)))

  console.log('\n── 禁止 .env / Key / 任意文件 ──')
  check('未授权工具名被拒绝', await rejects(() => agent.invoke('readEnv'), /不在受控白名单/))
  check('readFile 等文件工具被拒绝', await rejects(() => agent.invoke('readFile', { path: '.env' }), /不在受控白名单/))
  check('path 参数被拒绝', await rejects(() => agent.invoke('readProviders', { path: '.env' }), /禁止传入文件\/密钥参数/))
  check('file 参数出现 .env 被拒绝', await rejects(() => agent.invoke('readProviders', { file: 'C:\\\\project\\\\.env' }), /禁止传入文件\/密钥参数/))
  check('未知字符串参数出现 .env 被拒绝', await rejects(() => agent.invoke('readProviders', { note: '读取 .env 内容' }), /禁止读取 \.env/))
  check('安全异常类型可识别', await (async () => {
    try {
      await agent.invoke('readEnv')
      return false
    } catch (e) {
      return e instanceof OperatorSecurityError
    }
  })())
  check('URL 脱敏函数移除查询参数中的 key', !redactOperatorUrl('https://u:p@h.example/v1?token=abc&x=1').includes('abc'))
  check('版本记录归一化拒绝未知 kind', normalizeOperatorVersion({ id: 'v1', ts: 'x', kind: 'unknown', target: 'stage:x', label: 'x', planId: 'p', auditId: 'a' }) === null)
  check('审计记录归一化拒绝未知 action', normalizeOperatorAuditEntry({ id: 'a1', ts: 'x', action: 'hack', tool: 'x', target: 'x', summary: 'x', ok: true }) === null)
  check('审计安全闸门拒绝 Key 字段', await rejects(async () => { assertOperatorJournalSafe({ id: 'a1', apiKey: 'sk-secret' }) }, /疑似密钥/))
  check('审计安全闸门允许普通摘要', await (async () => { assertOperatorJournalSafe({ id: 'a1', summary: '修改真相审查阶段模型' }); return true })())

  console.log('\n── 阶段模型 dry-run → 确认 → 回滚 ──')
  const stagePlan = await agent.plan({ kind: 'set-stage-model', stageId: 'truth_review', choice: { profileId: 'p1', model: 'm2' } })
  check('dry-run 生成 ready 计划', stagePlan.status === 'ready' && stagePlan.diffs.length === 1, JSON.stringify(stagePlan))
  check('diff 路径/前后值正确', stagePlan.diffs[0].path === 'routing.stages.truth_review' && stagePlan.diffs[0].before === undefined && (stagePlan.diffs[0].after as { model: string }).model === 'm2')
  check('dry-run 不写 routing', state.routing.stages.truth_review === undefined && !state.writes.includes('routing'))
  check('未确认的写入被拒绝', await rejects(() => agent.apply(stagePlan.planId, false), /需要用户确认/))
  check('未知 planId 被拒绝', await rejects(() => agent.apply('plan-nope', true), /计划不存在/))
  const applied = await agent.apply(stagePlan.planId, true)
  check('确认后写入阶段模型', state.routing.stages.truth_review?.profileId === 'p1' && state.routing.stages.truth_review?.model === 'm2')
  check('写入生成版本记录', state.versions.length === 1 && applied.version.before === null && (applied.version.after as { model: string }).model === 'm2')
  check('版本记录写后读一致', applied.version.kind === 'stage-model' && applied.version.target === 'stage:truth_review' && applied.version.id === state.versions[0].id)
  check('apply 审计记录带版本号', state.audit.some((a) => a.action === 'apply' && a.versionId === applied.version.id && a.ok))

  const noopPlan = await agent.plan({ kind: 'set-stage-model', stageId: 'truth_review', choice: { profileId: 'p1', model: 'm2' } })
  check('相同值生成 noop 计划', noopPlan.status === 'noop' && noopPlan.diffs.length === 0)
  check('noop 计划不能写入', await rejects(() => agent.apply(noopPlan.planId, true), /没有可写入的变化/))

  const rollbackPlan = await agent.planRollback(applied.version.id)
  check('回滚预览显示反向 diff', rollbackPlan.status === 'ready' && rollbackPlan.rollbackOf === applied.version.id && (rollbackPlan.diffs[0].before as { model: string }).model === 'm2')
  const rolledBack = await agent.apply(rollbackPlan.planId, true)
  check('回滚后恢复原值', state.routing.stages.truth_review === undefined)
  check('回滚生成新版本且标记来源', state.versions.length === 2 && rolledBack.version.rollbackOf === applied.version.id && rolledBack.version.after === null)
  check('回滚审计 action=rollback', state.audit.some((a) => a.action === 'rollback' && a.versionId === rolledBack.version.id))
  check('重复回滚旧版本被拒绝', await rejects(() => agent.planRollback(applied.version.id), /当前值与版本写入后的值不一致/))

  console.log('\n── 计划过期/并发修改保护 ──')
  const stalePlan = await agent.plan({ kind: 'set-stage-model', stageId: 'truth_review', choice: { profileId: 'p1', model: 'm1' } })
  state.routing.stages.truth_review = { profileId: 'p2', model: 'x1' }
  check('目标被外部修改后拒绝旧计划', await rejects(() => agent.apply(stalePlan.planId, true), /计划已过期/))
  delete state.routing.stages.truth_review
  check('失败写入不产生版本', state.versions.length === 2)

  console.log('\n── 提示词写入/恢复默认 ──')
  const promptPlan = await agent.plan({ kind: 'update-prompt', id: 'action-protocol', text: '新提示词' })
  check('提示词 dry-run diff 正确', promptPlan.status === 'ready' && promptPlan.diffs[0].kind === 'changed' && promptPlan.diffs[0].before === '旧提示词')
  const promptApplied = await agent.apply(promptPlan.planId, true)
  check('提示词写入成功且版本递增', state.promptOverrides['action-protocol']?.text === '新提示词' && state.promptOverrides['action-protocol']?.version === 3)
  check('提示词版本快照记录前后版本', (promptApplied.version.before as OperatorPromptOverride).version === 2 && (promptApplied.version.after as OperatorPromptOverride).version === 3)
  const promptRollback = await agent.planRollback(promptApplied.version.id)
  await agent.apply(promptRollback.planId, true)
  check('提示词回滚恢复旧文本', state.promptOverrides['action-protocol']?.text === '旧提示词')
  const resetPlan = await agent.plan({ kind: 'reset-prompt', id: 'action-protocol' })
  check('恢复默认生成删除 diff', resetPlan.status === 'ready' && resetPlan.diffs[0].kind === 'removed')
  await agent.apply(resetPlan.planId, true)
  check('恢复默认删除覆盖文件项', state.promptOverrides['action-protocol'] === undefined)
  const noopReset = await agent.plan({ kind: 'reset-prompt', id: 'action-protocol' })
  const writesBefore = state.writes.length
  check('已默认时 reset 为 noop 且不能误删', noopReset.status === 'noop' && (await rejects(() => agent.apply(noopReset.planId, true), /没有可写入的变化/)) && state.writes.length === writesBefore)
  check('空提示词被拒绝', await rejects(() => agent.plan({ kind: 'update-prompt', id: 'action-protocol', text: '   ' }), /提示词不能为空/))
  check('未知提示词被拒绝', await rejects(() => agent.plan({ kind: 'update-prompt', id: 'nope', text: 'x' }), /提示词不存在/))

  console.log('\n── 输出 Schema 写入/校验/回滚 ──')
  const validParameters = { type: 'object', properties: { text: { type: 'string' }, isKey: { type: 'boolean' }, note: { type: 'string' } }, required: ['text'] }
  const schemaPlan = await agent.plan({ kind: 'update-schema', name: 'add_clue', description: '登记线索(新)', parameters: validParameters })
  check('schema dry-run 生成描述/参数 diff', schemaPlan.status === 'ready' && schemaPlan.diffs.some((d) => d.path === 'schemas.add_clue.description') && schemaPlan.diffs.some((d) => d.path === 'schemas.add_clue.parameters'))
  const schemaApplied = await agent.apply(schemaPlan.planId, true)
  check('schema 写入成功', state.schemaOverrides.add_clue?.description === '登记线索(新)' && state.schemaOverrides.add_clue?.version === 1)
  const invalidParameters = { type: 'object', properties: { isKey: { type: 'boolean' } }, required: [] }
  check('删除默认必填字段被拒绝', await rejects(() => agent.plan({ kind: 'update-schema', name: 'add_clue', description: 'x', parameters: invalidParameters }), /不得删除默认必填字段/))
  const schemaRollback = await agent.planRollback(schemaApplied.version.id)
  await agent.apply(schemaRollback.planId, true)
  check('schema 回滚删除覆盖', state.schemaOverrides.add_clue === undefined)
  const noopSchemaReset = await agent.plan({ kind: 'reset-schema', name: 'add_clue' })
  check('无覆盖时 schema reset 为 noop', noopSchemaReset.status === 'noop' && noopSchemaReset.diffs.length === 0)

  console.log('\n── 审计 / 快照 ──')
  const audit = await agent.audit(100)
  check('审计记录按时间倒序', audit.length > 0 && audit.every((row, i) => i === 0 || String(audit[i - 1].ts) >= String(row.ts)))
  check('审计包含 read/plan/apply/rollback', ['read', 'plan', 'apply', 'rollback'].every((action) => audit.some((row) => row.action === action)))
  check('审计不含 Key/请求体', !JSON.stringify(audit).includes('sk-live-secret'))
  const versions = await agent.versions(10)
  check('版本列表按时间倒序且可读', versions.length >= 4 && versions[0].id.startsWith('ver-'))
  const snapshot = await agent.snapshot()
  check('快照提供商已脱敏', snapshot.providers.length === 2 && !JSON.stringify(snapshot).includes('sk-live-secret'))
  check('快照包含版本/审计/只读工具', snapshot.versions.length >= 4 && snapshot.audit.length > 0 && snapshot.readTools.length === 5)
  check('快照 routing 当前为空', Object.keys(snapshot.routing.stages).length === 0)

  console.log('\n── 工具调用别名(invoke) ──')
  const toolPlan = (await agent.invoke('planStageModel', { stageId: 'truth_review', profileId: 'p1', model: 'm2' })) as { planId: string; status: string }
  check('invoke planStageModel 返回 dry-run 计划', toolPlan.status === 'ready' && toolPlan.planId.startsWith('plan-'))
  check('invoke applyPlan 未确认被拒绝', await rejects(() => agent.invoke('applyPlan', { planId: toolPlan.planId, confirm: false }), /需要用户确认/))
  const toolApplied = (await agent.invoke('applyPlan', { planId: toolPlan.planId, confirm: true })) as { version: OperatorVersion }
  check('invoke applyPlan 确认后写入', state.routing.stages.truth_review?.model === 'm2' && toolApplied.version.target === 'stage:truth_review')
  const toolRollback = (await agent.invoke('rollbackVersion', { versionId: toolApplied.version.id })) as { planId: string; rollbackOf?: string }
  check('invoke rollbackVersion 生成回滚计划', toolRollback.rollbackOf === toolApplied.version.id)
  await agent.invoke('applyPlan', { planId: toolRollback.planId, confirm: true })
  check('invoke 回滚后恢复继承', state.routing.stages.truth_review === undefined)

  const errorType = await (async () => {
    try {
      await agent.plan({ kind: 'set-stage-model', stageId: 'scene_select', choice: null })
      return false
    } catch (e) {
      return e instanceof OperatorAgentError
    }
  })()
  check('非 LLM 阶段不能设置模型', errorType)

  console.log('\n========== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ==========')
  if (fail > 0) process.exit(1)
}

main().catch((e) => {
  console.error('\n❌ 测试异常:', e?.stack ?? e)
  process.exit(1)
})
