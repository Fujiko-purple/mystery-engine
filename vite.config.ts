import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, readdirSync, existsSync, rmSync, statSync, renameSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const LOG_DIR = fileURLToPath(new URL('./logs', import.meta.url))
const PROMPTS_DIR = join(LOG_DIR, 'prompts')
const GAME_LOG_FILE = join(LOG_DIR, 'latest-game.jsonl')
const PROMPT_LOG_FILE = join(PROMPTS_DIR, 'latest.jsonl')
const CHAT_LOG_FILE = join(PROMPTS_DIR, 'chat.jsonl')
const FAILED_LOG_FILE = join(PROMPTS_DIR, 'failed.jsonl')
const TRACE_FILE = join(LOG_DIR, 'trace.jsonl')
const TURNS_FILE = join(LOG_DIR, 'turns.jsonl')
const FLOW_FILE = join(LOG_DIR, 'flow.jsonl')
const SAVES_DIR = fileURLToPath(new URL('./saves', import.meta.url))
const WALLPAPERS_DIR = join(SAVES_DIR, 'wallpapers')
const CONTENT_DIR = fileURLToPath(new URL('./content', import.meta.url))
const CONTENT_PROMPTS_DIR = join(CONTENT_DIR, 'prompts')
const CONTENT_PROMPT_VERSIONS_DIR = join(CONTENT_DIR, 'prompt-versions')
const CONTENT_PACKS_DIR = join(CONTENT_DIR, 'constraint-packs')
const DEFAULT_LLM_BASE = 'https://api.deepseek.com'

function readBody(req: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function ensureLogDirs(): void {
  mkdirSync(LOG_DIR, { recursive: true })
  mkdirSync(PROMPTS_DIR, { recursive: true })
}

function isLocalOrigin(origin: string): boolean {
  if (!origin) return true
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)
}

function clearLogs(): void {
  ensureLogDirs()
  for (const file of [GAME_LOG_FILE, PROMPT_LOG_FILE, CHAT_LOG_FILE, TRACE_FILE, TURNS_FILE, FLOW_FILE]) {
    writeFileSync(file, '', 'utf-8')
  }
}

function appendJson(file: string, entry: unknown): void {
  ensureLogDirs()
  appendFileSync(file, JSON.stringify(entry) + '\n', 'utf-8')
}

function json(res: import('node:http').ServerResponse, status: number, value: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(value))
}

function text(res: import('node:http').ServerResponse, status: number, value: string): void {
  res.statusCode = status
  res.end(value)
}

function handleLog(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse): Promise<void> {
  return (async () => {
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
    if (method !== 'POST') {
      text(res, 405, '仅支持 GET/POST')
      return
    }
    try {
      const body = JSON.parse(await readBody(req)) as { action?: unknown; entry?: unknown }
      const action = String(body.action ?? '')
      if (action === 'clear') {
        clearLogs()
      } else if (action === 'append' && body.entry) {
        appendJson(GAME_LOG_FILE, body.entry)
      } else if (action === 'append-prompt' && body.entry) {
        appendJson(PROMPT_LOG_FILE, body.entry)
      } else if (action === 'append-chat' && body.entry) {
        appendJson(CHAT_LOG_FILE, body.entry)
      } else if (action === 'append-turn' && body.entry) {
        appendJson(TURNS_FILE, body.entry)
      } else if (action === 'append-trace' && body.entry) {
        appendJson(TRACE_FILE, body.entry)
      } else if (action === 'append-flow' && body.entry) {
        appendJson(FLOW_FILE, body.entry)
      } else if (action === 'append-failed' && body.entry) {
        appendJson(FAILED_LOG_FILE, body.entry)
      } else {
        text(res, 400, '未知 action')
        return
      }
      res.end('OK')
    } catch (error) {
      text(res, 500, '写入失败: ' + (error instanceof Error ? error.message : String(error)))
    }
  })()
}

function contentDir(type: string, promptId = ''): string | null {
  if (type === 'prompts') return CONTENT_PROMPTS_DIR
  if (type === 'constraint-packs') return CONTENT_PACKS_DIR
  if (type === 'prompt-versions' || type === 'prompt-active') {
    if (!validContentId(promptId)) return null
    return join(CONTENT_PROMPTS_DIR, promptId)
  }
  if (type === 'prompt-folders') return CONTENT_PROMPTS_DIR
  return null
}

function contentExtension(type: string): string {
  if (type === 'constraint-packs') return '.json'
  if (type === 'prompt-active') return '.txt'
  return '.md'
}

function validContentId(id: string): boolean {
  return /^[\p{L}\p{N}_\- ]{1,80}$/u.test(id)
}

function contentPromptId(raw: string): string {
  return raw.trim()
}

