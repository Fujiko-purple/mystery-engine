/**
 * 真实模型 + 本地 fixture 的「思维殿堂」冒烟。
 * 只验证 reasoning 阶段：system 文件装配、feedback_mind_palace 工具调用、
 * 程序校验条目是否进入过程面板。不生成场景/真相。
 */
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep, waitFor } from './cdp'

const db = readFileSync(join(process.cwd(), 'tmp', 'v4-fixture-opening.json'), 'utf8')
const keyData = JSON.parse(readFileSync(process.env.V4_KEY_FILE ?? 'D:/ai_ds/workbuddy2api-panel/data/api_keys.json', 'utf8')) as { keys?: Array<{ secret?: string; enabled?: boolean }> }
const secret = keyData.keys?.find((item) => item.enabled && item.secret)?.secret
if (!secret) throw new Error('no key')
const model = process.env.V4_LLM_MODEL ?? 'cn:deepseek-v4.1-flash'
const profile = {
  id: 'wb2api-local', name: 'wb2api', baseUrl: 'http://127.0.0.1:7863/v1', apiKey: secret,
  models: [{ id: model, label: 'deepseek-v4.1-flash' }], protocol: 'openai', model,
}
const outDir = join(process.cwd(), 'screenshots', 'v4-live-reasoning-' + new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(outDir, { recursive: true })
const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  await browser.evaluate(`localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); localStorage.setItem('mystery-cases-v1', ${JSON.stringify(db)}); true`)
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '等待 fixture 进入游戏')

  async function clickText(text: string): Promise<boolean> {
    return browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').replace(/\\s+/g, ' ').trim()).includes(${JSON.stringify(text)})); if (!b) return false; b.click(); return true })()`)
  }

  if (!(await clickText('推理'))) throw new Error('找不到推理入口')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('textarea[placeholder*="推理写在这里"]')`), 10_000, '等待推理面板')
  await browser.fill('textarea[placeholder*="推理写在这里"]', '借书登记第七行和第八行写反了，车票是当天借书时落下的；周知夏没有偷书，她只是看见了错行。')
  if (!(await clickText('提交推理'))) throw new Error('找不到提交推理')
  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('思维反馈')`), 240_000, '等待推理反馈')
  await sleep(600)
  await browser.shoot(join(outDir, '01-reasoning.png'))
  const body = await browser.evaluate<string>('document.body.innerText')
  if (!(await clickText('过程'))) throw new Error('找不到过程面板入口')
  await sleep(600)
  await browser.shoot(join(outDir, '02-process.png'))
  const processText = await browser.evaluate<string>('document.body.innerText')
  const reasoningOk = body.includes('思维反馈')
  const validationOk = processText.includes('复盘字段校验')
  if (!reasoningOk) throw new Error('REASONING_NOT_RENDERED')
  if (!validationOk) throw new Error('VALIDATION_NOT_IN_PROCESS')
  console.log('REASONING_OK', reasoningOk)
  console.log('HAS_VALIDATION', validationOk)
  console.log('BODY', body.slice(0, 900).replace(/\s+/g, ' '))
  console.log('SHOTS', outDir)
} finally {
  await browser.close()
}