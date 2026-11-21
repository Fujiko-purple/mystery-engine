/**
 * 本地 /api 服务：dev server（vite.config.ts）与桌面客户端（electron/main.cjs）共用同一份实现。
 *
 * ⚠️ 本文件是纯 JS（Electron 主进程直接 require/import 它，不经过 tsc）；
 *    对外签名只由同目录的 api.d.mts 描述 —— 改导出（新增/改名/改参数）必须同步那份声明，
 *    否则 vite.config.ts 与 scripts/ 下的调用会静默失配。
 *
 * 为什么要抽出来：以前这些处理函数写死在 vite.config.ts 里，目录是模块顶层的常量
 * （fileURLToPath(new URL('./saves', import.meta.url))），打包成客户端后会把存档写进
 * 安装目录（Program Files 只读）→ 存不了档。现在目录一律由调用方注入：
 *   - dev：仓库根目录
 *   - 安装版：%APPDATA%\mystery-engine
 *   - portable：<exe 所在目录>\data
 *
 * 对外只暴露：
 *   createApiHandler({ savesDir, contentDir, logsDir, defaultLlmBase, defaultKey, reveal })
 *     -> (req, res, pathname) => Promise<void>   // pathname 是 /api 之后的子路径，如 '/health'
 *   createStaticHandler({ root }) -> (req, res) => Promise<void>   // 静态资源 + SPA 回退
 *
 * 这个模块不依赖 vite、不依赖 electron，任何 Node 进程都能直接用（测试也直接起它）。
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, normalize } from 'node:path'
import { spawn } from 'node:child_process'

export const DEFAULT_LLM_BASE = 'https://api.deepseek.com'

/** 只放行本机来源：dev 是 http://localhost:5173，客户端是 http://127.0.0.1:<port>。 */
export function isLocalOrigin(origin) {
  if (!origin) return true
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function json(res, status, value) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(value))
}

function text(res, status, value) {
  res.statusCode = status
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.end(value)
}

