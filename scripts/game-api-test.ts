/**
 * server/api.mjs 冒烟测试。
 *
 * 为什么要有：这些处理函数原来住在 vite.config.ts 里（一行测试都没有），
 * 现在被 dev server 和桌面客户端共用，改坏一个就会同时坏两边。
 * 重点覆盖三件事：目录必须由调用方注入（不是模块常量）、路径校验、静态服务不越界。
 */

import { createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiHandler, createStaticHandler, isLocalHostHeader, isLocalOrigin, normalizeSavesRelPath } from '../server/api.mjs'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    pass++
    console.log('  ✅ ' + name)
  } else {
    fail++
    console.log('  ❌ ' + name + (detail ? '：' + detail : ''))
  }
}

const work = mkdtempSync(join(tmpdir(), 'mystery-api-'))
const savesDir = join(work, 'saves')
const contentDir = join(work, 'content')
const logsDir = join(work, 'logs')
const distDir = join(work, 'dist')
mkdirSync(join(contentDir, 'prompts', 'engine-skeleton'), { recursive: true })
writeFileSync(join(contentDir, 'prompts', 'engine-skeleton', 'default.md'), '# 默认骨架\n', 'utf-8')
mkdirSync(join(distDir, 'assets'), { recursive: true })
writeFileSync(join(distDir, 'index.html'), '<!doctype html><div id="root"></div>', 'utf-8')
writeFileSync(join(distDir, 'assets', 'app.js'), 'console.log(1)', 'utf-8')

