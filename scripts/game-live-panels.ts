import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep, waitFor } from './cdp'

const fixture = readFileSync(join(process.cwd(), 'tmp', 'v4-fixture-opening.json'), 'utf8')
const outDir = join(process.cwd(), 'screenshots', 'v4-live-panels-' + new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(outDir, { recursive: true })
const profile = {
  id: 'panels-profile', name: 'panels', baseUrl: 'http://127.0.0.1:7863/v1', apiKey: 'not-used',
  models: [{ id: 'cn:deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' }], protocol: 'openai', model: 'cn:deepseek-v4.1-flash',
}
const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  await browser.evaluate(`localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); localStorage.setItem('mystery-cases-v1', ${JSON.stringify(fixture)}); true`)
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '等待 fixture 进入游戏')

  await browser.click('button[title*="推理过程"]')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("推理过程")'), 15_000, '等待过程面板')
  await browser.shoot(join(outDir, '01-process.png'))
  const processText = await browser.evaluate<string>('document.body.innerText')
  const processOk = processText.includes('推理过程')

  // 重新加载后打开统一档案。
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '等待重新加载')
  await browser.click('button[title*="案件档案"]')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("案件档案")'), 15_000, '等待档案弹窗')
  await browser.shoot(join(outDir, '02-archive.png'))
  const archiveText = await browser.evaluate<string>('document.body.innerText')
  const archiveOk = archiveText.includes('案件档案')

  // 关闭档案弹窗后打开分支时间线。
  await browser.evaluate<boolean>(`(() => { const list = [...document.querySelectorAll('button')].filter((x) => ((x.textContent || '').trim() === '关闭')); const b = list[list.length - 1]; if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>('!document.body.innerText.includes("案件档案")'), 5_000, '等待档案弹窗关闭')
  // 调查卷宗 -> 人物 tab 顶部应有玩家身份卡。
  await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').trim() === '人物')); if (!b) return false; b.click(); return true })()`)
  await sleep(300)
  const identityOk = await browser.evaluate<boolean>('!!document.querySelector("[data-player-identity]") && document.body.innerText.includes("受托整理旧书的临时店员")')
  const identityConcise = await browser.evaluate<boolean>('(() => { const card = document.querySelector("[data-player-identity]"); return !!card && !card.innerText.includes("你不知道什么") && !card.innerText.includes("与案件的关系") })()')
  await browser.shoot(join(outDir, '02b-identity.png'))
  // 消息结尾的分支图标：点击后应新增一条分支，且不破坏当前正文。
  const branchIconPresent = await browser.evaluate<boolean>(`!!document.querySelector('[data-message-action="branch"]')`)
  await browser.evaluate<boolean>(`(() => { const b = document.querySelector('[data-message-action="branch"]'); if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("从这里新建分支？")'), 5_000, '等待分支确认')
  await browser.evaluate<boolean>(`(() => { const dialog = document.querySelector('[aria-label="从这里新建分支？"]'); const b = dialog && [...dialog.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "新建分支"); if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("已创建分支")'), 5_000, '等待分支成功提示')
  const branchNoticeVisible = await browser.evaluate<boolean>('document.body.innerText.includes("已创建分支")')

  await browser.evaluate<boolean>(`(() => { const list = [...document.querySelectorAll('button')].filter((x) => ((x.textContent || '').trim() === '时间线')); const b = list[list.length - 1]; if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("案件时间线")'), 15_000, '等待案件时间线')
  await sleep(900)
  await browser.shoot(join(outDir, '03-timeline.png'))
  const timelineText = await browser.evaluate<string>('document.body.innerText')
  const timelineOk = timelineText.includes('案件时间线')
  const branchNodeCount = await browser.evaluate<number>('document.querySelectorAll("[data-branch-node]").length')
  const caseRailOk = await browser.evaluate<boolean>('!!document.querySelector("[data-case-chip]")')
  const branchSelectOk = await browser.evaluate<boolean>('!!document.querySelector("select[aria-label=\\"切换分支\\"]")')
  const noOldChips = await browser.evaluate<boolean>('!document.querySelector("[data-branch-chip]")')
  const branchIconWorks = branchIconPresent && branchNodeCount >= 2
  const timelineNoTextActions = !timelineText.includes('从这里分支') && !timelineText.includes('重写开场')
  await browser.evaluate<boolean>('(() => { const b = document.querySelector("[data-timeline-checkpoint]"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('!!document.querySelector("[data-timeline-detail]")'), 5_000, '等待时间线正文展开')
  const timelineDetailInline = await browser.evaluate<boolean>('(() => { const b = document.querySelector("[data-timeline-checkpoint]"); return !!b && !!b.parentElement?.querySelector("[data-timeline-detail]") })()')
  await browser.shoot(join(outDir, '04-timeline-inline.png'))

  // 手机端：案件/分支收成两个 select，右侧仍是快照轴。
  const { session: mobile } = await launch({ port: 9334, width: 420, height: 820 })
  let mobileSelects = false
  try {
    await mobile.goto('http://127.0.0.1:5199/')
    await mobile.evaluate(`localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); localStorage.setItem('mystery-cases-v1', ${JSON.stringify(fixture)}); true`)
    await mobile.goto('http://127.0.0.1:5199/')
    await waitFor(async () => mobile.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '等待手机端进入游戏')
    await mobile.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').trim() === '时间线')); if (!b) return false; b.click(); return true })()`)
    await waitFor(async () => mobile.evaluate<boolean>('document.body.innerText.includes("案件时间线")'), 10_000, '等待手机端时间线')
    await sleep(900)
    mobileSelects = await mobile.evaluate<boolean>('(() => { const c = document.querySelector(\'select[aria-label="切换案件"]\'); const b = document.querySelector(\'select[aria-label="切换分支"]\'); return !!c && !!b && c.offsetParent !== null && b.offsetParent !== null })()')
    await mobile.shoot(join(outDir, '05-timeline-mobile.png'))
  } finally {
    await mobile.close()
  }

  const report = { ok: processOk && archiveOk && identityOk && identityConcise && timelineOk && caseRailOk && branchSelectOk && noOldChips && mobileSelects && branchIconWorks && branchNoticeVisible && timelineNoTextActions && timelineDetailInline, processOk, archiveOk, identityOk, identityConcise, timelineOk, caseRailOk, branchSelectOk, noOldChips, mobileSelects, branchIconWorks, branchNoticeVisible, branchNodeCount, timelineNoTextActions, timelineDetailInline, shots: outDir }
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exit(1)
} finally {
  await browser.close()
}