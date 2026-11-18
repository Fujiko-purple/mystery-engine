import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, waitFor } from './cdp'

const fixture = readFileSync(join(process.cwd(), 'tmp', 'v4-fixture-opening.json'), 'utf8')
const outDir = join(process.cwd(), 'screenshots', 'v4-live-importexport-' + new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(outDir, { recursive: true })

const profile = {
  id: 'io-profile', name: 'io', baseUrl: 'http://127.0.0.1:7993/v1', apiKey: 'fake',
  models: [{ id: 'io-model', label: 'io-model' }], protocol: 'openai', model: 'io-model',
}
const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  await browser.evaluate(`localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); localStorage.setItem('mystery-v4-cases-v1', ${JSON.stringify(fixture)}); true`)
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>('!!document.querySelector(\'input[placeholder*="自由行动"]\')'), 20_000, '等待 fixture 进入游戏')
  await browser.shoot(join(outDir, '01-before-export.png'))

  async function openArchive(): Promise<void> {
    const opened = await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('title') || '').includes('案件版本')); if (!b) return false; b.click(); return true })()`)
    if (!opened) throw new Error('找不到案件版本入口')
    await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('案件档案')`), 10_000, '等待档案打开')
  }
  async function expandFirstCase(): Promise<boolean> {
    return browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').trim()) === '查看分支'); if (!b) return false; b.click(); return true })()`)
  }

  await openArchive()
  await expandFirstCase()
  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('继续此分支')`), 10_000, '等待分支行')

  // 截获导出 Blob，不触发真实下载。
  await browser.evaluate(`(() => {
    window.__v4ExportBlob = null;
    window.__v4ExportName = '';
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = function(blob) { window.__v4ExportBlob = blob; return origCreate.call(URL, blob); };
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function() {
      if (this.download) { window.__v4ExportName = this.download; return; }
      return origClick.call(this);
    };
    return true;
  })()`)
  const exportClicked = await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').trim()) === '导出'); if (!b) return false; b.click(); return true })()`)
  if (!exportClicked) throw new Error('找不到导出按钮')
  await waitFor(async () => browser.evaluate<boolean>('!!window.__v4ExportBlob'), 10_000, '等待导出 Blob')
  const exportedText = await browser.evaluate<string>(`(async () => await window.__v4ExportBlob.text())()`)
  const exportedName = await browser.evaluate<string>('window.__v4ExportName')
  const exported = JSON.parse(exportedText) as { case?: { caseInstanceId?: string; caseName?: string; branches?: unknown[]; activeBranchId?: string } }
  const exportOk = !!exported.case && Array.isArray(exported.case.branches) && exported.case.branches.length === 1 && !!exported.case.caseInstanceId
  await browser.shoot(join(outDir, '02-exported.png'))
  await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').trim()) === '关闭'); if (!b) return false; b.click(); return true })()`)

  // 清空浏览器本地库，模拟“换一台机器”，再走完整导入链路。
  await browser.clearStorage('http://127.0.0.1:5199')
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.replace(/\\s+/g, '').includes('开始游戏')`), 20_000, '等待清空后的空大厅')
  await openArchive()
  const emptyBeforeImport = await browser.evaluate<boolean>(`document.body.innerText.includes('还没有已保存的案件')`)
  await browser.shoot(join(outDir, '03-empty-after-clear.png'))

  const imported = await browser.evaluate<boolean>(`(() => {
    const input = document.querySelector('input[type="file"]');
    if (!input) return false;
    const text = ${JSON.stringify(exportedText)};
    const dt = new DataTransfer();
    dt.items.add(new File([text], 'branch.json', { type: 'application/json' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`)
  if (!imported) throw new Error('找不到导入文件输入框')
  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('1 条分支')`), 10_000, '等待导入完成')
  const importedCaseName = exported.case?.caseName || '雨夜旧书店'
  const importListed = await browser.evaluate<boolean>(`document.body.innerText.includes(${JSON.stringify(importedCaseName)})`)
  await expandFirstCase()
  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.includes('继续此分支')`), 10_000, '等待导入分支行')
  const branchListed = await browser.evaluate<boolean>(`document.body.innerText.includes('继续此分支')`)
  await browser.shoot(join(outDir, '04-imported.png'))

  const continueClicked = await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').trim()) === '继续此分支'); if (!b) return false; b.click(); return true })()`)
  if (!continueClicked) throw new Error('找不到继续此分支')
  await waitFor(async () => browser.evaluate<boolean>('!!document.querySelector(\'input[placeholder*="自由行动"]\')'), 15_000, '等待导入分支继续游戏')
  const afterContinue = await browser.evaluate<string>('document.body.innerText')
  const continued = afterContinue.includes('第 0 回合') && afterContinue.includes(importedCaseName)

  // 刷新后仍能恢复导入的案件与分支。
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>('!!document.querySelector(\'input[placeholder*="自由行动"]\')'), 20_000, '等待刷新恢复导入案件')
  const afterRefresh = await browser.evaluate<string>('document.body.innerText')
  const persisted = afterRefresh.includes(importedCaseName) && afterRefresh.includes('第 0 回合')
  await browser.shoot(join(outDir, '05-after-refresh.png'))

  const report = {
    ok: exportOk && emptyBeforeImport && importListed && branchListed && continued && persisted,
    exportOk,
    exportedName,
    emptyBeforeImport,
    importListed,
    branchListed,
    continued,
    persisted,
    shots: outDir,
  }
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exit(1)
} finally {
  await browser.close()
}