async function main() {
  const api = createApiHandler({ savesDir, contentDir, logsDir, defaultKey: 'test-key' })
  const serveStatic = createStaticHandler({ root: distDir })
  const server = createServer((req, res) => {
    const raw = req.url || '/'
    if (raw.startsWith('/api/')) {
      void api(req, res, raw.split('?')[0].slice('/api'.length))
      return
    }
    void serveStatic(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port

  async function req(path: string, init?: RequestInit) {
    const response = await fetch(base + path, init)
    const raw = await response.text()
    let body: unknown = null
    try {
      body = JSON.parse(raw)
    } catch {
      body = raw
    }
    return { status: response.status, body: body as Record<string, never> | unknown, raw, headers: response.headers }
  }
  // 写入类请求模拟浏览器同源 fetch：带与本次 Host 精确一致的 Origin。
  const post = (path: string, value: unknown) =>
    req(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(value) })
  const q = (value: string) => encodeURIComponent(value)

  console.log('\n=== 1. 健康检查与来源校验 ===')
  const health = await req('/api/health')
  check('health 返回 app 标识', (health.body as { app?: string } | null)?.app === 'mystery-engine', health.raw)
  const crossOrigin = await req('/api/health', { headers: { Origin: 'http://evil.example.com' } })
  check('跨源请求被拒绝', crossOrigin.status === 403, String(crossOrigin.status))
  const sameOrigin = await req('/api/health', { headers: { Origin: base } })
  check('与 Host 精确同源的请求放行', sameOrigin.status === 200, String(sameOrigin.status))
  const otherLocal = await req('/api/health', { headers: { Origin: 'http://127.0.0.1:5173' } })
  check('其它 localhost 端口的网页来源不再放行', otherLocal.status === 403, String(otherLocal.status))
  const crossSiteGet = await req('/api/health', { headers: { 'Sec-Fetch-Site': 'cross-site' } })
  check('浏览器标注跨站的 GET 被拒绝（防 no-cors 读取/副作用）', crossSiteGet.status === 403, String(crossSiteGet.status))
  const noOriginPost = await req('/api/saves', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"list"}' })
  check('缺省 Origin 的写入请求被拒绝（防 CSRF）', noOriginPost.status === 403, String(noOriginPost.status))
  check('缺省 Origin 的 GET 仍可用于命令行/健康检查', (await req('/api/health')).status === 200)
  const evilHost = await new Promise<{ status: number; raw: string }>((resolve, reject) => {
    const target = new URL(base)
    const r = httpRequest({ hostname: target.hostname, port: target.port, path: '/api/health', method: 'GET', headers: { Host: 'rebind.evil.example:' + target.port } }, (res) => {
      let raw = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { raw += chunk })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, raw }))
    })
    r.on('error', reject)
    r.end()
  })
  check('伪造 Host（DNS rebinding）被拒绝', evilHost.status === 403, String(evilHost.status))
  check('Host 校验只认回环主机名', isLocalHostHeader('localhost:5173') && isLocalHostHeader('127.0.0.1:65000') && isLocalHostHeader('[::1]:5173') && !isLocalHostHeader('evil.example:5173') && !isLocalHostHeader('127.0.0.1.evil.example'))
  check(
    'isLocalOrigin 认 localhost / 127.0.0.1 / [::1]',
    isLocalOrigin('http://localhost:5173') && isLocalOrigin('http://127.0.0.1:65000') && isLocalOrigin('http://[::1]:5173'),
  )
  check('isLocalOrigin 拒外部域', !isLocalOrigin('https://api.deepseek.com'))
  let threw = false
  try {
    createApiHandler({} as never)
  } catch {
    threw = true
  }
  check('缺目录参数时明确报错（不再有模块常量兜底）', threw)

  console.log('\n=== 1.2 对外导出与调用方依赖的选项名（对应 server/api.d.mts）===')
  check('导出 createApiHandler', typeof createApiHandler === 'function')
  check('导出 createStaticHandler', typeof createStaticHandler === 'function')
  check('导出 isLocalOrigin', typeof isLocalOrigin === 'function')
  // vite.config.ts 只传 4 个键，electron/main.cjs 会多传 defaultLlmBase/defaultKey/reveal；
  // 这里把"全量选项"跑一遍，防止哪天改了选项名而调用方没跟着改。
  const fullOptions = createApiHandler({
    savesDir,
    contentDir,
    logsDir,
    defaultLlmBase: 'https://example.com',
    defaultKey: 'k',
    reveal: () => true,
  })
  check('全量选项（defaultLlmBase/defaultKey/reveal）可构造', typeof fullOptions === 'function')

  console.log('\n=== 2. /api/saves：文件就是权威 ===')
  const written = await post('/api/saves', { action: 'write', path: '一声入水-abc123/case.json', data: '{"id":"c1"}' })
  check('写入案件文件', (written.body as { ok?: boolean } | null)?.ok === true, written.raw)
  check('文件落在注入的 saves 目录', existsSync(join(savesDir, 'cases', '一声入水-abc123', 'case.json')))
  check(
    '写入内容与请求一致',
    readFileSync(join(savesDir, 'cases', '一声入水-abc123', 'case.json'), 'utf-8') === '{"id":"c1"}',
  )
  const readBack = await req('/api/saves?action=read&path=' + q('一声入水-abc123/case.json'))
  check(
    '按路径读回',
    (readBack.body as { exists?: boolean; data?: string } | null)?.data === '{"id":"c1"}',
    readBack.raw,
  )
  const dirs = await req('/api/saves?action=list')
  check(
    '顶层列表含新案件',
    ((dirs.body as { dirs?: string[] } | null)?.dirs ?? []).includes('一声入水-abc123'),
    dirs.raw,
  )
  const files = await req('/api/saves?action=list&path=' + q('一声入水-abc123'))
  check(
    '目录列表含 case.json',
    ((files.body as { files?: string[] } | null)?.files ?? []).includes('case.json'),
    files.raw,
  )
  const escape = await post('/api/saves', { action: 'write', path: '../escape.json', data: 'x' })
  check('拒绝 ../ 越界路径', escape.status === 400, String(escape.status))
  const absolute = await post('/api/saves', { action: 'write', path: '/tmp/x.json', data: 'x' })
  check('拒绝绝对路径', absolute.status === 400, String(absolute.status))
  const drive = await post('/api/saves', { action: 'write', path: 'C:/x.json', data: 'x' })
  check('拒绝带盘符路径', drive.status === 400, String(drive.status))
  // 安全回归："." 曾被当成合法相对路径，delete 时 join(casesRoot,'.') 等于整个案件根目录。
  const seedKeep = await post('/api/saves', { action: 'write', path: '保留案-keep/case.json', data: '{"keep":true}' })
  check('安全回归前先写入一个保留案件', (seedKeep.body as { ok?: boolean } | null)?.ok === true, seedKeep.raw)
  for (const badPath of ['.', './.', 'foo/.', '保留案-keep/.', '保留案-keep.']) {
    const badDelete = await post('/api/saves', { action: 'delete', path: badPath })
    const badWrite = await post('/api/saves', { action: 'write', path: badPath, data: 'x' })
    check('拒绝点段/尾随点路径：' + JSON.stringify(badPath), badDelete.status === 400 && badWrite.status === 400 && existsSync(join(savesDir, 'cases', '保留案-keep', 'case.json')), badDelete.raw + ' / ' + badWrite.raw)
  }
  check('normalizeSavesRelPath 拒绝 . / ./. / 尾随点', normalizeSavesRelPath('.') === null && normalizeSavesRelPath('./.') === null && normalizeSavesRelPath('foo/.') === null && normalizeSavesRelPath('foo.') === null)
  const nullJson = await post('/api/saves', null)
  check('JSON null 请求体返回 400 而不是打崩进程', nullJson.status === 400, String(nullJson.status))
  const arrayJson = await post('/api/saves', [])
  check('JSON 数组请求体返回 400', arrayJson.status === 400, String(arrayJson.status))
  check('坏请求后服务仍存活', (await req('/api/health')).status === 200)
  const hugeLog = await post('/api/log', { action: 'append-turn', entry: { blob: 'x'.repeat(9 * 1024 * 1024) } })
  check('超限请求体返回 413（不会无限读入内存）', hugeLog.status === 413, String(hugeLog.status))
  check('超限请求后服务仍存活', (await req('/api/health')).status === 200)
  const tinyPng = 'data:image/png;base64,' + Buffer.from('tiny').toString('base64')
  const hugeThumb = 'data:image/png;base64,' + Buffer.alloc(5 * 1024 * 1024 + 1024).toString('base64')
  const badThumb = await post('/api/wallpapers', { data: tinyPng, thumb: hugeThumb })
  check('壁纸缩略图超 5MB 返回 413 且不留下半套文件', badThumb.status === 413 && (!existsSync(join(savesDir, 'wallpapers')) || readdirSync(join(savesDir, 'wallpapers')).length === 0), String(badThumb.status) + ' ' + badThumb.raw)
  const deleted = await post('/api/saves', { action: 'delete', path: '一声入水-abc123' })
  check(
    '删除案件目录',
    (deleted.body as { ok?: boolean } | null)?.ok === true && !existsSync(join(savesDir, 'cases', '一声入水-abc123')),
    deleted.raw,
  )

  console.log('\n=== 2b. /api/saves：修订号校验与整目录改名 ===')
  const caseHead = (revision: number) => '{"kind":"mystery-engine-case","revision":' + revision + ',"x":1}'
  const casePath = join(savesDir, 'cases', '改名案-abc', 'case.json')
  const firstWrite = await post('/api/saves', { action: 'write', path: '改名案-abc/case.json', data: caseHead(1), expectedRevision: 0 })
  check('新案件 expectedRevision=0 可写', (firstWrite.body as { ok?: boolean } | null)?.ok === true, firstWrite.raw)
  const staleWrite = await post('/api/saves', { action: 'write', path: '改名案-abc/case.json', data: caseHead(1), expectedRevision: 0 })
  check(
    '修订号对不上（别的窗口写过）：拒绝覆盖并标明冲突',
    (staleWrite.body as { ok?: boolean; conflict?: boolean } | null)?.conflict === true && readFileSync(casePath, 'utf-8') === caseHead(1),
    staleWrite.raw,
  )
  const nextWrite = await post('/api/saves', { action: 'write', path: '改名案-abc/case.json', data: caseHead(2), expectedRevision: 1 })
  check(
    '修订号对得上：正常写入',
    (nextWrite.body as { ok?: boolean } | null)?.ok === true && readFileSync(casePath, 'utf-8') === caseHead(2),
    nextWrite.raw,
  )
  const goneWrite = await post('/api/saves', { action: 'write', path: '不存在的案-abc/case.json', data: caseHead(4), expectedRevision: 3 })
  check('目录已被别处删除/改名时也按冲突处理（不悄悄重建）', (goneWrite.body as { conflict?: boolean } | null)?.conflict === true, goneWrite.raw)

  await post('/api/saves', { action: 'write', path: '改名案-abc/journals/run-1.json', data: '{"version":1}' })
  const renamedDir = await post('/api/saves', { action: 'rename', path: '改名案-abc', to: '新名字-abc' })
  check(
    '整目录改名：运行记录跟着走，旧目录不在了',
    (renamedDir.body as { ok?: boolean } | null)?.ok === true
      && existsSync(join(savesDir, 'cases', '新名字-abc', 'journals', 'run-1.json'))
      && !existsSync(join(savesDir, 'cases', '改名案-abc')),
    renamedDir.raw,
  )
  await post('/api/saves', { action: 'write', path: '占位-abc/case.json', data: '{}' })
  const occupied = await post('/api/saves', { action: 'rename', path: '新名字-abc', to: '占位-abc' })
  check(
    '目标目录已存在：拒绝，不合并两个目录',
    (occupied.body as { ok?: boolean } | null)?.ok === false && existsSync(join(savesDir, 'cases', '新名字-abc', 'case.json')),
    occupied.raw,
  )
  const caseOnly = await post('/api/saves', { action: 'rename', path: '新名字-abc', to: '新名字-ABC' })
  check(
    '只改英文大小写也能改名（Windows 上两个名字是同一个目录）',
    (caseOnly.body as { ok?: boolean } | null)?.ok === true && readdirSync(join(savesDir, 'cases')).includes('新名字-ABC'),
    caseOnly.raw,
  )
  const nestedRename = await post('/api/saves', { action: 'rename', path: '新名字-ABC/journals', to: 'x' })
  check('改名只接受顶层案件目录', nestedRename.status === 400, String(nestedRename.status))
  const dotted = await post('/api/saves', { action: 'write', path: 'a..b-abc/case.json', data: '{}' })
  check('含 .. 的路径仍被拒绝（前端目录名不会再产生它）', dotted.status === 400, String(dotted.status))
  check(
    'normalizeSavesRelPath 与接口规则一致',
    normalizeSavesRelPath('a..b/case.json') === null
      && normalizeSavesRelPath('一声入水-abc/case.json') === '一声入水-abc/case.json'
      && normalizeSavesRelPath('a\\b.json') === 'a/b.json',
  )

  console.log('\n=== 3. /api/content：提示词版本与 active 指针 ===')
  const defaultVersion = await req('/api/content?type=prompt-versions&promptId=engine-skeleton&id=default')
  check(
    '读取默认版本',
    (defaultVersion.body as { content?: string } | null)?.content === '# 默认骨架\n',
    defaultVersion.raw,
  )
  const savedVersion = await post('/api/content', {
    type: 'prompt-versions',
    promptId: 'engine-skeleton',
    id: '我的版本',
    content: '# 自定义\n',
  })
  check('新建版本', (savedVersion.body as { saved?: boolean } | null)?.saved === true, savedVersion.raw)
  check('版本文件落在注入的 content 目录', existsSync(join(contentDir, 'prompts', 'engine-skeleton', '我的版本.md')))
  const emojiName = await post('/api/content', {
    type: 'prompt-versions',
    promptId: 'engine-skeleton',
    id: '去掉💬图标',
    content: 'x',
  })
  check('拒绝含表情的版本名', emojiName.status === 400, String(emojiName.status))
  const reservedName = await post('/api/content', {
    type: 'prompt-versions',
    promptId: 'engine-skeleton',
    id: 'active',
    content: 'x',
  })
  check('active 是保留名', reservedName.status === 400, String(reservedName.status))
  const deviceName = await post('/api/content', {
    type: 'prompt-versions',
    promptId: 'engine-skeleton',
    id: 'CON',
    content: 'x',
  })
  check('拒绝 Windows 保留设备名（CON / NUL 这类）', deviceName.status === 400 && deviceName.raw.includes('保留名'), deviceName.raw)
  const active = await post('/api/content', { type: 'prompt-active', promptId: 'engine-skeleton', content: '我的版本' })
  check(
    '写 active 指针',
    active.status === 200 &&
      readFileSync(join(contentDir, 'prompts', 'engine-skeleton', 'active.txt'), 'utf-8') === '我的版本',
    active.raw,
  )
  const versionList = await req('/api/content?type=prompt-versions&promptId=engine-skeleton')
  check(
    '版本列表含新版本',
    ((versionList.body as Array<{ id: string }> | null) ?? []).some((item) => item.id === '我的版本'),
    versionList.raw,
  )
  const folders = await req('/api/content?type=prompt-folders')
  check(
    '提示词目录列表',
    ((folders.body as Array<{ id: string }> | null) ?? []).some((item) => item.id === 'engine-skeleton'),
    folders.raw,
  )
  const deletedVersion = await req('/api/content?type=prompt-versions&promptId=engine-skeleton&id=' + q('我的版本'), {
    method: 'DELETE', headers: { Origin: base },
  })
  check(
    '删除版本',
    deletedVersion.status === 200 && !existsSync(join(contentDir, 'prompts', 'engine-skeleton', '我的版本.md')),
  )

  console.log('\n=== 4. /api/log：日志落盘 ===')
  const appended = await post('/api/log', { action: 'append-turn', entry: { runId: 'r1' } })
  check(
    '写 turn 日志',
    appended.raw === 'OK' && readFileSync(join(logsDir, 'turns.jsonl'), 'utf-8').includes('r1'),
    appended.raw,
  )
  const badAction = await post('/api/log', { action: 'nope' })
  check('未知 action 报 400', badAction.status === 400, String(badAction.status))
  check('日志落在注入目录（与 cwd 无关）', existsSync(join(logsDir, 'turns.jsonl')) && !existsSync(join(process.cwd(), 'turns.jsonl')))

  console.log('\n=== 4b. 模型代理（第 5 批）：Bearer 前缀 / 上游中途断开 / 失败原因 ===')
  const upstream = createServer((upReq, upRes) => {
    const chunks: Buffer[] = []
    upReq.on('data', (chunk: Buffer) => chunks.push(chunk))
    upReq.on('end', () => {
      let model = ''
      try {
        model = String((JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model?: string }).model ?? '')
      } catch {
        model = ''
      }
      if (model === 'cut') {
        // 发出头和一块数据后直接断开：模拟中转重启 / 上游掐线
        upRes.writeHead(200, { 'Content-Type': 'text/event-stream' })
        upRes.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '半截' } }] }) + '\n\n', () => {
          setTimeout(() => upRes.destroy(), 50)
        })
        return
      }
      upRes.writeHead(200, { 'Content-Type': 'application/json' })
      upRes.end(JSON.stringify({ authorization: upReq.headers.authorization ?? '' }))
    })
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const upBase = 'http://127.0.0.1:' + (upstream.address() as AddressInfo).port + '/v1'
  const proxyPost = (model: string, apiKey: string, apiBase: string) => fetch(base + '/api/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, 'X-Api-Key': apiKey, 'X-Api-Base': apiBase },
    body: JSON.stringify({ model }),
  })
  const authEcho = (await (await proxyPost('echo', 'Bearer sk-proxy', upBase)).json()) as { authorization?: string }
  check('B16 Key 带 Bearer 前缀时不拼成「Bearer Bearer」', authEcho.authorization === 'Bearer sk-proxy', String(authEcho.authorization))
  const cutRes = await proxyPost('cut', 'sk-proxy', upBase)
  const cutReader = cutRes.body?.getReader()
  const cutDecoder = new TextDecoder()
  let cutText = ''
  let cutErrored = false
  try {
    for (;;) {
      const chunk = await cutReader!.read()
      if (chunk.done) break
      cutText += cutDecoder.decode(chunk.value, { stream: true })
    }
  } catch {
    cutErrored = true
  }
  check('B3 上游中途断开：代理不再「干净地」结束响应（读流以错误告终）', cutErrored, cutText)
  check('B3 上游中途断开：断开前先补一条 error 事件说明原因', cutText.includes('"error"') && cutText.includes('中途断开'), cutText)
  // 端口 1 在 Node fetch 的「禁用端口」名单里（URL 层直接报 bad port），拿它测「连不上」是测不到的；
  // 这里先占一个随机端口再关掉，得到一个确实没人监听、也不在禁用名单里的端口。
  const closedPort = await new Promise<number>((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const port = (probe.address() as AddressInfo).port
      probe.close(() => resolve(port))
    })
  })
  const refused = await proxyPost('echo', 'sk-proxy', 'http://127.0.0.1:' + closedPort + '/v1')
  const refusedBody = (await refused.json()) as { error?: { message?: string } }
  check('B14 连不上上游时 502 带上原因码（不再只有 fetch failed）', refused.status === 502 && /ECONNREFUSED|connect/i.test(String(refusedBody.error?.message)), JSON.stringify(refusedBody))
  // 代理的 keep-alive 连接还挂在上游上：先断掉，否则 close() 可能一直等
  upstream.closeAllConnections()
  await new Promise<void>((resolve) => upstream.close(() => resolve()))

  console.log('\n=== 5. 静态资源：dist + SPA 回退 ===')
  const index = await req('/')
  check('根路径给 index.html', index.raw.includes('id="root"'), index.raw.slice(0, 40))
  const asset = await req('/assets/app.js')
  check('assets 是 js MIME', String(asset.headers.get('content-type')).includes('javascript'))
  const spa = await req('/case/some-id')
  check('无扩展名路径回退 index.html', spa.raw.includes('id="root"'), spa.raw.slice(0, 40))
  const traversal = await req('/%2e%2e/%2e%2e/package.json')
  check('拒绝目录穿越', traversal.status === 403 || traversal.status === 404, String(traversal.status))
  const missing = await req('/nope.png')
  check('不存在的资源 404', missing.status === 404, String(missing.status))

  await new Promise<void>((resolve) => server.close(() => resolve()))

  console.log('\n========================================')
  console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
  if (fail > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
