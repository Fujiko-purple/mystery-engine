import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, waitFor } from './cdp'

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
  // 消息结尾的分支图标：点击后应新增一条分支，且不破坏当前正文。
  const branchIconPresent = await browser.evaluate<boolean>(`!!document.querySelector('[data-message-action="branch"]')`)
  await browser.evaluate<boolean>(`(() => { const b = document.querySelector('[data-message-action="branch"]'); if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("从这里新建分支？")'), 5_000, '等待分支确认')
  await browser.evaluate<boolean>(`(() => { const dialog = document.querySelector('[aria-label="从这里新建分支？"]'); const b = dialog && [...dialog.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "新建分支"); if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("已创建分支")'), 5_000, '等待分支成功提示')
  const branchNoticeVisible = await browser.evaluate<boolean>('document.body.innerText.includes("已创建分支")')

  await browser.evaluate<boolean>(`(() => { const list = [...document.querySelectorAll('button')].filter((x) => ((x.textContent || '').trim() === '时间线')); const b = list[list.length - 1]; if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("当前案件时间线")'), 15_000, '等待当前案件时间线')
  await browser.shoot(join(outDir, '03-timeline.png'))
  const timelineText = await browser.evaluate<string>('document.body.innerText')
  const timelineOk = timelineText.includes('当前案件时间线')
  const branchChipCount = await browser.evaluate<number>('document.querySelectorAll("[data-branch-chip]").length')
  const branchIconWorks = branchIconPresent && branchChipCount >= 2
  const timelineNoTextActions = !timelineText.includes('从这里分支') && !timelineText.includes('重写开场')
  await browser.evaluate<boolean>('(() => { const b = document.querySelector("[data-timeline-checkpoint]"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('!!document.querySelector("[data-timeline-detail]")'), 5_000, '等待时间线正文展开')
  const timelineDetailInline = await browser.evaluate<boolean>('(() => { const b = document.querySelector("[data-timeline-checkpoint]"); return !!b && !!b.parentElement?.querySelector("[data-timeline-detail]") })()')
  await browser.shoot(join(outDir, '04-timeline-inline.png'))

  const report = { ok: processOk && archiveOk && timelineOk && branchIconWorks && branchNoticeVisible && timelineNoTextActions && timelineDetailInline, processOk, archiveOk, timelineOk, branchIconWorks, branchNoticeVisible, branchChipCount, timelineNoTextActions, timelineDetailInline, shots: outDir }
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exit(1)
} finally {
  await browser.close()
}