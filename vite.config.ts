import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, readdirSync, existsSync, rmSync, statSync, renameSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { TOOL_DEFS } from './src/engine/tools'
import { validateToolSchemaInput } from './src/governance/tool-schema'
import { buildRuns, createRunExport } from './src/governance/trace'
import { assertOperatorJournalSafe, normalizeOperatorAuditEntry, normalizeOperatorVersion } from './src/governance/operator-agent'

/** 用户可编辑的游戏规则文件(前端编辑器读写目标) */
const USER_RULES_FILE = fileURLToPath(new URL('./config/system-prompt.md', import.meta.url))
/** 游玩记录文件(每回合自动追加,便于排查问题) */
const LOG_DIR = fileURLToPath(new URL('./logs', import.meta.url))
const GAME_LOG_FILE = join(LOG_DIR, 'latest-game.jsonl')
/** 案件档案目录:一局 = 一个 JSON 文件(含结局摘要+完整回放+真相大纲,单一数据源) */
const ARCHIVE_DIR = fileURLToPath(new URL('./saves/cases', import.meta.url))
/** 写入长度上限,防止异常数据撑爆文件 */
const MAX_RULES_SIZE = 50_000
/** Prompt 覆盖文件:治理中心编辑的阶段提示词(为空则使用代码内置默认值) */
const PROMPT_OVERRIDES_FILE = fileURLToPath(new URL('./config/prompt-overrides.json', import.meta.url))
/** Prompt 版本历史(每次保存追加,便于追溯/回滚) */
const PROMPT_VERSIONS_FILE = join(LOG_DIR, 'prompt-versions.jsonl')
/** 治理中心的结构化调用记录 */
const TRACE_FILE = join(LOG_DIR, 'trace.jsonl')
/** 治理中心:回合级记录(玩家行动/选项/AP/线索变化) */
const TURNS_FILE = join(LOG_DIR, 'turns.jsonl')
/** 全流程事件(非 LLM 阶段:选场景/难度/真相确认/开场/归档/分支) */
const FLOW_FILE = join(LOG_DIR, 'flow.jsonl')
/** 单份提示词长度上限 */
const MAX_PROMPT_SIZE = 200_000
/** 输出 schema 覆盖文件（工具 description/parameters；executor 永远在代码里） */
const TOOL_SCHEMA_OVERRIDES_FILE = fileURLToPath(new URL('./config/tool-schema-overrides.json', import.meta.url))
/** 输出 schema 版本历史 */
const TOOL_SCHEMA_VERSIONS_FILE = join(LOG_DIR, 'tool-schema-versions.jsonl')
/** 单份输出 schema 长度上限 */
const MAX_TOOL_SCHEMA_SIZE = 100_000
/** 治理 Agent 版本历史(每次确认写入追加;回滚也生成新版本) */
const OPERATOR_VERSIONS_FILE = join(LOG_DIR, 'operator-versions.jsonl')
/** 治理 Agent 审计日志(计划/读取/写入/回滚/失败) */
const OPERATOR_AUDIT_FILE = join(LOG_DIR, 'operator-audit.jsonl')
/** 单条版本/审计记录上限 */
const MAX_OPERATOR_RECORD_SIZE = 512_000


/**
 * 项目配置文件
 * LLM 代理:自定义中间件动态转发(支持前端实时切换 API)
 * - 前端请求带 X-Api-Key / X-Api-Base 头,中间件据此转发到任意 OpenAI 兼容或 Anthropic 端点
 * - Key 为空时回退 .env 的 DEEPSEEK_API_KEY(默认 DeepSeek 场景无需填 Key)
 * - Key 只存在于本地 dev server 环境与浏览器 localStorage,不进 git
 */