/** 同步小睡：原子写重试时用（这几毫秒不值得把整条链路改成异步）。 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function contentExtension(type) {
  if (type === 'constraint-packs') return '.json'
  if (type === 'prompt-active') return '.txt'
  return '.md'
}

function validContentId(id) {
  return /^[\p{L}\p{N}_\- ]{1,80}$/u.test(id)
}

export function createApiHandler(options = {}) {
  const { savesDir, contentDir, logsDir, reveal } = options
  if (!savesDir || !contentDir || !logsDir) {
    throw new Error('createApiHandler 需要 savesDir / contentDir / logsDir')
  }
  const llmBase = String(options.defaultLlmBase || DEFAULT_LLM_BASE).replace(/\/+$/, '')
  const defaultKey = String(options.defaultKey || '')

  const savesCasesDir = join(savesDir, 'cases')
  const wallpapersDir = join(savesDir, 'wallpapers')
  const promptsContentDir = join(contentDir, 'prompts')
  const packsContentDir = join(contentDir, 'constraint-packs')
  const promptsLogDir = join(logsDir, 'prompts')
  const gameLogFile = join(logsDir, 'latest-game.jsonl')
  const promptLogFile = join(promptsLogDir, 'latest.jsonl')
  const chatLogFile = join(promptsLogDir, 'chat.jsonl')
  const failedLogFile = join(promptsLogDir, 'failed.jsonl')
  const traceFile = join(logsDir, 'trace.jsonl')
  const turnsFile = join(logsDir, 'turns.jsonl')
  const flowFile = join(logsDir, 'flow.jsonl')

  /* ---------------- /api/log：日志追加（前端唯一的落盘日志通道） ---------------- */

  function ensureLogDirs() {
    mkdirSync(logsDir, { recursive: true })
    mkdirSync(promptsLogDir, { recursive: true })
  }

  function clearLogs() {
    ensureLogDirs()
    for (const file of [gameLogFile, promptLogFile, chatLogFile, traceFile, turnsFile, flowFile]) {
      writeFileSync(file, '', 'utf-8')
    }
  }

  function appendJson(file, entry) {
    ensureLogDirs()
    appendFileSync(file, JSON.stringify(entry) + '\n', 'utf-8')
  }

  async function handleLog(req, res) {
    const method = (req.method ?? 'GET').toUpperCase()
    if (method === 'GET') {
      try {
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(readFileSync(gameLogFile, 'utf-8'))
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
      const body = JSON.parse(await readBody(req))
      const action = String(body.action ?? '')
      if (action === 'clear') {
        clearLogs()
      } else if (action === 'append' && body.entry) {
        appendJson(gameLogFile, body.entry)
      } else if (action === 'append-prompt' && body.entry) {
        appendJson(promptLogFile, body.entry)
      } else if (action === 'append-chat' && body.entry) {
        appendJson(chatLogFile, body.entry)
      } else if (action === 'append-turn' && body.entry) {
        appendJson(turnsFile, body.entry)
      } else if (action === 'append-trace' && body.entry) {
        appendJson(traceFile, body.entry)
      } else if (action === 'append-flow' && body.entry) {
        appendJson(flowFile, body.entry)
      } else if (action === 'append-failed' && body.entry) {
        appendJson(failedLogFile, body.entry)
      } else {
        text(res, 400, '未知 action')
        return
      }
      res.end('OK')
    } catch (error) {
      text(res, 500, '写入失败: ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  /* ---------------- /api/content：提示词与约束包的读写 ---------------- */

  function typeDir(type, promptId) {
    if (type === 'prompts') return promptsContentDir
    if (type === 'constraint-packs') return packsContentDir
    if (type === 'prompt-versions' || type === 'prompt-active') {
      if (!validContentId(promptId)) return null
      return join(promptsContentDir, promptId)
    }
    if (type === 'prompt-folders') return promptsContentDir
    return null
  }

  function promptIdOf(raw) {
    return String(raw ?? '').trim()
  }

  async function handleContent(req, res) {
    const method = (req.method ?? 'GET').toUpperCase()
    const q = (key) => new URL(req.url ?? '', 'http://localhost').searchParams.get(key) ?? ''
    if (method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
        const type = String(body.type ?? q('type'))
        const promptId = promptIdOf(body.promptId ?? q('promptId') ?? '')
        const dir = typeDir(type, promptId)
        if (!dir) {
          text(res, 400, '未知内容类型或 promptId')
          return
        }
        mkdirSync(dir, { recursive: true })
        const id = String(body.id ?? '').trim()
        const value = String(body.content ?? '')
        if (type === 'prompt-versions' && id === 'active') {
          text(res, 400, 'active 是保留名')
          return
        }
        const activeWrite = type === 'prompt-active'
        if (!validContentId(activeWrite ? 'active' : id) || !value || value.length > 2_000_000) {
          text(res, 400, '非法内容')
          return
        }
        writeFileSync(join(dir, (activeWrite ? 'active' : id) + contentExtension(type)), value, 'utf-8')
        json(res, 200, { id, saved: true })
      } catch {
        text(res, 500, '内容保存失败')
      }
      return
    }
    const type = q('type')
    const promptId = promptIdOf(q('promptId'))
    const dir = typeDir(type, promptId)
    if (!dir) {
      text(res, 400, '未知内容类型或 promptId')
      return
    }
    mkdirSync(dir, { recursive: true })
    if (method === 'GET') {
      const id = q('id')
      if (id) {
        if (!validContentId(id)) {
          text(res, 400, '非法 id')
          return
        }
        try {
          const value = readFileSync(join(dir, id + contentExtension(type)), 'utf-8')
          json(res, 200, { id, content: value })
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
        const ext = contentExtension(type)
        const files = readdirSync(dir).filter((name) => name.endsWith(ext) && !name.startsWith('.'))
        json(res, 200, files.map((name) => ({ id: name.slice(0, -ext.length), updatedAt: statSync(join(dir, name)).mtime.toISOString() })))
      } catch {
        json(res, 200, [])
      }
      return
    }
    if (method === 'DELETE') {
      const id = q('id')
      if (!validContentId(id)) {
        text(res, 400, '非法 id')
        return
      }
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

  /* ---------------- /api/wallpapers：壁纸列表 / 上传 / 删除 ---------------- */

  async function handleWallpapers(req, res) {
    const method = (req.method ?? 'GET').toUpperCase()
    const q = (key) => new URL(req.url ?? '', 'http://localhost').searchParams.get(key) ?? ''
    if (method === 'GET') {
      const id = q('id')
      if (q('action') === 'image' && /^[a-z0-9-]+$/i.test(id)) {
        try {
          const buf = readFileSync(join(wallpapersDir, id + '.jpg'))
          json(res, 200, { exists: true, data: 'data:image/jpeg;base64,' + buf.toString('base64') })
        } catch {
          json(res, 200, { exists: false })
        }
        return
      }
      try {
        const files = readdirSync(wallpapersDir).filter((name) => name.endsWith('.jpg') && !name.includes('-thumb'))
        const list = files
          .map((name) => {
            try {
              const imageId = name.replace('.jpg', '')
              const thumb = readFileSync(join(wallpapersDir, imageId + '-thumb.jpg'))
              return {
                id: imageId,
                name: imageId,
                date: statSync(join(wallpapersDir, name)).mtime.toISOString(),
                thumb: 'data:image/jpeg;base64,' + thumb.toString('base64'),
              }
            } catch {
              return null
            }
          })
          .filter((item) => item !== null)
        json(res, 200, list)
      } catch {
        json(res, 200, [])
      }
      return
    }
    if (method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req))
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
        mkdirSync(wallpapersDir, { recursive: true })
        writeFileSync(join(wallpapersDir, id + '.jpg'), buf)
        const thumbMatch = thumb.match(/^data:image\/(png|jpe?g|webp);base64,(.+)$/i)
        if (thumbMatch) writeFileSync(join(wallpapersDir, id + '-thumb.jpg'), Buffer.from(thumbMatch[2], 'base64'))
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
          if (existsSync(join(wallpapersDir, id + '.jpg'))) rmSync(join(wallpapersDir, id + '.jpg'))
          if (existsSync(join(wallpapersDir, id + '-thumb.jpg'))) rmSync(join(wallpapersDir, id + '-thumb.jpg'))
        }
        res.end('OK')
      } catch {
        text(res, 500, '删除失败')
      }
      return
    }
    text(res, 405, '仅支持 GET/POST/DELETE')
  }

  /* ---------------- /api/{chat/completions, models, anthropic/*}：模型代理 ---------------- */

  async function handleLlmProxy(req, res, rawPath) {
    const allowed = rawPath === '/chat/completions' || rawPath === '/models' || rawPath.startsWith('/anthropic/')
    if (!allowed) {
      text(res, 404, '未知端点')
      return
    }
    try {
      const headerKey = String(req.headers['x-api-key'] ?? '').trim()
      const rawBase = String(req.headers['x-api-base'] ?? '').trim().replace(/\/+$/, '')
      const headerBase = /^https?:\/\//i.test(rawBase) ? rawBase : ''
      const apiBase = headerBase || llmBase
      const isDefaultEndpoint = /^https:\/\/api\.deepseek\.com(\/v1)?$/i.test(apiBase)
      const apiKey = headerKey || (isDefaultEndpoint ? defaultKey : '')
      const method = (req.method ?? 'POST').toUpperCase()
      const body = method === 'GET' ? '' : await readBody(req)
      let path = rawPath
      if (path.startsWith('/anthropic')) path = '/v1' + path.replace(/^\/anthropic/, '')
      const url = apiBase + path
      const headers = { 'Content-Type': 'application/json' }
      if (path.startsWith('/v1/')) {
        if (apiKey) headers['x-api-key'] = apiKey
        headers['anthropic-version'] = '2023-06-01'
      } else if (apiKey) {
        headers.Authorization = 'Bearer ' + apiKey
      }
      const started = Date.now()
      // 浏览器点「取消」/超时后连接会关闭；同时中止上游请求，避免后台继续烧 token。
      const clientClosed = new AbortController()
      const onClose = () => {
        if (!res.writableEnded) clientClosed.abort()
      }
      res.on('close', onClose)
      const upstream = await fetch(url, {
        method,
        headers,
        ...(body ? { body } : {}),
        signal: AbortSignal.any([clientClosed.signal, AbortSignal.timeout(900_000)]),
      })
      let model = '?'
      try {
        model = JSON.parse(body).model ?? '?'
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
  }

  /* ---------------- /api/saves：案件存档落成 saves/cases 下的本地文件 ---------------- */

  function savesRelPath(raw) {
    const value = String(raw ?? '').replace(/\\/g, '/').trim()
    if (!value || value.includes('..') || value.startsWith('/')) return null
    if (!/^[^\/\\:*?"<>|]+(\/[^\/\\:*?"<>|]+)*$/.test(value)) return null
    return value
  }

  function savesDirList(dir) {
    try {
      return readdirSync(dir, { withFileTypes: true }).filter((item) => item.isDirectory()).map((item) => item.name).sort()
    } catch {
      return []
    }
  }

  function savesFileList(dir) {
    try {
      return readdirSync(dir, { withFileTypes: true }).filter((item) => item.isFile()).map((item) => item.name).sort()
    } catch {
      return []
    }
  }

  /**
   * 原子写：先写 .tmp 再改名，避免断电/并发留下半截 JSON。
   * Windows 上杀软/索引器会短暂占用目标文件，rename 会抛 EIO(Win32 1175)；
   * 这里重试 3 次（20/50/120ms），仍失败才返回 false。
   */
  function savesWriteFile(rel, data) {
    const target = join(savesCasesDir, rel)
    const tmp = target + '.tmp'
    const delays = [0, 20, 50, 120]
    let lastError = null
    for (const delay of delays) {
      if (delay) sleepSync(delay)
      try {
        mkdirSync(join(target, '..'), { recursive: true })
        writeFileSync(tmp, data, 'utf-8')
        renameSync(tmp, target)
        return true
      } catch (error) {
        lastError = error
      }
    }
    try {
      rmSync(tmp, { force: true })
    } catch {
      /* ignore */
    }
    console.error('[saves] 写入失败 ' + rel + ': ' + (lastError instanceof Error ? lastError.message : String(lastError)))
    return false
  }

  function openInExplorer(target) {
    // 客户端里由 electron 注入 shell.showItemInFolder，不会弹控制台窗口。
    if (typeof reveal === 'function') {
      try {
        if (reveal(target) !== false) return ''
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    }
    const attempts = [
      () => {
        spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref()
      },
      () => {
        spawn('cmd.exe', ['/c', 'start', '', target], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
      },
    ]
    let lastError = ''
    for (const run of attempts) {
      try {
        run()
        return ''
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
      }
    }
    return lastError || '无法调用资源管理器'
  }

  async function handleSaves(req, res) {
    const url = new URL(req.url ?? '', 'http://localhost')
    if (req.method === 'GET') {
      const action = url.searchParams.get('action') ?? 'list'
      if (action === 'list') {
        const rel = savesRelPath(url.searchParams.get('path'))
        if (!rel) return json(res, 200, { dirs: savesDirList(savesCasesDir) })
        const dir = join(savesCasesDir, rel)
        return json(res, 200, { files: savesFileList(dir), dirs: savesDirList(dir) })
      }
      if (action === 'read') {
        const rel = savesRelPath(url.searchParams.get('path'))
        if (!rel) return json(res, 400, { error: '路径非法' })
        const file = join(savesCasesDir, rel)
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
      let body
      try {
        body = JSON.parse(raw || '{}')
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
          rmSync(join(savesCasesDir, rel), { force: true, recursive: true })
          return json(res, 200, { ok: true })
        } catch {
          return json(res, 200, { ok: false })
        }
      }
      if (action === 'reveal') {
        if (!rel) return json(res, 400, { error: '路径非法' })
        const target = join(savesCasesDir, rel)
        if (!existsSync(target)) return json(res, 200, { ok: false, error: '目录不存在' })
        const failure = openInExplorer(target)
        return failure ? json(res, 200, { ok: false, error: failure }) : json(res, 200, { ok: true })
      }
      return json(res, 400, { error: '未知 action' })
    }
    return json(res, 405, { error: '只支持 GET/POST' })
  }

  /* ---------------- 总入口 ---------------- */

  return async function apiHandler(req, res, pathname) {
    const origin = String(req.headers.origin ?? '')
    if (!isLocalOrigin(origin)) {
      text(res, 403, '跨源请求被拒绝')
      return
    }
    const sub = pathname || (req.url ?? '').split('?')[0]
    if (sub === '/health') {
      // 启动脚本用它确认这个端口上跑的是本游戏，而不是别的程序/别的项目。
      json(res, 200, { app: 'mystery-engine' })
      return
    }
    if (sub === '/log') return handleLog(req, res)
    if (sub === '/wallpapers') return handleWallpapers(req, res)
    if (sub === '/content') return handleContent(req, res)
    if (sub === '/saves') return handleSaves(req, res)
    return handleLlmProxy(req, res, sub)
  }
}

/* ------------------------------------------------------------------ */
/* 静态资源（客户端窗口用；dev 走 vite 自己的静态服务，不用这个）        */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

export function createStaticHandler(options = {}) {
  const root = String(options.root || '')
  if (!root) throw new Error('createStaticHandler 需要 root')
  const indexFile = join(root, 'index.html')

  function sendFile(res, file, status) {
    const ext = file.slice(file.lastIndexOf('.'))
    const body = readFileSync(file)
    res.statusCode = status ?? 200
    res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream')
    // assets 下是带哈希的文件名，可以长缓存；其余（index.html）每次校验。
    res.setHeader('Cache-Control', file.includes('assets') ? 'public, max-age=31536000, immutable' : 'no-cache')
    res.end(body)
  }

  return async function staticHandler(req, res) {
    const method = (req.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      text(res, 405, '只支持 GET')
      return
    }
    const rawPath = (req.url ?? '/').split('?')[0]
    let pathname = rawPath
    try {
      pathname = decodeURIComponent(rawPath)
    } catch {
      text(res, 400, '路径非法')
      return
    }
    const safe = normalize(pathname).replace(/^([/\\])+/, '')
    const target = join(root, safe)
    // 防目录穿越：解析后必须仍在 root 内
    if (target !== root && relative(root, target).startsWith('..')) {
      text(res, 403, '路径越界')
      return
    }
    if (safe && existsSync(target) && statSync(target).isFile()) {
      try {
        sendFile(res, target)
        return
      } catch {
        text(res, 500, '读取失败')
        return
      }
    }
    // SPA 回退：没有扩展名的路径（含 /）一律给 index.html
    if (!/\.[a-z0-9]+$/i.test(safe)) {
      try {
        sendFile(res, indexFile)
        return
      } catch {
        text(res, 500, '前端资源缺失（请先 npm run build）')
        return
      }
    }
    text(res, 404, '未找到')
  }
}