async function handleContent(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase()
  const q = (key: string): string => new URL(req.url ?? '', 'http://localhost').searchParams.get(key) ?? ''
  if (method === 'POST') {
    try {
      const body = JSON.parse(await readBody(req)) as { type?: unknown; promptId?: unknown; id?: unknown; content?: unknown }
      const type = String(body.type ?? q('type'))
      const promptId = contentPromptId(String(body.promptId ?? q('promptId') ?? ''))
      const dir = contentDir(type, promptId)
      if (!dir) { text(res, 400, '未知内容类型或 promptId'); return }
      mkdirSync(dir, { recursive: true })
      const id = String(body.id ?? '').trim()
      const content = String(body.content ?? '')
      if (type === 'prompt-versions' && id === 'active') { text(res, 400, 'active 是保留名'); return }
      const activeWrite = type === 'prompt-active'
      if (!validContentId(activeWrite ? 'active' : id) || !content || content.length > 2_000_000) { text(res, 400, '非法内容'); return }
      writeFileSync(join(dir, (activeWrite ? 'active' : id) + contentExtension(type)), content, 'utf-8')
      json(res, 200, { id, saved: true })
    } catch {
      text(res, 500, '内容保存失败')
    }
    return
  }
  const type = q('type')
  const promptId = contentPromptId(q('promptId'))
  const dir = contentDir(type, promptId)
  if (!dir) {
    text(res, 400, '未知内容类型或 promptId')
    return
  }
  mkdirSync(dir, { recursive: true })
  if (method === 'GET') {
    const id = q('id')
    if (id) {
      if (!validContentId(id)) { text(res, 400, '非法 id'); return }
      try {
        const content = readFileSync(join(dir, id + contentExtension(type)), 'utf-8')
        json(res, 200, { id, content })
      } catch {
        json(res, 404, { error: '内容不存在' })
      }
      return
    }
    try {
      if (type === 'prompt-folders') {
        const dirs = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && validContentId(entry.name))
        json(res, 200, dirs.map((entry) => ({ id: entry.name, updatedAt: statSync(join(dir, entry.name)).mtime.toISOString() })))
        return
      }
      const files = readdirSync(dir).filter((name) => name.endsWith(contentExtension(type)) && !name.startsWith('.'))
      json(res, 200, files.map((name) => ({ id: name.slice(0, -contentExtension(type).length), updatedAt: statSync(join(dir, name)).mtime.toISOString() })))
    } catch {
      json(res, 200, [])
    }
    return
  }
  if (method === 'DELETE') {
    const id = q('id')
    if (!validContentId(id)) { text(res, 400, '非法 id'); return }
    try {
      rmSync(join(dir, id + contentExtension(type)), { force: true })
      res.end('OK')
    } catch {
      text(res, 500, '内容删除失败')
    }
    return
  }
  text(res, 405, '仅支持 GET/POST/DELETE')
}

function handleWallpapers(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse): Promise<void> {
  return (async () => {
    const method = (req.method ?? 'GET').toUpperCase()
    const q = (key: string): string => new URL(req.url ?? '', 'http://localhost').searchParams.get(key) ?? ''
    if (method === 'GET') {
      const id = q('id')
      if (q('action') === 'image' && /^[a-z0-9-]+$/i.test(id)) {
        try {
          const buf = readFileSync(join(WALLPAPERS_DIR, id + '.jpg'))
          json(res, 200, { exists: true, data: 'data:image/jpeg;base64,' + buf.toString('base64') })
        } catch {
          json(res, 200, { exists: false })
        }
        return
      }
      try {
        const files = readdirSync(WALLPAPERS_DIR).filter((name) => name.endsWith('.jpg') && !name.includes('-thumb'))
        const list = files.map((name) => {
          try {
            const id = name.replace('.jpg', '')
            const thumb = readFileSync(join(WALLPAPERS_DIR, id + '-thumb.jpg'))
            return {
              id,
              name: id,
              date: statSync(join(WALLPAPERS_DIR, name)).mtime.toISOString(),
              thumb: 'data:image/jpeg;base64,' + thumb.toString('base64'),
            }
          } catch {
            return null
          }
        }).filter((item): item is { id: string; name: string; date: string; thumb: string } => item !== null)
        json(res, 200, list)
      } catch {
        json(res, 200, [])
      }
      return
    }
    if (method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req)) as { data?: unknown; thumb?: unknown }
        const data = String(body.data ?? '')
        const thumb = String(body.thumb ?? data)
        const match = data.match(/^data:image\/(png|jpe?g|webp);base64,(.+)$/i)
        if (!match) {
          text(res, 400, '图片格式不支持(仅 png/jpg/webp)')
          return
        }
        const buf = Buffer.from(match[2], 'base64')
        if (buf.length > 5 * 1024 * 1024) {
          text(res, 413, '图片过大(上限 5MB)')
          return
        }
        const id = 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
        mkdirSync(WALLPAPERS_DIR, { recursive: true })
        writeFileSync(join(WALLPAPERS_DIR, id + '.jpg'), buf)
        const thumbMatch = thumb.match(/^data:image\/(png|jpe?g|webp);base64,(.+)$/i)
        if (thumbMatch) writeFileSync(join(WALLPAPERS_DIR, id + '-thumb.jpg'), Buffer.from(thumbMatch[2], 'base64'))
        json(res, 200, { id })
      } catch {
        text(res, 500, '保存失败')
      }
      return
    }
    if (method === 'DELETE') {
      try {
        const id = q('id')
        if (/^[a-z0-9-]+$/i.test(id)) {
          if (existsSync(join(WALLPAPERS_DIR, id + '.jpg'))) rmSync(join(WALLPAPERS_DIR, id + '.jpg'))
          if (existsSync(join(WALLPAPERS_DIR, id + '-thumb.jpg'))) rmSync(join(WALLPAPERS_DIR, id + '-thumb.jpg'))
        }
        res.end('OK')
      } catch {
        text(res, 500, '删除失败')
      }
      return
    }
    text(res, 405, '仅支持 GET/POST/DELETE')
  })()
}