/** 收集请求体 */
function readBody(req: import('http').IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** 生图配置(provider 可插拔:换厂家只改这里) */
interface ImageGenConfig {
  /** DashScope/百炼 key(场景配图默认 provider) */
  dashscopeKey: string
  /** 生图 provider:dashscope(默认) | pollinations(免费兜底) */
  provider: string
  /** DashScope 生图模型(默认 qwen-image-3.0-pro,环境变量 IMAGE_GEN_MODEL 覆盖) */
  model: string
}

/** 动态 LLM 代理插件 */
function llmProxyPlugin(defaultKey: string, imageGen: ImageGenConfig): Plugin {
  return {
    name: 'llm-proxy',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res) => {
        // 本地配置读写端点:GET/POST /api/config/system-prompt(前端编辑器使用)
        // 去掉 query 串:DELETE /api/cases?id=xxx 才能匹配到端点(而非掉进 LLM 转发)
        const rawPath = (req.url ?? '').split('?')[0]
        // 本地写端点安全:仅允许本机来源(localhost/127.0.0.1)——恶意网页可用 text/plain
        // 简单请求(免 CORS 预检)直接 POST 覆写规则文件/写盘,防 localhost CSRF
        const origin = String(req.headers.origin ?? '')
        if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) {
          res.statusCode = 403
          res.end('跨源请求被拒绝')
          return
        }
        // 输出 schema：默认来自 ToolDef，覆盖只改 description/parameters。
        // GET /tool-schemas -> { overrides }
        // POST { name, description, parameters } -> 校验 + 版本 + 历史
        // DELETE ?name=xxx -> 恢复默认
        if (rawPath === '/tool-schemas' || rawPath === '/tool-schemas/versions') {
          const method = (req.method ?? 'GET').toUpperCase()
          const q = (k: string) => new URL(req.url ?? '', 'http://localhost').searchParams.get(k) ?? ''
          const readSchemas = (): Record<string, { description: string; parameters: Record<string, unknown>; version: number; updatedAt?: string }> =>
            JSON.parse(readFileSync(TOOL_SCHEMA_OVERRIDES_FILE, 'utf-8'))
          const writeSchemas = (data: unknown) => {
            const configDir = fileURLToPath(new URL('./config', import.meta.url))
            mkdirSync(configDir, { recursive: true })
            const tmp = TOOL_SCHEMA_OVERRIDES_FILE + '.tmp'
            writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8')
            renameSync(tmp, TOOL_SCHEMA_OVERRIDES_FILE)
          }
          if (rawPath === '/tool-schemas/versions' && method === 'GET') {
            const name = q('name')
            try {
              const entries = readFileSync(TOOL_SCHEMA_VERSIONS_FILE, 'utf-8')
                .split('\n')
                .filter(Boolean)
                .map((l) => {
                  try {
                    return JSON.parse(l) as { ts: string; name: string; version: number; description: string; parameters: unknown }
                  } catch {
                    return null
                  }
                })
                .filter((e): e is { ts: string; name: string; version: number; description: string; parameters: unknown } => !!e && e.name === name)
                .reverse()
                .slice(0, 50)
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(JSON.stringify(entries))
            } catch {
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end('[]')
            }
            return
          }
          if (rawPath !== '/tool-schemas') {
            res.statusCode = 404
            res.end('未知端点')
            return
          }
          if (method === 'GET') {
            try {
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(JSON.stringify({ overrides: readSchemas() }))
            } catch {
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(JSON.stringify({ overrides: {} }))
            }
            return
          }
          if (method === 'POST') {
            try {
              const body = JSON.parse(await readBody(req)) as { name?: string; description?: unknown; parameters?: unknown }
              const name = String(body.name ?? '')
              const base = TOOL_DEFS.find((d) => d.name === name)
              if (!base) {
                res.statusCode = 400
                res.end('未知工具')
                return
              }
              const checked = validateToolSchemaInput(base, { description: body.description, parameters: body.parameters })
              if (!checked.ok || !checked.value) {
                res.statusCode = 400
                res.end('schema 校验失败：' + checked.errors.join('; '))
                return
              }
              if (JSON.stringify(checked.value).length > MAX_TOOL_SCHEMA_SIZE) {
                res.statusCode = 413
                res.end('schema 过大')
                return
              }
              const all = (() => {
                try { return readSchemas() } catch { return {} }
              })()
              // 版本号取当前 + 历史最大值，恢复默认后不重复 v1
              let version = (all[name]?.version ?? 0) + 1
              try {
                const history = readFileSync(TOOL_SCHEMA_VERSIONS_FILE, 'utf-8').split('\n').filter(Boolean)
                for (const line of history) {
                  try {
                    const e = JSON.parse(line) as { name?: string; version?: number }
                    if (e.name === name && Number(e.version) >= version) version = Number(e.version) + 1
                  } catch {
                    /* 忽略坏行 */
                  }
                }
              } catch { /* 没有历史文件 */ }
              all[name] = { ...checked.value, version, updatedAt: new Date().toISOString() }
              writeSchemas(all)
              mkdirSync(LOG_DIR, { recursive: true })
              appendFileSync(TOOL_SCHEMA_VERSIONS_FILE, JSON.stringify({ ts: new Date().toISOString(), name, version, ...checked.value }) + '\n', 'utf-8')
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ ok: true, name, version }))
            } catch (e) {
              res.statusCode = 500
              res.end('保存失败: ' + (e instanceof Error ? e.message : String(e)))
            }
            return
          }
          if (method === 'DELETE') {
            const name = q('name')
            if (!TOOL_DEFS.some((d) => d.name === name)) {
              res.statusCode = 400
              res.end('未知工具')
              return
            }
            const all = (() => {
              try { return readSchemas() } catch { return {} }
            })()
            delete all[name]
            writeSchemas(all)
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ ok: true }))
            return
          }
          res.statusCode = 405
          res.end('仅支持 GET/POST/DELETE')
          return
        }


        // 治理 Agent 版本/审计日志:GET 最近 200 条 / POST 追加一条。
        // 浏览器 localStorage 是兜底,这里是长期审计文件;不接收任何 Key 字段。
        if (rawPath === '/operator/versions' || rawPath === '/operator/audit') {
          const kind = rawPath === '/operator/versions' ? 'versions' : 'audit'
          const file = kind === 'versions' ? OPERATOR_VERSIONS_FILE : OPERATOR_AUDIT_FILE
          const method = (req.method ?? 'GET').toUpperCase()
          if (method === 'GET') {
            try {
              const rows = readFileSync(file, 'utf-8')
                .split('\n')
                .filter(Boolean)
                .slice(-200)
                .map((line) => {
                  try {
                    const parsed = JSON.parse(line) as unknown
                    return kind === 'versions' ? normalizeOperatorVersion(parsed) : normalizeOperatorAuditEntry(parsed)
                  } catch {
                    return null
                  }
                })
                .filter((row) => row !== null)
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(JSON.stringify(rows))
            } catch {
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end('[]')
            }
            return
          }
          if (method === 'POST') {
            try {
              const raw = await readBody(req)
              if (raw.length > MAX_OPERATOR_RECORD_SIZE) {
                res.statusCode = 413
                res.end('记录过大')
                return
              }
              const parsed = JSON.parse(raw) as unknown
              assertOperatorJournalSafe(parsed)
              const record = kind === 'versions' ? normalizeOperatorVersion(parsed) : normalizeOperatorAuditEntry(parsed)
              if (!record) {
                res.statusCode = 400
                res.end('版本/审计记录格式不合法')
                return
              }
              mkdirSync(LOG_DIR, { recursive: true })
              appendFileSync(file, JSON.stringify(record) + '\n', 'utf-8')
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ ok: true, id: record.id }))
            } catch (e) {
              res.statusCode = 400
              res.end('写入失败: ' + (e instanceof Error ? e.message : String(e)))
            }
            return
          }
          res.statusCode = 405
          res.end('仅支持 GET/POST')
          return
        }

        // 提示词版本历史:GET /prompts/versions?id=...
        if (rawPath === '/prompts/versions') {
          const q = (k: string) => new URL(req.url ?? '', 'http://localhost').searchParams.get(k) ?? ''
          const id = q('id')
          try {
            const entries = readFileSync(PROMPT_VERSIONS_FILE, 'utf-8')
              .split('\n')
              .filter(Boolean)
              .map((l) => {
                try {
                  return JSON.parse(l) as { ts: string; id: string; version: number; text: string }
                } catch {
                  return null
                }
              })
              .filter((e): e is { ts: string; id: string; version: number; text: string } => !!e && e.id === id)
              .reverse()
              .slice(0, 50)
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify(entries))
          } catch {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end('[]')
          }
          return
        }

        // 阶段提示词覆盖:GET 全部 / POST {id,text} / DELETE?id 恢复默认
        if (rawPath === '/prompts') {
          const method = (req.method ?? 'GET').toUpperCase()
          const q = (k: string) => new URL(req.url ?? '', 'http://localhost').searchParams.get(k) ?? ''
          const readOverrides = (): Record<string, { text: string; version: number; updatedAt: string }> =>
            JSON.parse(readFileSync(PROMPT_OVERRIDES_FILE, 'utf-8'))
          const writeOverrides = (data: unknown) => {
            const configDir = fileURLToPath(new URL('./config', import.meta.url))
            mkdirSync(configDir, { recursive: true })
            // 临时文件 + rename:避免进程中断把整个覆盖文件写坏
            const tmp = PROMPT_OVERRIDES_FILE + '.tmp'
            writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8')
            renameSync(tmp, PROMPT_OVERRIDES_FILE)
          }
          if (method === 'GET') {
            try {
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(JSON.stringify({ overrides: readOverrides() }))
            } catch {
              res.statusCode = 500
              res.end('提示词覆盖文件损坏,已拒绝读取')
            }
            return
          }
          if (method === 'POST') {
            try {
              const body = JSON.parse(await readBody(req)) as { id?: string; text?: string }
              const id = String(body.id ?? '')
              const text = String(body.text ?? '')
              if (!/^[a-z0-9-]+$/.test(id)) {
                res.statusCode = 400
                res.end('prompt id 非法')
                return
              }
              if (!text.trim()) {
                res.statusCode = 400
                res.end('提示词不能为空')
                return
              }
              if (text.length > MAX_PROMPT_SIZE) {
                res.statusCode = 413
                res.end('提示词过长')
                return
              }
              const all = readOverrides()
              // 版本号取「当前 + 历史最大值」,恢复默认后不会重新出现 v1 重复
              let version = (all[id]?.version ?? 0) + 1
              try {
                const history = readFileSync(PROMPT_VERSIONS_FILE, 'utf-8').split('\n').filter(Boolean)
                for (const line of history) {
                  try {
                    const e = JSON.parse(line) as { id?: string; version?: number }
                    if (e.id === id && Number(e.version) >= version) version = Number(e.version) + 1
                  } catch {
                    /* ignore bad line */
                  }
                }
              } catch {
                /* 没有历史文件 */
              }
              all[id] = { text, version, updatedAt: new Date().toISOString() }
              writeOverrides(all)
              mkdirSync(LOG_DIR, { recursive: true })
              appendFileSync(PROMPT_VERSIONS_FILE, JSON.stringify({ ts: new Date().toISOString(), id, version, text }) + '\n', 'utf-8')
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ ok: true, id, version }))
            } catch (e) {
              res.statusCode = 500
              res.end('保存失败: ' + (e instanceof Error ? e.message : String(e)))
            }
            return
          }
          if (method === 'DELETE') {
            const id = q('id')
            if (!/^[a-z0-9-]+$/.test(id)) {
              res.statusCode = 400
              res.end('prompt id 非法')
              return
            }
            const all = readOverrides()
            delete all[id]
            writeOverrides(all)
            res.end(JSON.stringify({ ok: true }))
            return
          }
          res.statusCode = 405
          res.end('仅支持 GET/POST/DELETE')
          return
        }

        // Run 完整导出：读取全量 trace/turns（不受 UI 最近 500 条限制）。
        // GET /runs/export?runId=... -> 单个 Run；省略 runId -> 全部 Run。
        if (rawPath === '/runs/export') {
          try {
            const runId = new URL(req.url ?? '', 'http://localhost').searchParams.get('runId') ?? ''
            const readLines = (file: string): unknown[] => {
              try {
                return readFileSync(file, 'utf-8').split('\n').filter(Boolean).map((l) => {
                  try { return JSON.parse(l) } catch { return null }
                }).filter((x) => x !== null)
              } catch { return [] }
            }
            const calls = readLines(TRACE_FILE) as Parameters<typeof buildRuns>[0]
            const turns = readLines(TURNS_FILE) as Parameters<typeof buildRuns>[1]
            const flow = readLines(FLOW_FILE) as Parameters<typeof buildRuns>[2]
            const allRuns = buildRuns(calls, turns, flow)
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            if (runId) {
              const run = allRuns.find((r) => r.runId === runId)
              if (!run) {
                res.statusCode = 404
                res.end(JSON.stringify({ error: 'Run 不存在' }))
                return
              }
              res.end(JSON.stringify(createRunExport(run), null, 2))
            } else {
              res.end(JSON.stringify({
                schemaVersion: 1,
                exportedAt: new Date().toISOString(),
                runs: allRuns.map((r) => createRunExport(r).run),
              }, null, 2))
            }
          } catch (e) {
            res.statusCode = 500
            res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }))
          }
          return
        }

        // 回合级记录:GET 最近 500 条
        if (rawPath === '/turns') {
          try {
            const lines = readFileSync(TURNS_FILE, 'utf-8').split('\n').filter(Boolean).slice(-500)
            const entries = lines.map((l) => {
              try {
                return JSON.parse(l)
              } catch {
                return null
              }
            }).filter(Boolean)
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify(entries))
          } catch {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end('[]')
          }
          return
        }

        // 全流程事件:GET 最近 500 条
        if (rawPath === '/flow') {
          try {
            const lines = readFileSync(FLOW_FILE, 'utf-8').split('\n').filter(Boolean).slice(-500)
            const entries = lines.map((l) => {
              try { return JSON.parse(l) } catch { return null }
            }).filter(Boolean)
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify(entries))
          } catch {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end('[]')
          }
          return
        }

        // 结构化调用记录:GET 最近 500 条
        if (rawPath === '/trace') {
          try {
            const lines = readFileSync(TRACE_FILE, 'utf-8').split('\n').filter(Boolean).slice(-500)
            const countOnly = new URL(req.url ?? '', 'http://localhost').searchParams.get('count') === '1'
            if (countOnly) {
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(JSON.stringify({ count: lines.length }))
              return
            }
            const entries = lines.map((l) => {
              try {
                return JSON.parse(l)
              } catch {
                return null
              }
            }).filter(Boolean)
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify(entries))
          } catch {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end('[]')
          }
          return
        }

        if (rawPath === '/config/system-prompt') {
          const method = (req.method ?? 'GET').toUpperCase()
          if (method === 'GET') {
            try {
              res.setHeader('Content-Type', 'text/plain; charset=utf-8')
              res.end(readFileSync(USER_RULES_FILE, 'utf-8'))
            } catch {
              res.statusCode = 404
              res.end('规则文件不存在')
            }
            return
          }
          if (method === 'POST') {
            const body = await readBody(req)
            if (body.length > MAX_RULES_SIZE) {
              res.statusCode = 413
              res.end('内容过长(上限 50KB)')
              return
            }
            try {
              writeFileSync(USER_RULES_FILE, body, 'utf-8')
              console.log(`[config] 游戏规则已写入本地文件 (${body.length} 字符)`)
              res.end('OK')
            } catch (e) {
              res.statusCode = 500
              res.end(`写入失败: ${e instanceof Error ? e.message : String(e)}`)
            }
            return
          }
          res.statusCode = 405
          res.end('仅支持 GET/POST')
          return
        }

        // 游玩记录端点:GET 读取 / POST {action:'clear'|'append', entry}
        if (rawPath === '/log') {
          const method = (req.method ?? 'GET').toUpperCase()
          if (method === 'GET') {
            try {
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(readFileSync(GAME_LOG_FILE, 'utf-8'))
            } catch {
              res.end('[]')
            }
            return
          }
          if (method === 'POST') {
            try {
              const body = JSON.parse(await readBody(req))
              mkdirSync(LOG_DIR, { recursive: true })
              // 完整上下文记录文件(调试用:每次 LLM 请求的完整 messages+tools+model)
              const PROMPT_LOG_FILE = join(LOG_DIR, 'prompts', 'latest.jsonl')
              // 增量对话流文件(像聊天记录:每条消息只记一次,含思维链,无冗余)
              const CHAT_LOG_FILE = join(LOG_DIR, 'prompts', 'chat.jsonl')
              if (body.action === 'clear') {
                writeFileSync(GAME_LOG_FILE, '', 'utf-8')
                writeFileSync(PROMPT_LOG_FILE, '', 'utf-8') // 开局同时清空上下文记录
                writeFileSync(CHAT_LOG_FILE, '', 'utf-8')
                writeFileSync(TRACE_FILE, '', 'utf-8')
                writeFileSync(TURNS_FILE, '', 'utf-8')
                writeFileSync(FLOW_FILE, '', 'utf-8')
              } else if (body.action === 'append' && body.entry) {
                appendFileSync(GAME_LOG_FILE, JSON.stringify(body.entry) + '\n', 'utf-8')
              } else if (body.action === 'append-prompt' && body.entry) {
                mkdirSync(join(LOG_DIR, 'prompts'), { recursive: true })
                appendFileSync(PROMPT_LOG_FILE, JSON.stringify(body.entry) + '\n', 'utf-8')
              } else if (body.action === 'append-chat' && body.entry) {
                mkdirSync(join(LOG_DIR, 'prompts'), { recursive: true })
                appendFileSync(CHAT_LOG_FILE, JSON.stringify(body.entry) + '\n', 'utf-8')
              } else if (body.action === 'append-turn' && body.entry) {
                mkdirSync(LOG_DIR, { recursive: true })
                appendFileSync(TURNS_FILE, JSON.stringify(body.entry) + '\n', 'utf-8')
              } else if (body.action === 'append-trace' && body.entry) {
                mkdirSync(LOG_DIR, { recursive: true })
                appendFileSync(TRACE_FILE, JSON.stringify(body.entry) + '\n', 'utf-8')
              } else if (body.action === 'append-flow' && body.entry) {
                appendFileSync(FLOW_FILE, JSON.stringify(body.entry) + '\n', 'utf-8')
              } else if (body.action === 'append-failed' && body.entry) {
                // 失败请求完整上下文(调试用:400/5xx 时 recordPrompt 不触发,这里独立落盘)
                mkdirSync(join(LOG_DIR, 'prompts'), { recursive: true })
                appendFileSync(join(LOG_DIR, 'prompts', 'failed.jsonl'), JSON.stringify(body.entry) + '\n', 'utf-8')
              }
              res.end('OK')
            } catch (e) {
              res.statusCode = 500
              res.end(`写入失败: ${e instanceof Error ? e.message : String(e)}`)
            }
            return
          }
          res.statusCode = 405
          res.end('仅支持 GET/POST')
          return
        }

        // 案件档案端点:GET 读取全部(自动迁移旧平铺)/ POST 保存一条/ DELETE ?id= 删除
        // 存储结构:saves/cases/<案件名>/case.json(档案,id=清理后的案件名,重名自动加后缀)+ images/<场景名>.png(本局场景图)
        if (rawPath === '/cases') {
          const method = (req.method ?? 'GET').toUpperCase()
          const q = (k: string) => new URL(req.url ?? '', 'http://localhost').searchParams.get(k) ?? ''
          /** 目录名清理:去非法文件名字符与 ..(防路径穿越),空则回退 */
          const sanitizeDir = (name: string): string =>
            String(name ?? '')
              .replace(/[\/:*?"<>|\u0000-\u001f]/g, '')
              .replace(/\.{2,}/g, '')
              .replace(/^\.+|\.+$/g, '')
              .trim()
              .slice(0, 60) || 'game'
          /** dataURL 的图片扩展名 */
          const mimeExt = (dataUrl: string): string => {
            const m = /^data:image\/(png|jpe?g|webp);/.exec(dataUrl)
            return m ? (m[1] === 'jpeg' ? 'jpg' : m[1]) : 'jpg'
          }
          /** 防路径穿越:目录名/文件名不含分隔符与 .. */
          const pathSafe = (s: string): boolean =>
            !!s && !s.includes('..') && !s.includes('/') && !s.includes('\\')
          /** 把 base64 图写进 <caseDir>/images/,返回 [{scene,file}](数组:同场景多图保留,重名加后缀) */
          const writeImages = (caseDir: string, images: Array<{ scene: string; data: string }>): Array<{ scene: string; file: string }> => {
            const imgDir = join(caseDir, 'images')
            mkdirSync(imgDir, { recursive: true })
            const used = new Set<string>()
            const list: Array<{ scene: string; file: string }> = []
            for (const im of images) {
              const scene = String(im?.scene ?? '')
              const data = String(im?.data ?? '')
              const base = sanitizeDir(scene) || 'scene'
              const ext = mimeExt(data)
              let file = `${base}.${ext}`
              let n = 1
              while (used.has(file)) file = `${base}-${n++}.${ext}`
              used.add(file)
              const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/i.exec(data)
              if (m) {
                writeFileSync(join(imgDir, file), Buffer.from(m[2], 'base64'))
                list.push({ scene, file })
              }
            }
            return list
          }

          if (method === 'GET') {
            // 图片端点:?action=image&case=<id>&file=<file> → base64(档案库按需拉取)
            if (q('action') === 'image') {
              const c = q('case')
              const f = q('file')
              if (pathSafe(c) && pathSafe(f)) {
                try {
                  const buf = readFileSync(join(ARCHIVE_DIR, c, 'images', f))
                  const mime = f.endsWith('.png') ? 'image/png' : f.endsWith('.webp') ? 'image/webp' : 'image/jpeg'
                  res.setHeader('Content-Type', 'application/json')
                  res.end(JSON.stringify({ exists: true, data: `data:${mime};base64,${buf.toString('base64')}` }))
                  return
                } catch {
                  /* 缺图/坏图:按不存在处理 */
                }
              }
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ exists: false }))
              return
            }
            try {
              // 一次性迁移:旧平铺 game-*.json → <id>/case.json(挪入文件夹后删旧)
              for (const f of readdirSync(ARCHIVE_DIR).filter((x) => x.endsWith('.json'))) {
                try {
                  const old = JSON.parse(readFileSync(join(ARCHIVE_DIR, f), 'utf-8'))
                  const dir = sanitizeDir(String(old?.id ?? f.replace('.json', '')))
                  const d = join(ARCHIVE_DIR, dir)
                  if (!existsSync(d)) mkdirSync(d, { recursive: true })
                  if (!existsSync(join(d, 'case.json'))) writeFileSync(join(d, 'case.json'), JSON.stringify(old, null, 2), 'utf-8')
                  rmSync(join(ARCHIVE_DIR, f))
                  console.log(`[archive] 迁移旧档案: ${f} → ${dir}/`)
                } catch {
                  /* 单个旧文件损坏:跳过不迁移 */
                }
              }
              // 读全部新档案(每案一文件夹)
              const list: unknown[] = []
              for (const d of readdirSync(ARCHIVE_DIR, { withFileTypes: true }).filter((x) => x.isDirectory())) {
                try {
                  list.push(JSON.parse(readFileSync(join(ARCHIVE_DIR, d.name, 'case.json'), 'utf-8')))
                } catch {
                  /* 文件夹无 case.json:容错跳过 */
                }
              }
              list.sort((a, b) => ((a as { date: string }).date < (b as { date: string }).date ? 1 : -1)) // 新的在前
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(JSON.stringify(list))
            } catch {
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end('[]')
            }
            return
          }
          if (method === 'POST') {
            try {
              const body = JSON.parse(await readBody(req))
              const entry = (body?.entry ?? {}) as Record<string, unknown>
              const images = (body?.images ?? []) as Array<{ scene: string; data: string }>
              // 目录名 = 案件名(不是当前地点):中途移动场景不会把档案改成「某个房间」
              const sceneName = String(entry.caseName ?? entry.sceneName ?? '未命名案件')
              // 重名(同名案件玩多次)自动加 -2/-3 后缀
              const base = sanitizeDir(sceneName)
              let dir = base
              let n = 1
              while (existsSync(join(ARCHIVE_DIR, dir))) dir = `${base}-${++n}`
              const caseDir = join(ARCHIVE_DIR, dir)
              mkdirSync(caseDir, { recursive: true })
              const imagesRef = writeImages(caseDir, images)
              const final = { ...entry, id: dir, images: imagesRef }
              writeFileSync(join(caseDir, 'case.json'), JSON.stringify(final, null, 2), 'utf-8')
              console.log(`[archive] 已保存档案: ${sceneName} (${dir}, ${imagesRef.length} 图)`)
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ ok: true, id: dir, entry: final }))
            } catch (e) {
              res.statusCode = 500
              res.end(`保存失败: ${e instanceof Error ? e.message : String(e)}`)
            }
            return
          }
          if (method === 'DELETE') {
            try {
              const id = q('id')
              if (!pathSafe(id)) {
                res.statusCode = 400
                res.end('档案 id 非法')
                return
              }
              if (existsSync(join(ARCHIVE_DIR, id))) rmSync(join(ARCHIVE_DIR, id), { recursive: true })
              console.log(`[archive] 已删除档案: ${id}`)
              res.end('OK')
            } catch (e) {
              res.statusCode = 500
              res.end(`删除失败: ${e instanceof Error ? e.message : String(e)}`)
            }
            return
          }
          res.statusCode = 405
          res.end('仅支持 GET/POST/DELETE')
          return
        }

        // 壁纸库端点:GET 列表(含缩略图)/ GET ?action=image&id= 原图 / POST 上传 / DELETE ?id= 删除
        // 存 saves/wallpapers/<id>.jpg + <id>-thumb.jpg;当前壁纸 id/明暗度/卡片透明度由前端 localStorage 保存
        if (rawPath === '/wallpapers') {
          const WALLPAPERS_DIR = join(ARCHIVE_DIR, '..', 'wallpapers')
          const method = (req.method ?? 'GET').toUpperCase()
          const q = (k: string) => new URL(req.url ?? '', 'http://localhost').searchParams.get(k) ?? ''
          if (method === 'GET') {
            const id = q('id')
            if (q('action') === 'image' && /^[a-z0-9-]+$/i.test(id)) {
              try {
                const buf = readFileSync(join(WALLPAPERS_DIR, `${id}.jpg`))
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify({ exists: true, data: `data:image/jpeg;base64,${buf.toString('base64')}` }))
              } catch {
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify({ exists: false }))
              }
              return
            }
            // 列表:全部壁纸(元数据 + 缩略图 base64)
            try {
              const files = readdirSync(WALLPAPERS_DIR).filter((f) => f.endsWith('.jpg') && !f.includes('-thumb'))
              const list: Array<{ id: string; name: string; date: string; thumb: string }> = []
              for (const f of files) {
                try {
                  const wid = f.replace('.jpg', '')
                  const thumb = readFileSync(join(WALLPAPERS_DIR, `${wid}-thumb.jpg`))
                  const st = statSync(join(WALLPAPERS_DIR, f))
                  list.push({
                    id: wid,
                    name: wid,
                    date: st.mtime.toISOString(),
                    thumb: `data:image/jpeg;base64,${thumb.toString('base64')}`,
                  })
                } catch {
                  // 单张壁纸缺缩略图/损坏:跳过该条,不影响其余壁纸(per-file 容错)
                }
              }
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(list))
            } catch {
              res.setHeader('Content-Type', 'application/json')
              res.end('[]')
            }
            return
          }
          if (method === 'POST') {
            try {
              const body = JSON.parse(await readBody(req))
              const data = String(body.data ?? '')
              const thumb = String(body.thumb ?? data)
              const m = data.match(/^data:image\/(png|jpe?g|webp);base64,(.+)$/i)
              if (!m) {
                res.statusCode = 400
                res.end('图片格式不支持(仅 png/jpg/webp)')
                return
              }
              const buf = Buffer.from(m[2], 'base64')
              if (buf.length > 5 * 1024 * 1024) {
                res.statusCode = 413
                res.end('图片过大(上限 5MB)')
                return
              }
              const wid = `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
              mkdirSync(WALLPAPERS_DIR, { recursive: true })
              writeFileSync(join(WALLPAPERS_DIR, `${wid}.jpg`), buf)
              const mt = thumb.match(/^data:image\/(png|jpe?g|webp);base64,(.+)$/i)
              if (mt) writeFileSync(join(WALLPAPERS_DIR, `${wid}-thumb.jpg`), Buffer.from(mt[2], 'base64'))
              console.log(`[wallpaper] 壁纸已保存: ${wid} (${buf.length} bytes)`)
              res.end(JSON.stringify({ id: wid }))
            } catch {
              res.statusCode = 500
              res.end('保存失败')
            }
            return
          }
          if (method === 'DELETE') {
            try {
              const id = q('id')
              if (/^[a-z0-9-]+$/i.test(id)) {
                if (existsSync(join(WALLPAPERS_DIR, `${id}.jpg`))) rmSync(join(WALLPAPERS_DIR, `${id}.jpg`))
                if (existsSync(join(WALLPAPERS_DIR, `${id}-thumb.jpg`))) rmSync(join(WALLPAPERS_DIR, `${id}-thumb.jpg`))
                console.log(`[wallpaper] 壁纸已删除: ${id}`)
              }
              res.end('OK')
            } catch {
              res.statusCode = 500
              res.end('删除失败')
            }
            return
          }
          res.statusCode = 405
          res.end('仅支持 GET/POST/DELETE')
          return
        }

        // 场景配图生图端点:POST {prompt} → 生图 provider → 返回 base64 图
        // provider 可插拔:IMAGE_GEN_PROVIDER 环境变量切换(dashscope 默认/pollinations 免费兜底),
        // 引擎与前端只认接口,换厂家不改 UI/流程
        if (rawPath === '/image') {
          const method = (req.method ?? 'POST').toUpperCase()
          if (method !== 'POST') {
            res.statusCode = 405
            res.end('仅支持 POST')
            return
          }
          try {
            const body = JSON.parse(await readBody(req))
            // 前端可选传入生图配置(外观设置「生图服务」接入面板),否则回退服务端默认(.env/环境变量)
            const gen = (body.gen ?? {}) as Record<string, string>
            const provider = String(gen.provider || imageGen.provider)
            const model = String(gen.model || imageGen.model)
            // dashscope 可回退 .env 的 DASHSCOPE key;openai 必须用前端自己的 key(防 key 串用/SSRF)
            const genApiKey = String(gen.apiKey || '')
            const apiKey = genApiKey || (provider === 'dashscope' ? imageGen.dashscopeKey : '')
            const baseUrl = String(gen.baseUrl || '').trim()
            const started = Date.now()
            let dataUrl = ''
            const prompt = String(body.prompt ?? '').trim()
            // 测试连接请求(test=true)不带 prompt,跳过画面描述校验
            if (!body?.test) {
              if (!prompt) {
                res.statusCode = 400
                res.end(JSON.stringify({ ok: false, error: '缺少画面描述(prompt)' }))
                return
              }
              if (prompt.length > 2000) {
                res.statusCode = 400
                res.end(JSON.stringify({ ok: false, error: '描述过长(上限 2000 字)' }))
                return
              }
            }

            // 测试连接:不实际生图,验证 provider/key/端点可达(外观设置「测试连接」按钮)
            if (body?.test) {
              const verify = async (): Promise<{ ok: boolean; error?: string }> => {
                if (provider === 'pollinations') return { ok: true }
                if (!apiKey) return { ok: false, error: '未提供 API Key' }
                const url =
                  provider === 'openai'
                    ? `${(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')}/models`
                    : 'https://dashscope.aliyuncs.com/compatible-mode/v1/models'
                const up = await fetch(url, {
                  headers: { Authorization: `Bearer ${apiKey}` },
                  signal: AbortSignal.timeout(30_000),
                })
                return up.ok ? { ok: true } : { ok: false, error: `连接失败: HTTP ${up.status}` }
              }
              const v = await verify().catch((e) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }))
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(v))
              return
            }

            if (provider === 'pollinations') {
              // 免费无 key 兜底:GET image.pollinations.ai/prompt/{prompt}(质量中,排队/风格浮动)
              const up = await fetch(
                `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1280&height=720&nologo=true&seed=${Date.now() % 100000}`,
                { signal: AbortSignal.timeout(120_000) },
              )
              if (!up.ok) throw new Error(`pollinations 返回 ${up.status}`)
              const buf = Buffer.from(await up.arrayBuffer())
              dataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`
            } else if (provider === 'openai') {
              // OpenAI 兼容生图:自定义端点(中转/Gemini 适配器等 images/generations 服务)
              // SSRF 防护:无 apiKey 不允许自定义 baseUrl(否则本地 key 可能被转发到任意服务器)
              if (!apiKey) throw new Error('OpenAI 兼容生图需提供 API Key(外观设置「生图服务」填写)')
              const base = baseUrl || 'https://api.openai.com/v1'
              const up = await fetch(`${base.replace(/\/+$/, '')}/images/generations`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
                body: JSON.stringify({ model, prompt, n: 1 }),
                signal: AbortSignal.timeout(300_000),
              })
              const json = await up.json().catch(() => null)
              const url = json?.data?.[0]?.url
              if (!up.ok || !url) throw new Error(String(json?.error?.message ?? json?.message ?? `生图服务返回 ${up.status}`))
              // 下载原图转 base64(免 CORS、防临时图床 URL 过期)
              const img = await fetch(String(url), { signal: AbortSignal.timeout(60_000) })
              if (!img.ok) throw new Error(`图片下载失败 ${img.status}`)
              const buf = Buffer.from(await img.arrayBuffer())
              const mime = img.headers.get('content-type') ?? 'image/png'
              dataUrl = `data:${mime};base64,${buf.toString('base64')}`
            } else {
              // DashScope/百炼 通义万相 qwen-image(默认)
              if (!apiKey) {
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify({ ok: false, error: '未配置生图 API Key,请在外观设置「生图服务」填写' }))
                return
              }
              // qwen-image 只支持原生 multimodal-generation 端点
              // (compatible-mode 的 images/generations 对 qwen-image 返回 404)
              const dashGen = async (): Promise<{ status: number; json: any }> => {
                const up = await fetch('https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
                  body: JSON.stringify({
                    model,
                    input: { messages: [{ role: 'user', content: [{ text: prompt }] }] },
                    parameters: { n: 1 },
                  }),
                  signal: AbortSignal.timeout(300_000),
                })
                return { status: up.status, json: await up.json().catch(() => null) }
              }
              // 429 限流(qwen-image 免费档常见):等 8 秒自动重试一次,再失败抛给前端
              let dash = await dashGen()
              if (dash.status === 429) {
                await new Promise((r) => setTimeout(r, 8000))
                dash = await dashGen()
              }
              const json = dash.json
              const url = json?.output?.choices?.[0]?.message?.content?.[0]?.image
              if (dash.status !== 200 || !url) {
                const msg =
                  dash.status === 429
                    ? '429 限流:生图服务繁忙(免费档额度紧张),请稍后重试,或换模型/生图服务'
                    : String(json?.message ?? `DashScope 返回 ${dash.status}`)
                throw new Error(msg)
              }
              // 下载原图转 base64(免 CORS、防 OSS 临时链接过期)
              const img = await fetch(String(url), { signal: AbortSignal.timeout(60_000) })
              if (!img.ok) throw new Error(`图片下载失败 ${img.status}`)
              const buf = Buffer.from(await img.arrayBuffer())
              const mime = img.headers.get('content-type') ?? 'image/png'
              dataUrl = `data:${mime};base64,${buf.toString('base64')}`
            }

            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ ok: true, data: dataUrl }))
            console.log(`[image] ${provider}/${model} 生图完成 (${Date.now() - started}ms, ${prompt.slice(0, 40)}…)`)
          } catch (e) {
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ ok: false, error: `生图失败: ${e instanceof Error ? e.message : String(e)}` }))
          }
          return
        }

        try {
          // 1. 读取前端配置头
          // 通用性:自定义端点(中转 / 本地 Ollama / LM Studio)即使不填 Key 也允许使用;
          // Key 泄露防护:.env 里的默认 Key 只在「默认端点」生效,绝不转发到任意 base。
          const headerKey = String(req.headers['x-api-key'] ?? '').trim()
          const rawBase = String(req.headers['x-api-base'] ?? '').trim().replace(/\/+$/, '')
          const headerBase = /^https?:\/\//i.test(rawBase) ? rawBase : ''
          const apiBase = headerBase || 'https://api.deepseek.com'
          // 默认端点(带不带 /v1 都算)才回退 .env Key;其余自定义地址一律不转发默认 Key
          const isDefaultEndpoint = /^https:\/\/api\.deepseek\.com(\/v1)?$/i.test(apiBase)
          const apiKey = headerKey || (isDefaultEndpoint ? defaultKey : '')
          const method = (req.method ?? 'POST').toUpperCase()
          const body = method === 'GET' ? '' : await readBody(req)

          // 2. 路径映射:/api/xxx → {apiBase}/xxx;Anthropic 特殊映射 /api/anthropic/* → {apiBase}/v1/*
          let path = req.url?.replace(/^\/api/, '') ?? ''
          if (path.startsWith('/anthropic')) {
            path = `/v1${path.replace(/^\/anthropic/, '')}`
          }
          const url = `${apiBase}${path}`

          // 3. 构造转发头(按协议类型注入鉴权)
          const headers: Record<string, string> = { 'Content-Type': 'application/json' }
          // 无 Key 的自定义端点(本地模型)不发送空 Authorization
          if (path.startsWith('/v1/')) {
            if (apiKey) headers['x-api-key'] = apiKey
            headers['anthropic-version'] = '2023-06-01'
          } else if (apiKey) {
            headers.Authorization = `Bearer ${apiKey}`
          }

          // 4. 转发并回写(支持 GET/POST,15 分钟超时——与前端 llm.ts REQUEST_TIMEOUT 一致,
          //    之前 10 分钟 < 前端 15 分钟,长生成会先被代理掐断且 truncated 检测失效)
          const started = Date.now()
          const upstream = await fetch(url, {
            method,
            headers,
            ...(body ? { body } : {}),
            signal: AbortSignal.timeout(900_000),
          })
          // 诊断日志:记录请求模型与耗时,方便排查
          let model = '?'
          try {
            model = (JSON.parse(body) as { model?: string }).model ?? '?'
          } catch {
            /* 非 JSON body(GET) */
          }
          // 关键:流式转发(不能 text() 缓冲后一次性返回,否则前端拿不到增量,
          // 思维链/正文会变成「生成一点停一会」的假流式)
          res.statusCode = upstream.status
          res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/json')
          const reader = upstream.body?.getReader()
          if (reader) {
            for (;;) {
              const { done, value } = await reader.read()
              if (done) break
              res.write(Buffer.from(value))
            }
          }
          res.end()
          console.log(`[llm-proxy] ${method} ${path} model=${model} → ${upstream.status} (${Date.now() - started}ms)`)
        } catch (e) {
          console.error('[llm-proxy] 转发异常:', e instanceof Error ? e.message : String(e))
          // 流式输出已开始后不能再设置响应头,直接结束(ERR_HTTP_HEADERS_SENT 崩溃修复)
          if (res.headersSent) {
            res.end()
            return
          }
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: { message: `代理转发失败: ${e instanceof Error ? e.message : String(e)}` } }))
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  // 加载 .env 中的全部变量(第三个参数 '' 表示不限 VITE_ 前缀)
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [
      react(),
      tailwindcss(),
      // 兼容通用命名:LLM_API_KEY 优先,其次旧的 DEEPSEEK_API_KEY
      llmProxyPlugin(env.LLM_API_KEY ?? env.DEEPSEEK_API_KEY ?? '', {
        dashscopeKey: env.DASHSCOPE_API_KEY ?? '',
        provider: env.IMAGE_GEN_PROVIDER ?? 'dashscope',
        model: env.IMAGE_GEN_MODEL ?? 'qwen-image-3.0-pro',
      }),
    ],
  }
})
