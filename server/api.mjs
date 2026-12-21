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

/**
 * 模型代理的超时：空闲 16 分钟（比前端的 15 分钟略长，让前端先给出带原因的提示）+ 总时长 61 分钟。
 * 以前是从请求开始算的 900 秒总时长：模型还在持续输出也会被掐断。
 */
const PROXY_IDLE_MS = 16 * 60_000
const PROXY_TOTAL_MS = 61 * 60_000

/** 空闲计时：每收到一块上游数据就 touch() 续期。 */
function createIdleAbort(idleMs, totalMs) {
  const controller = new AbortController()
  let reason = ''
  const fire = (why) => {
    if (controller.signal.aborted) return
    reason = why
    controller.abort(new Error(why))
  }
  const armIdle = () => {
    const timer = setTimeout(() => fire('空闲超时：' + Math.round(idleMs / 60_000) + ' 分钟没有收到上游数据'), idleMs)
    timer.unref?.()
    return timer
  }
  let idleTimer = armIdle()
  const totalTimer = setTimeout(() => fire('超过总时长上限 ' + Math.round(totalMs / 60_000) + ' 分钟'), totalMs)
  totalTimer.unref?.()
  return {
    signal: controller.signal,
    reason: () => reason,
    touch() {
      if (controller.signal.aborted) return
      clearTimeout(idleTimer)
      idleTimer = armIdle()
    },
    dispose() {
      clearTimeout(idleTimer)
      clearTimeout(totalTimer)
    },
  }
}

/**
 * Node 全局 fetch（undici）默认 headersTimeout / bodyTimeout 都是 300 秒：模型思考超过 5 分钟不吐字节、
 * 或非流式长生成要等全部写完才有响应头时，会在中途被掐断（报 fetch failed / terminated）。
 * 能加载到 undici 包时改用它的 fetch + 不设这两个超时的 Agent，统一由上面的空闲超时管理；
 * 加载不到（打包后的客户端没带这个包）就退回全局 fetch（前端已改成流式，Anthropic 也流式，影响只剩「上游 5 分钟一个字节都不发」）。
 */
let longFetchPromise = null
function loadLongFetch() {
  if (!longFetchPromise) {
    longFetchPromise = import('undici')
      .then((mod) => {
        if (typeof mod.fetch !== 'function' || typeof mod.Agent !== 'function') throw new Error('undici 不可用')
        const dispatcher = new mod.Agent({ headersTimeout: 0, bodyTimeout: 0 })
        return (url, init) => mod.fetch(url, { ...init, dispatcher })
      })
      .catch(() => (url, init) => fetch(url, init))
  }
  return longFetchPromise
}

/** undici 的错误永远是「fetch failed」，真正原因在 cause 里（ENOTFOUND / ECONNREFUSED / 证书 / 超时…）：一起带出来。 */
function describeFetchError(error) {
  const message = error instanceof Error ? error.message : String(error)
  const cause = error && typeof error === 'object' ? error.cause : undefined
  const code = cause && typeof cause === 'object' ? String(cause.code || '') : ''
  const causeMessage = cause instanceof Error ? cause.message : cause ? String(cause) : ''
  const parts = [message]
  if (code && !message.includes(code)) parts.push(code)
  if (causeMessage && !parts.some((part) => part.includes(causeMessage))) parts.push(causeMessage)
  return parts.filter(Boolean).join(' · ')
}

/** 语法上是否为本机来源（localhost / 127.0.0.1 / [::1]）。仅作工具函数；接口鉴权还会校验 Host 与精确同源。 */
export function isLocalOrigin(origin) {
  if (!origin) return true
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)
}

/** Host 头只接受本机回环主机名（可带端口）：阻断 DNS rebinding 把外部域名解析到 127.0.0.1。 */
export function isLocalHostHeader(host) {
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(String(host ?? '').trim())
}