function handleLlmProxy(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, rawPath: string, defaultKey: string): Promise<void> {
  return (async () => {
    const allowed = rawPath === '/chat/completions' || rawPath === '/models' || rawPath.startsWith('/anthropic/')
    if (!allowed) {
      text(res, 404, '未知端点')
      return
    }
    try {
      const headerKey = String(req.headers['x-api-key'] ?? '').trim()
      const rawBase = String(req.headers['x-api-base'] ?? '').trim().replace(/\/+$/, '')
      const headerBase = /^https?:\/\//i.test(rawBase) ? rawBase : ''
      const apiBase = headerBase || DEFAULT_LLM_BASE
      const isDefaultEndpoint = /^https:\/\/api\.deepseek\.com(\/v1)?$/i.test(apiBase)
      const apiKey = headerKey || (isDefaultEndpoint ? defaultKey : '')
      const method = (req.method ?? 'POST').toUpperCase()
      const body = method === 'GET' ? '' : await readBody(req)
      let path = rawPath
      if (path.startsWith('/anthropic')) path = '/v1' + path.replace(/^\/anthropic/, '')
      const url = apiBase + path
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (path.startsWith('/v1/')) {
        if (apiKey) headers['x-api-key'] = apiKey
        headers['anthropic-version'] = '2023-06-01'
      } else if (apiKey) {
        headers.Authorization = 'Bearer ' + apiKey
      }
      const started = Date.now()
      // 浏览器点「取消」/超时后连接会关闭；同时中止上游请求，避免后台继续烧 token。
      const clientClosed = new AbortController()
      const onClose = () => { if (!res.writableEnded) clientClosed.abort() }
      res.on('close', onClose)
      const upstream = await fetch(url, {
        method,
        headers,
        ...(body ? { body } : {}),
        signal: AbortSignal.any([clientClosed.signal, AbortSignal.timeout(900_000)]),
      })
      let model = '?'
      try {
        model = (JSON.parse(body) as { model?: string }).model ?? '?'
      } catch {
        /* GET / 非 JSON body */
      }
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
      console.log('[llm-proxy] ' + method + ' ' + path + ' model=' + model + ' -> ' + upstream.status + ' (' + (Date.now() - started) + 'ms)')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error('[llm-proxy] 转发异常: ' + message)
      if (res.destroyed) return
      if (res.headersSent) {
        res.end()
        return
      }
      json(res, 502, { error: { message: '代理转发失败: ' + message } })
    }
  })()
}

/* ------------------------------------------------------------------ */
/* /api/saves：把案件存档写成 saves/cases 下的本地文件                  */
/* ------------------------------------------------------------------ */

const SAVES_CASES_DIR = join(SAVES_DIR, 'cases')

function savesRelPath(raw: unknown): string | null {
  const value = String(raw ?? '').replace(/\\/g, '/').trim()
  if (!value || value.includes('..') || value.startsWith('/')) return null
  if (!/^[^\/\\:*?"<>|]+(\/[^\/\\:*?"<>|]+)*$/.test(value)) return null
  return value
}

function savesDirList(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((item) => item.isDirectory()).map((item) => item.name).sort()
  } catch {
    return []
  }
}

function savesFileList(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((item) => item.isFile()).map((item) => item.name).sort()
  } catch {
    return []
  }
}

