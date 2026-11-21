/**
 * server/api.mjs 冒烟测试。
 *
 * 为什么要有：这些处理函数原来住在 vite.config.ts 里（一行测试都没有），
 * 现在被 dev server 和桌面客户端共用，改坏一个就会同时坏两边。
 * 重点覆盖三件事：目录必须由调用方注入（不是模块常量）、路径校验、静态服务不越界。
 */

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiHandler, createStaticHandler, isLocalOrigin } from '../server/api.mjs'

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
  const post = (path: string, value: unknown) =>
    req(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
  const q = (value: string) => encodeURIComponent(value)

  console.log('\n=== 1. 健康检查与来源校验 ===')
  const health = await req('/api/health')
  check('health 返回 app 标识', (health.body as { app?: string } | null)?.app === 'mystery-engine', health.raw)
  const crossOrigin = await req('/api/health', { headers: { Origin: 'http://evil.example.com' } })
  check('跨源请求被拒绝', crossOrigin.status === 403, String(crossOrigin.status))
  const localOrigin = await req('/api/health', { headers: { Origin: 'http://127.0.0.1:5173' } })
  check('本机来源放行', localOrigin.status === 200, String(localOrigin.status))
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
  const deleted = await post('/api/saves', { action: 'delete', path: '一声入水-abc123' })
  check(
    '删除案件目录',
    (deleted.body as { ok?: boolean } | null)?.ok === true && !existsSync(join(savesDir, 'cases', '一声入水-abc123')),
    deleted.raw,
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
    method: 'DELETE',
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
