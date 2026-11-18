import { createServer } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep, waitFor } from './cdp'

const fixture = readFileSync(join(process.cwd(), 'tmp', 'v4-fixture-opening.json'), 'utf8')
const outDir = join(process.cwd(), 'screenshots', 'v4-live-cancel-' + new Date().toISOString().replace(/[:.]/g, '-'))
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
function streamTool(res: import('node:http').ServerResponse, name: string, args: Record<string, unknown>) {
  sseHead(res)
  send(res, { choices: [{ delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call-' + name, type: 'function', function: { name, arguments: '' } }] } }] })
  const raw = JSON.stringify(args)
  let offset = 0
  const timer = setInterval(() => {
    const chunk = raw.slice(offset, offset + 60)
    offset += 60
    if (chunk) send(res, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: chunk } }] } }] })
    if (offset >= raw.length) {
      clearInterval(timer)
      send(res, { choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
      send(res, '[DONE]')
      res.end()
    }
  }, 25)
  res.on('close', () => clearInterval(timer))
}

const upstream = createServer((req, res) => {
  if (req.method !== 'POST') { res.statusCode = 404; res.end(); return }
  calls++
  if (calls === 1) {
    // 第一次故意只发头和一个空 delta，然后挂着；浏览器取消后应立刻断开。
    sseHead(res)
    send(res, { choices: [{ delta: { role: 'assistant' } }] })
    const timer = setTimeout(() => res.end(), 15_000)
    res.on('close', () => clearTimeout(timer))
    return
  }
  streamTool(res, 'submit_turn', {
    body: '你重新俯身检查柜台下的借书登记。第七行与第八行确实写反了，墨迹还没有完全干透。老周在你身后轻轻咳了一声。',
    options: ['把登记推到老周面前', '去后巷看看'],
    unlockedEvidenceIds: ['ev-1'],
    notes: [{ category: '记录', text: '登记第七行与第八行写反了。' }],
    suspicions: [],
    npcDeltas: [],
    riskDelta: { delta: 0, reason: '' },
    sceneLocationId: 'loc-1',
  })
})
await new Promise<void>((resolve) => upstream.listen(7996, '127.0.0.1', resolve))

const profile = {
  id: 'cancel-profile', name: 'cancel', baseUrl: 'http://127.0.0.1:7996/v1', apiKey: 'fake',
  models: [{ id: 'cancel-model', label: 'cancel-model' }], protocol: 'openai', model: 'cancel-model',
}
const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  await browser.evaluate(`localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); localStorage.setItem('mystery-v4-cases-v1', ${JSON.stringify(fixture)}); true`)
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>('!!document.querySelector(\'input[placeholder*="自由行动"]\')'), 20_000, '等待 fixture 进入游戏')
  await browser.shoot(join(outDir, '01-before.png'))

  await browser.fill('input[placeholder*="自由行动"]', '你检查柜台下的借书登记。')
  const clicked = await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').replace(/\s+/g, ' ').trim()).includes('执行')); if (!b) return false; b.click(); return true })()`)
  if (!clicked) throw new Error('找不到执行按钮')

  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('[data-game-cancel]')`), 10_000, '等待取消按钮出现')
  const cancelVisible = await browser.evaluate<boolean>('!!document.querySelector(\'[data-game-cancel]\')')
  await sleep(350)
  await browser.click('[data-game-cancel]')

  await waitFor(async () => {
    const state = await browser.evaluate<{ busy: boolean; text: string }>(`({ busy: !!document.querySelector('[data-game-busy]'), text: document.body.innerText })`)
    return !state.busy && state.text.includes('已取消')
  }, 15_000, '等待取消后的错误态')
  await sleep(300)
  await browser.shoot(join(outDir, '02-after-cancel.png'))

  const afterCancel = await browser.evaluate<string>('document.body.innerText')
  const cancelled = afterCancel.includes('已取消')
  const turnStillZero = afterCancel.includes('第 0 回合') && !afterCancel.includes('第 1 回合')
  const hasRetry = afterCancel.includes('重试')
  const bodyNotApplied = !afterCancel.includes('你重新俯身检查柜台下的借书登记')
  const cancelButtonGone = await browser.evaluate<boolean>('!document.querySelector(\'[data-game-cancel]\')')

  // 取消之后必须还能重试：第二次请求正常返回一回合。
  const retried = await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').trim()) === '重试'); if (!b) return false; b.click(); return true })()`)
  if (!retried) throw new Error('取消后找不到重试按钮')
  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('第 1 回合')`), 20_000, '等待重试完成后进入第 1 回合')
  const afterRetry = await browser.evaluate<string>('document.body.innerText')
  const retryWorked = afterRetry.includes('第 1 回合') && afterRetry.includes('你重新俯身检查柜台下的借书登记')
  await browser.shoot(join(outDir, '03-after-retry.png'))

  const report = {
    ok: cancelled && turnStillZero && hasRetry && bodyNotApplied && cancelButtonGone && retryWorked,
    cancelVisible,
    cancelled,
    turnStillZero,
    hasRetry,
    bodyNotApplied,
    cancelButtonGone,
    retryWorked,
    calls,
    shots: outDir,
  }
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exit(1)
} finally {
  await browser.close()
  await new Promise<void>((resolve) => upstream.close(() => resolve()))
}