/** 原子写：先写 .tmp 再改名，避免断电/并发留下半截 JSON。 */
function savesWriteFile(rel: string, data: string): boolean {
  const target = join(SAVES_CASES_DIR, rel)
  const tmp = target + '.tmp'
  try {
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(tmp, data, 'utf-8')
    renameSync(tmp, target)
    return true
  } catch {
    try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
    return false
  }
}

async function handleSaves(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '', 'http://localhost')
  if (req.method === 'GET') {
    const action = url.searchParams.get('action') ?? 'list'
    if (action === 'list') {
      const rel = savesRelPath(url.searchParams.get('path'))
      if (!rel) return json(res, 200, { dirs: savesDirList(SAVES_CASES_DIR) })
      const dir = join(SAVES_CASES_DIR, rel)
      return json(res, 200, { files: savesFileList(dir), dirs: savesDirList(dir) })
    }
    if (action === 'read') {
      const rel = savesRelPath(url.searchParams.get('path'))
      if (!rel) return json(res, 400, { error: '路径非法' })
      const file = join(SAVES_CASES_DIR, rel)
      if (!existsSync(file)) return json(res, 200, { exists: false })
      try {
        return json(res, 200, { exists: true, data: readFileSync(file, 'utf-8') })
      } catch {
        return json(res, 200, { exists: false })
      }
    }
    return json(res, 400, { error: '未知 action' })
  }
  if (req.method === 'POST') {
    const raw = await readBody(req)
    let body: Record<string, unknown>
    try {
      body = JSON.parse(raw || '{}') as Record<string, unknown>
    } catch {
      return json(res, 400, { error: '请求体不是 JSON' })
    }
    const action = String(body.action ?? 'write')
    const rel = savesRelPath(body.path)
    if (action === 'write') {
      if (!rel || typeof body.data !== 'string') return json(res, 400, { error: '路径或内容非法' })
      return json(res, 200, { ok: savesWriteFile(rel, body.data) })
    }
    if (action === 'delete') {
      if (!rel) return json(res, 400, { error: '路径非法' })
      try {
        // 分支文件用 force，案件目录要 recursive，否则删不掉目录
        rmSync(join(SAVES_CASES_DIR, rel), { force: true, recursive: true })
        return json(res, 200, { ok: true })
      } catch {
        return json(res, 200, { ok: false })
      }
    }
    if (action === 'reveal') {
      if (!rel) return json(res, 400, { error: '路径非法' })
      const target = join(SAVES_CASES_DIR, rel)
      if (!existsSync(target)) return json(res, 200, { ok: false, error: '目录不存在' })
      // 只在本机打开资源管理器，不执行用户给的命令；两条路都试一遍（explorer 直开 / cmd start）
      const attempts: Array<() => void> = [
        () => { spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref() },
        () => { spawn('cmd.exe', ['/c', 'start', '', target], { detached: true, stdio: 'ignore', windowsHide: true }).unref() },
      ]
      let lastError = ''
      for (const run of attempts) {
        try {
          run()
          return json(res, 200, { ok: true })
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error)
        }
      }
      return json(res, 200, { ok: false, error: lastError || '无法调用资源管理器' })
    }
    return json(res, 400, { error: '未知 action' })
  }
  return json(res, 405, { error: '只支持 GET/POST' })
}

function apiPlugin(defaultKey: string): Plugin {
  return {
    name: 'game-api',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res) => {
        const origin = String(req.headers.origin ?? '')
        if (!isLocalOrigin(origin)) {
          res.statusCode = 403
          res.end('跨源请求被拒绝')
          return
        }
        const rawPath = (req.url ?? '').split('?')[0]
        if (rawPath === '/health') {
          // 启动脚本用它确认 5173 上跑的是本游戏，而不是别的程序/别的项目。
          json(res, 200, { app: 'mystery-engine' })
          return
        }
        if (rawPath === '/log') {
          await handleLog(req, res)
          return
        }
        if (rawPath === '/wallpapers') {
          await handleWallpapers(req, res)
          return
        }
        if (rawPath === '/content') {
          await handleContent(req, res)
          return
        }
        if (rawPath === '/saves') {
          await handleSaves(req, res)
          return
        }
        await handleLlmProxy(req, res, rawPath, defaultKey)
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [
      react(),
      tailwindcss(),
      apiPlugin(env.LLM_API_KEY ?? env.DEEPSEEK_API_KEY ?? ''),
    ],
    server: {
      // 启动脚本按这个端口探测；被占用时直接报错，避免 Vite 静默漂到 5174 而浏览器还开 5173。
      port: 5173,
      strictPort: true,
      watch: {
        ignored: ['**/content/**', '**/saves/**', '**/logs/**', '**/tmp/**'],
      },
    },
  }
})
