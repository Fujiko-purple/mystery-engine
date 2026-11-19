import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep, waitFor } from './cdp'

const db = readFileSync(join(process.cwd(), 'tmp', 'v4-fixture-opening.json'), 'utf8')
const keyData = JSON.parse(readFileSync(process.env.V4_KEY_FILE ?? 'D:/ai_ds/workbuddy2api-panel/data/api_keys.json', 'utf8')) as { keys?: Array<{ secret?: string; enabled?: boolean }> }
const secret = keyData.keys?.find((item) => item.enabled && item.secret)?.secret
if (!secret) throw new Error('no key')
const profile = {
  id: 'wb2api-local', name: 'wb2api', baseUrl: 'http://127.0.0.1:7863/v1', apiKey: secret,
  models: [{ id: 'cn:deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' }], protocol: 'openai', model: 'cn:deepseek-v4.1-flash',
}
const outDir = join(process.cwd(), 'screenshots', 'v4-live-verdict-' + new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(outDir, { recursive: true })
const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  await browser.evaluate(`localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); localStorage.setItem('mystery-cases-v1', ${JSON.stringify(db)}); true`)
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '等待 fixture 进入游戏')
  await browser.shoot(join(outDir, '01-opening.png'))

  async function clickText(text: string): Promise<boolean> {
    return browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').replace(/\\s+/g, ' ').trim()).includes(${JSON.stringify(text)})); if (!b) return false; b.click(); return true })()`)
  }
  await browser.fill('input[placeholder*="自由行动"]', '我俯身检查柜台下的借书登记，逐行核对。')
  if (!(await clickText('执行'))) throw new Error('找不到执行')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('[data-game-busy]')`), 10_000, '等待行动开始')
  await waitFor(async () => browser.evaluate<boolean>(`!document.querySelector('[data-game-busy]')`), 300_000, '等待行动回合')
  await sleep(500)
  await browser.shoot(join(outDir, '02-after-turn.png'))
  const afterTurn = await browser.evaluate<string>('document.body.innerText')
  console.log('AFTER_TURN_HAS_EV1', afterTurn.includes('借书登记上的错行'))
  console.log('AFTER_TURN_HAS_RISK', afterTurn.includes('警戒'))
  console.log('AFTER_TURN_HAS_AP', afterTurn.includes('AP'))

  if (!(await clickText('揭晓谜底'))) throw new Error('找不到揭晓谜底')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('textarea[placeholder*="用自然语言"]')`), 10_000, '等待裁决面板')
  if (!(await clickText('借书登记上的错行'))) throw new Error('找不到证据标签')
  const claim = process.env.V4_CLAIM_MODE === 'wrong'
    ? '我指认周知夏把书藏起来了：她嫉妒常客，故意把登记撕掉，车票是她伪造的。'
    : '我指认借书登记上的错行：登记表第七行与第八行写反了，导致常客误拿，车票是当天借书时落下的。'
  await browser.fill('textarea[placeholder*="用自然语言"]', claim)
  if (!(await clickText('整理主张'))) throw new Error('找不到整理主张')
  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('系统理解你的主张为')`), 300_000, '等待主张理解卡')
  await browser.shoot(join(outDir, '03-claim-card.png'))
  if (!(await clickText('确认主张'))) throw new Error('找不到确认主张')
  // 2026-11-19 起：证据够但指错会进入 accusation_rebound 回弹，不一定直接 ending。
  await waitFor(async () => browser.evaluate<boolean>(`!document.querySelector('[data-game-busy]')`), 300_000, '等待确认主张结果')
  await sleep(800)
  await browser.shoot(join(outDir, '04-confirm-result.png'))
  const body = await browser.evaluate<string>('document.body.innerText')
  const ended = /真相大白|结论有误|指认有误|证据不足|社交崩盘/.test(body)
  const rebounded = !ended && body.includes('揭晓谜底')
  if (process.env.V4_CLAIM_MODE === 'wrong' && !(ended || rebounded)) {
    throw new Error('错误主张既没有进入 ending，也没有回到可继续调查的盘面')
  }
  console.log('CONFIRM_RESULT', ended ? 'ended' : rebounded ? 'rebound' : 'unknown')
  console.log('ENDING_TITLE_OK', body.includes('结论有误'))
  console.log('ENDING_TEXT', body.slice(0, 800).replace(/\s+/g, ' '))
  console.log('SHOTS', outDir)
} finally {
  await browser.close()
}