/** 浏览器带 Origin 时必须与本次请求的 Host 完全同源（含协议与端口），不能是任意 localhost 端口。 */
export function isSameOriginRequest(origin, host) {
  try {
    const parsed = new URL(String(origin))
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const expected = new URL('http://' + String(host ?? '').trim()).origin.toLowerCase()
    return parsed.origin.toLowerCase() === expected
  } catch {
    return false
  }
}

const MB = 1024 * 1024
export class BodyTooLargeError extends Error {
  constructor(limit) {
    super('请求体超过上限（' + Math.round(limit / MB) + 'MB）')
    this.name = 'BodyTooLargeError'
    this.code = 'BODY_TOO_LARGE'
  }
}

/** 全局限长读取：Content-Length 快速拒绝 + 流式累计，绝不能等整个 body 读完才检查。 */
function readBody(req, maxBytes = 64 * MB) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers?.['content-length'])
    // 声明已超限：不缓存任何字节，只把入站流排空后返回 413（立刻断连会让正常上传的客户端只看到 ECONNRESET）。
    let tooLarge = Number.isFinite(declared) && declared > maxBytes
    const hardBytes = maxBytes * 4
    const chunks = []
    let total = 0
    let settled = false
    const cleanup = () => {
      req.removeListener('data', onData)
      req.removeListener('end', onEnd)
      req.removeListener('error', onError)
    }
    const onData = (chunk) => {
      if (settled) return
      total += chunk.length
      if (tooLarge || total > maxBytes) {
        tooLarge = true
        chunks.length = 0
        // 远超上限（4 倍）仍不结束的恶意流：及时断开，避免无限占用连接与带宽。
        if (total > hardBytes) {
          settled = true
          cleanup()
          req.pause?.()
          reject(new BodyTooLargeError(maxBytes))
        }
        return
      }
      chunks.push(chunk)
    }
    const onEnd = () => {
      if (settled) return
      settled = true
      cleanup()
      if (tooLarge) reject(new BodyTooLargeError(maxBytes))
      else resolve(Buffer.concat(chunks).toString('utf8'))
    }
    const onError = (error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
  })
}

function sendBodyTooLarge(req, res) {
  res.setHeader('Connection', 'close')
  json(res, 413, { error: '请求体过大' })
  // 连接已要求关闭：把剩余入站数据丢弃，不留在内存里，也不让套接字半开。
  req.resume?.()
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

/**
 * Windows 保留设备名：CON.md / NUL.md 这类文件在部分 Windows 上会被当成设备，
 * 「保存成功」但文件根本不存在（列表里也看不到）。一律拒绝，提示换个名字。
 */
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i

function validContentId(id) {
  return /^[\p{L}\p{N}_\- ]{1,80}$/u.test(id) && !WINDOWS_RESERVED_NAME.test(String(id).trim())
}

/**
 * /api/saves 的路径规则（纯函数，前端 caseFolderOf 的测试也用它核对）：
 * 只允许相对路径，不允许 `..`、盘符、Windows 文件名非法字符。合法返回规范化后的路径，否则 null。
 */
export function normalizeSavesRelPath(raw) {
  const value = String(raw ?? '').replace(/\\/g, '/').trim()
  if (!value || value.includes('..') || value.startsWith('/')) return null
  if (!/^[^\/\\:*?"<>|]+(\/[^\/\\:*?"<>|]+)*$/.test(value)) return null
  // 拒绝 "."、尾随点/空格（Windows 会去掉它们，"foo." 与 "foo" 指向同一目录）。
  // 否则 path 为 "." 时 join(savesCasesDir, '.') 就是整个案件根目录，delete 会清空全部存档。
  for (const segment of value.split('/')) {
    if (!segment || segment === '.' || /[ .]$/.test(segment)) return null
  }
  return value
}

/**
 * 原子写：先写 .tmp 再改名，避免断电/并发留下半截文件。
 * Windows 上杀软/索引器会短暂占用目标文件，rename 会抛 EIO(Win32 1175)；
 * 这里重试 3 次（20/50/120ms），仍失败返回最后一次的错误（成功返回 null）。
 */
