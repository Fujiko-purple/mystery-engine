import { createServer } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep, waitFor } from './cdp'

const fixture = readFileSync(join(process.cwd(), 'tmp', 'v4-fixture-opening.json'), 'utf8')
const outDir = join(process.cwd(), 'screenshots', 'v4-live-statesync-' + new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(outDir, { recursive: true })

let calls = 0
function sseHead(res: import('node:http').ServerResponse) {
  res.statusCode = 200
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
}
function send(res: import('node:http').ServerResponse, payload: unknown) {
  res.write('data: ' + JSON.stringify(payload) + '\n\n')
}
function streamText(res: import('node:http').ServerResponse, text: string) {
  sseHead(res)
  let offset = 0
  const timer = setInterval(() => {
    const chunk = text.slice(offset, offset + 40)
    offset += 40
    if (chunk) send(res, { choices: [{ delta: { content: chunk } }] })
    if (offset >= text.length) {
      clearInterval(timer)
      send(res, { choices: [{ delta: {}, finish_reason: 'stop' }] })
      send(res, '[DONE]')
      res.end()
    }
  }, 15)
  res.on('close', () => clearInterval(timer))
}
function streamTool(res: import('node:http').ServerResponse, name: string, args: Record<string, unknown>) {
  sseHead(res)
  send(res, { choices: [{ delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call-' + name, type: 'function', function: { name, arguments: '' } }] } }] })
  const raw = JSON.stringify(args)
  let offset = 0
  const timer = setInterval(() => {
    const chunk = raw.slice(offset, offset + 80)
    offset += 80
    if (chunk) send(res, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: chunk } }] } }] })
    if (offset >= raw.length) {
      clearInterval(timer)
      send(res, { choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
      send(res, '[DONE]')
      res.end()
    }
  }, 20)
  res.on('close', () => clearInterval(timer))
}

const TURN_BODY = '你翻开柜台下的借书登记，很快发现「借书登记上的错行」：第七行与第八行写反了，墨迹还新。老周的手停在半空，慢慢收了回去。'

const upstream = createServer((req, res) => {
  if (req.method !== 'POST') { res.statusCode = 404; res.end(); return }
  calls++
  if (calls === 1) {
    // 主模型漏填 unlockedEvidenceIds：正文提到了 ev-1 的标题，但结构化字段为空。
    streamTool(res, 'submit_turn', {
      body: TURN_BODY,
      options: [],
      unlockedEvidenceIds: [],
      notes: [],
      suspicions: [],
      npcDeltas: [],
      riskDelta: { delta: 0, reason: '' },
      sceneLocationId: 'loc-1',
    })
    return
  }
  streamText(res, JSON.stringify({
    unlockedEvidenceIds: ['ev-1'],
    options: ['把登记推到老周面前', '去后巷看看'],
  }))
})
await new Promise<void>((resolve) => upstream.listen(7994, '127.0.0.1', resolve))

const profile = {
  id: 'statesync-profile', name: 'statesync', baseUrl: 'http://127.0.0.1:7994/v1', apiKey: 'fake',
  models: [{ id: 'statesync-model', label: 'statesync-model' }], protocol: 'openai', model: 'statesync-model',
}
const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  await browser.evaluate(`localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); localStorage.setItem('mystery-cases-v1', ${JSON.stringify(fixture)}); true`)
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>('!!document.querySelector(\'input[placeholder*="自由行动"]\')'), 20_000, '等待 fixture 进入游戏')
  await browser.shoot(join(outDir, '01-before.png'))

  await browser.fill('input[placeholder*="自由行动"]', '把借书登记和车票放在一起核对。')
  const clicked = await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').replace(/\s+/g, ' ').trim()).includes('执行')); if (!b) return false; b.click(); return true })()`)
  if (!clicked) throw new Error('找不到执行按钮')

  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('第 1 回合')`), 25_000, '等待行动提交')
  await sleep(300)
  await browser.shoot(join(outDir, '02-after-statesync.png'))

  const after = await browser.evaluate<string>('document.body.innerText')
  const turnApplied = after.includes('第 1 回合') && after.includes(TURN_BODY)
  const evidenceRecovered = after.includes('1 证据') && after.includes('借书登记上的错行')
  const optionsRecovered = after.includes('把登记推到老周面前') && after.includes('去后巷看看')
  const noError = !after.includes('失败') && !after.includes('已取消')

  // 过程面板里应能看到 state_sync 阶段；不是把补丁悄悄吞掉。
  await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('title') || '').includes('推理过程')); if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('同步状态')`), 10_000, '等待过程面板出现 State-Sync')
  const stateSyncVisible = await browser.evaluate<boolean>(`document.body.innerText.includes('同步状态')`)
  const validationVisible = await browser.evaluate<boolean>(`document.body.innerText.includes('程序校验')`)
  await browser.shoot(join(outDir, '03-process-statesync.png'))
  await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').trim()) === '关闭'); if (!b) return false; b.click(); return true })()`)

  // 刷新后必须仍然保留补登的证据与回合，不能只活在前端内存里。
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>('!!document.querySelector(\'input[placeholder*="自由行动"]\')'), 20_000, '等待刷新恢复')
  const refreshed = await browser.evaluate<string>('document.body.innerText')
  const persisted = refreshed.includes('第 1 回合') && refreshed.includes('1 证据') && refreshed.includes('借书登记上的错行')
  await browser.shoot(join(outDir, '04-after-refresh.png'))

  const report = {
    ok: turnApplied && evidenceRecovered && optionsRecovered && noError && stateSyncVisible && validationVisible && persisted,
    turnApplied,
    evidenceRecovered,
    optionsRecovered,
    noError,
    stateSyncVisible,
    validationVisible,
    persisted,
    calls,
    shots: outDir,
  }
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exit(1)
} finally {
  await browser.close()
  await new Promise<void>((resolve) => upstream.close(() => resolve()))
}
