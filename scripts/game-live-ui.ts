/**
 * V4 真实 UI 冒烟：真实模型 + 真实点击。
 * 只用于开发期；不打印任何 API Key。
 */
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep, waitFor } from './cdp'

const ROOT = join(import.meta.dirname, '..')
const BASE = process.env.V4_UI_URL ?? 'http://127.0.0.1:5199/'
const KEY_FILE = process.env.V4_KEY_FILE ?? 'D:/ai_ds/workbuddy2api-panel/data/api_keys.json'
const keyData = JSON.parse(readFileSync(KEY_FILE, 'utf8')) as { keys?: Array<{ secret?: string; enabled?: boolean }> }
const secret = keyData.keys?.find((item) => item.enabled && item.secret)?.secret
if (!secret) throw new Error('没有可用的 wb2api enabled key')
const outDir = join(ROOT, 'screenshots', 'v4-live-' + new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(outDir, { recursive: true })

const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto(BASE)
  const profile = {
    id: 'wb2api-local',
    name: 'wb2api',
    baseUrl: process.env.V4_LLM_BASE ?? 'http://127.0.0.1:7863/v1',
    apiKey: secret,
    models: [{ id: process.env.V4_LLM_MODEL ?? 'cn:deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' }],
    protocol: 'openai',
    model: process.env.V4_LLM_MODEL ?? 'cn:deepseek-v4.1-flash',
  }
  await browser.evaluate(`localStorage.removeItem('mystery-cases-v1'); localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); true`)
  await browser.goto(BASE)
  await sleep(500)
  await browser.shoot(join(outDir, '01-lobby.png'))

  async function clickText(text: string, exact = false): Promise<boolean> {
    return browser.evaluate<boolean>(`(() => {
      const buttons = [...document.querySelectorAll('button')]
      const hit = buttons.find((b) => {
        const t = (b.textContent || '').replace(/\\s+/g, ' ').trim()
        return ${exact ? 't === ' : 't.includes('}${JSON.stringify(text)}${exact ? '' : ')'}
      })
      if (!hit) return false
      hit.click()
      return true
    })()`)
  }

  if (!(await clickText('开始新的调查'))) throw new Error('找不到开始按钮')
  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('选择一份卷宗')`), 180_000, '等待场景生成')
  await browser.shoot(join(outDir, '02-scene-select.png'))

  if (!(await clickText('翻开卷宗'))) throw new Error('找不到场景卡')
  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('难度决定世界的容错')`), 10_000, '等待难度页')
  await browser.shoot(join(outDir, '03-difficulty.png'))

  if (!(await clickText('标准'))) throw new Error('找不到标准难度')
  if (!(await clickText('进入案件'))) throw new Error('找不到进入案件')
  try {
    await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 900_000, '等待真相生成/开局')
  } catch (error) {
    const pageText = await browser.evaluate<string>('document.body.innerText').catch(() => '')
    console.log('PAGE_TEXT_ON_TIMEOUT', pageText.slice(0, 2000).replace(/\s+/g, ' '))
    await browser.shoot(join(outDir, '04-timeout.png')).catch(() => undefined)
    throw error
  }
  await sleep(1000)
  await browser.shoot(join(outDir, '04-game.png'))

  await browser.fill('input[placeholder*="自由行动"]', '先观察四周，再问在场的人这里发生了什么。')
  if (!(await clickText('执行'))) throw new Error('找不到执行按钮')
  await waitFor(async () => {
    const busy = await browser.evaluate<boolean>(`document.body.innerText.includes('AI 思考中')`)
    return !busy
  }, 420_000, '等待第一回合完成')
  await sleep(800)
  await browser.shoot(join(outDir, '05-turn-1.png'))


  // 推理复盘
  if (await clickText('推理')) {
    await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('textarea[placeholder*="推理写在这里"]')`), 10_000, '等待推理面板')
    await browser.fill('textarea[placeholder*="推理写在这里"]', 'C 便当可能根本没有离开教室：水渍说明有人把杯子放在桌角，门锁坏了说明有人能进出，窗台那只保鲜袋手套也值得查。')
    if (!(await clickText('提交推理'))) throw new Error('找不到提交推理')
    await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('思维反馈')`), 180_000, '等待推理反馈')
    await browser.shoot(join(outDir, '06-reasoning.png'))
    await browser.evaluate(`document.querySelector('.modal-bg')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); true`)
    await sleep(400)
  }

  // 终局裁决（真实模型）
  if (await clickText('揭晓谜底')) {
    await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('textarea[placeholder*="用自然语言"]')`), 10_000, '等待裁决面板')
    await browser.evaluate(`(() => { const card = document.querySelector('.modal-card'); const buttons = [...(card?.querySelectorAll('button') ?? [])]; for (const b of buttons) { const t = (b.textContent || '').trim(); if (t && t !== '取消' && t !== '整理主张') b.click() } return true })()`)
    await browser.fill('textarea[placeholder*="用自然语言"]', 'C 便当是被安井遥藏起来的：她利用坏掉的门锁和窗台保温袋转移了便当，桌角水渍是杯底留下的，报修单被人描过说明她想掩盖门锁问题。')
    if (!(await clickText('整理主张'))) throw new Error('找不到整理主张')
    await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('系统理解你的主张为')`), 240_000, '等待主张理解卡')
    await browser.shoot(join(outDir, '07-verdict-confirm.png'))
    if (!(await clickText('确认主张'))) throw new Error('找不到确认主张')
    // 确认后可能是终局结算，也可能进入指认回弹（证据够但指错）；统一等 busy 结束再看结果。
    await waitFor(async () => browser.evaluate<boolean>(`!document.querySelector('[data-game-busy]')`), 240_000, '等待确认主张结果')
    await sleep(800)
    await browser.shoot(join(outDir, '08-confirm-result.png'))
  }

  const body = await browser.evaluate<string>('document.body.innerText')
  console.log('SCREENSHOTS', outDir)
  console.log('HAS_RISK', body.includes('警戒'))
  console.log('HAS_AP', body.includes('AP'))
  console.log('HAS_EVIDENCE', body.includes('证据'))
  console.log('BODY_SNIPPET', body.slice(0, 600).replace(/\s+/g, ' '))
} finally {
  await browser.close()
}