function writeFileAtomic(target, data) {
  const tmp = target + '.tmp'
  const delays = [0, 20, 50, 120]
  let lastError = null
  for (const delay of delays) {
    if (delay) sleepSync(delay)
    try {
      mkdirSync(join(target, '..'), { recursive: true })
      writeFileSync(tmp, data, 'utf-8')
      renameSync(tmp, target)
      return null
    } catch (error) {
      lastError = error
    }
  }
  try {
    rmSync(tmp, { force: true })
  } catch {
    /* ignore */
  }
  return lastError instanceof Error ? lastError : new Error(String(lastError ?? '写入失败'))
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
      const parsed = JSON.parse(await readBody(req, 8 * MB))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        text(res, 400, '请求体必须是 JSON 对象')
        return
      }
      const body = parsed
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
      if (error instanceof BodyTooLargeError) { sendBodyTooLarge(req, res); return }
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
        const parsed = JSON.parse(await readBody(req, 16 * MB))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          text(res, 400, '请求体必须是 JSON 对象')
          return
        }
        const body = parsed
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
        if (!activeWrite && WINDOWS_RESERVED_NAME.test(id)) {
          text(res, 400, '名字不能用 Windows 保留名（CON / NUL / AUX / COM1 这类），请换一个')
          return
        }
        if (!validContentId(activeWrite ? 'active' : id) || !value || value.length > 2_000_000) {
          text(res, 400, '非法内容')
          return
        }
        // 与存档一样走原子写：写到一半被打断不会留下半截提示词
        const failure = writeFileAtomic(join(dir, (activeWrite ? 'active' : id) + contentExtension(type)), value)
        if (failure) {
          text(res, 500, '内容保存失败：' + failure.message)
          return
        }
        json(res, 200, { id, saved: true })
      } catch (error) {
        if (error instanceof BodyTooLargeError) { sendBodyTooLarge(req, res); return }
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
        const parsed = JSON.parse(await readBody(req, 20 * MB))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          text(res, 400, '请求体必须是 JSON 对象')
          return
        }
        const body = parsed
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
        if (thumbMatch) {
          const thumbBuf = Buffer.from(thumbMatch[2], 'base64')
          if (thumbBuf.length > 5 * 1024 * 1024) {
            // 主图已写：缩略图超限时一并删掉，避免留下没有缩略图的半套壁纸。
            try { rmSync(join(wallpapersDir, id + '.jpg'), { force: true }) } catch { /* ignore */ }
            text(res, 413, '缩略图过大(上限 5MB)')
            return
          }
          writeFileSync(join(wallpapersDir, id + '-thumb.jpg'), thumbBuf)
        }
        json(res, 200, { id })
      } catch (error) {
        if (error instanceof BodyTooLargeError) { sendBodyTooLarge(req, res); return }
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
    let idle = null
    try {
      // 玩家粘贴了「Bearer sk-…」时不要拼成「Bearer Bearer …」
      const headerKey = String(req.headers['x-api-key'] ?? '').trim().replace(/^bearer\s+/i, '').trim()
      const rawBase = String(req.headers['x-api-base'] ?? '').trim().replace(/\/+$/, '')
      const headerBase = /^https?:\/\//i.test(rawBase) ? rawBase : ''
      const apiBase = headerBase || llmBase
      const isDefaultEndpoint = /^https:\/\/api\.deepseek\.com(\/v1)?$/i.test(apiBase)
      const apiKey = headerKey || (isDefaultEndpoint ? defaultKey : '')
      const method = (req.method ?? 'POST').toUpperCase()
      const body = method === 'GET' ? '' : await readBody(req, 64 * MB)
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
      idle = createIdleAbort(PROXY_IDLE_MS, PROXY_TOTAL_MS)
      const longFetch = await loadLongFetch()
      const upstream = await longFetch(url, {
        method,
        headers,
        ...(body ? { body } : {}),
        signal: AbortSignal.any([clientClosed.signal, idle.signal]),
      })
      idle.touch()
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
          idle.touch()
          res.write(Buffer.from(value))
        }
      }
      res.end()
      console.log('[llm-proxy] ' + method + ' ' + path + ' model=' + model + ' -> ' + upstream.status + ' (' + (Date.now() - started) + 'ms)')
    } catch (error) {
      if (error instanceof BodyTooLargeError) { sendBodyTooLarge(req, res); return }
      const message = (idle && idle.reason()) || describeFetchError(error)
      console.error('[llm-proxy] 转发异常: ' + message)
      if (res.destroyed) return
      if (res.headersSent) {
        // 头已经发出、上游中途断开：绝不能 res.end()——浏览器会读到正常的结束块，把半截结果当成功。
        // SSE 先补一条 error 事件（前端按流内错误显示原因），再销毁连接；其它类型直接销毁（前端读流时报连接中断）。
        const kill = () => {
          if (!res.destroyed) res.destroy()
        }
        let isSse = false
        try {
          isSse = /event-stream/i.test(String(res.getHeader('Content-Type') ?? ''))
        } catch {
          isSse = false
        }
        if (isSse && !res.writableEnded) {
          const payload = 'data: ' + JSON.stringify({ error: { message: '与模型服务的连接中途断开（' + message + '），结果不完整' } }) + '\n\n'
          try {
            res.write(payload, kill)
          } catch {
            kill()
          }
          setTimeout(kill, 1000).unref?.()
        } else {
          kill()
        }
        return
      }
      json(res, 502, { error: { message: '代理转发失败: ' + message } })
    } finally {
      if (idle) idle.dispose()
    }
  }

  /* ---------------- /api/saves：案件存档落成 saves/cases 下的本地文件 ---------------- */

  function savesRelPath(raw) {
    return normalizeSavesRelPath(raw)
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

  /** 原子写一个存档文件（重试见 writeFileAtomic）；失败返回 false 并打日志。 */
  function savesWriteFile(rel, data) {
    const failure = writeFileAtomic(join(savesCasesDir, rel), data)
    if (!failure) return true
    console.error('[saves] 写入失败 ' + rel + ': ' + failure.message)
    return false
  }

  /**
   * case.json 的修订号：写在信封的第二个键（`{"kind":"mystery-engine-case","revision":N,…`），
   * 只看文件开头即可，不用整份解析。老存档没有这个键，按 0 算。
   * 返回 null = 文件不存在；读不出来时抛错（调用方按写入失败处理，不冒险覆盖）。
   */
  function savesReadRevision(rel) {
    const file = join(savesCasesDir, rel)
    if (!existsSync(file)) return null
    const head = readFileSync(file, 'utf-8').slice(0, 200)
    const match = head.match(/^\{"kind":"mystery-engine-case","revision":(\d+),/)
    return match ? Number(match[1]) : 0
  }

  /**
   * 整个案件目录改名（journals/ 跟着一起走）。目标已存在就拒绝，绝不合并两个目录。
   * Windows 只改大小写时两个名字指向同一个目录：先改成临时名再改成目标名。
   */
  function savesRenameDir(from, to) {
    if (from === to) return { ok: true, moved: false }
    const source = join(savesCasesDir, from)
    const target = join(savesCasesDir, to)
    // 还没写过盘的新案件：没有可搬的目录，直接算成功
    if (!existsSync(source)) return { ok: true, moved: false }
    const caseOnly = from.toLowerCase() === to.toLowerCase()
    if (!caseOnly && existsSync(target)) return { ok: false, error: '目标目录已存在：' + to }
    const delays = [0, 50, 150, 400]
    let lastError = null
    for (const delay of delays) {
      if (delay) sleepSync(delay)
      try {
        if (caseOnly) {
          const temp = join(savesCasesDir, from + '.renaming-' + Date.now().toString(36))
          renameSync(source, temp)
          try {
            renameSync(temp, target)
          } catch (error) {
            try {
              renameSync(temp, source)
            } catch {
              /* 回滚失败：临时目录仍在 saves/cases 下，启动时照样能读到 */
            }
            throw error
          }
        } else {
          renameSync(source, target)
        }
        return { ok: true, moved: true }
      } catch (error) {
        lastError = error
      }
    }
    const message = lastError instanceof Error ? lastError.message : String(lastError)
    console.error('[saves] 目录改名失败 ' + from + ' -> ' + to + ': ' + message)
    return { ok: false, error: '目录改名失败（可能有文件正被占用）：' + message }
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
      const raw = await readBody(req, 64 * MB)
      let body
      try {
        body = JSON.parse(raw || '{}')
      } catch {
        return json(res, 400, { error: '请求体不是 JSON' })
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json(res, 400, { error: '请求体必须是 JSON 对象' })
      }
      const action = String(body.action ?? 'write')
      const rel = savesRelPath(body.path)
      if (action === 'write') {
        if (!rel || typeof body.data !== 'string') return json(res, 400, { error: '路径或内容非法' })
        // 带 expectedRevision 的写入（case.json）：磁盘上的修订号对不上 = 别的窗口/进程写过，
        // 拒绝覆盖并告诉前端，避免两个窗口互相把对方的进度冲掉。
        if (typeof body.expectedRevision === 'number') {
          let current
          try {
            current = savesReadRevision(rel)
          } catch (error) {
            console.error('[saves] 读取修订号失败 ' + rel + ': ' + (error instanceof Error ? error.message : String(error)))
            return json(res, 200, { ok: false })
          }
          const expected = body.expectedRevision
          const conflict = current === null ? expected > 0 : current !== expected
          if (conflict) return json(res, 200, { ok: false, conflict: true, revision: current })
        }
        return json(res, 200, { ok: savesWriteFile(rel, body.data) })
      }
      if (action === 'rename') {
        const to = savesRelPath(body.to)
        if (!rel || !to || rel.includes('/') || to.includes('/')) return json(res, 400, { error: '路径非法' })
        return json(res, 200, savesRenameDir(rel, to))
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
    try {
      // 第一道门：Host 必须是本机回环地址。阻断 DNS rebinding 把外部域名解析到 127.0.0.1 后同源读数据。
      const host = String(req.headers.host ?? '').trim()
      if (!isLocalHostHeader(host)) {
        text(res, 403, '仅允许本机地址访问')
        return
      }
      // 第二道门：浏览器标注跨站/同站其他端口的请求一律拒绝（含无 Origin 的 no-cors GET）。
      const fetchSite = String(req.headers['sec-fetch-site'] ?? '').trim().toLowerCase()
      if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
        text(res, 403, '跨站请求被拒绝')
        return
      }
      // 第三道门：带 Origin 必须与本服务协议+主机+端口完全相同；写入类请求不允许缺省 Origin（防 CSRF）。
      const origin = String(req.headers.origin ?? '').trim()
      const method = String(req.method ?? 'GET').toUpperCase()
      if (origin) {
        if (!isSameOriginRequest(origin, host)) {
          text(res, 403, '跨源请求被拒绝')
          return
        }
      } else if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
        text(res, 403, '写入请求必须来自同源页面')
        return
      }
      const sub = pathname || (req.url ?? '').split('?')[0]
      if (sub === '/health') {
        // 启动脚本用它确认这个端口上跑的是本游戏，而不是别的程序/别的项目。
        json(res, 200, { app: 'mystery-engine' })
        return
      }
      if (sub === '/log') return await handleLog(req, res)
      if (sub === '/wallpapers') return await handleWallpapers(req, res)
      if (sub === '/content') return await handleContent(req, res)
      if (sub === '/saves') return await handleSaves(req, res)
      return await handleLlmProxy(req, res, sub)
    } catch (error) {
      // 任何未捕获异常都必须落成响应（dev 的 Vite 包装不接 Promise 拒绝；未处理拒绝会直接杀进程）。
      if (res.headersSent) {
        if (!res.writableEnded) res.destroy()
        return
      }
      if (error instanceof BodyTooLargeError) { sendBodyTooLarge(req, res); return }
      console.error('[api] 未处理异常: ' + (error instanceof Error ? error.stack || error.message : String(error)))
      json(res, 500, { error: '本地服务内部错误' })
    }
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
