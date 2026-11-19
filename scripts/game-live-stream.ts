import { createServer } from 'node:http'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep, waitFor } from './cdp'

const outDir = join(process.cwd(), 'screenshots', 'v4-live-stream-' + new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(outDir, { recursive: true })

const blueprint = {
  caseId: 'fx-live-stream',
  caseType: 'daily',
  caseName: '午后的陶罐',
  scale: 'micro',
  uiTerminology: { actionLabel: '说出真相', targetLabel: '关键缘由', conclusionLabel: '事情原委' },
  premise: {
    sceneName: '社区展厅',
    sceneDesc: '周三下午，社区展厅里一只陶罐突然从展台跌落，碎在参观者脚边。',
    openingHook: '展台前没有风，也没有人靠近，陶罐为什么会掉下来？',
    initialLocationId: 'loc-exhibit',
    protagonist: {
      role: '社区展厅的临时值班志愿者',
      connection: '展品由你所在的社区小组负责登记与看管',
      stake: '碎掉的是你昨天刚登记过的展品，你要弄清责任在哪',
      access: '你可以查看展柜、仓库记录与维护日志',
      limits: '你不懂展柜结构，也不知道最近谁来检修过',
    },
  },
  worldTruth: {
    summary: '陶罐不是被人打碎的：展柜支架老化，仓库温湿度变化让底座开裂，最终在展厅跌落。',
    coreMechanism: '展柜支架老化与温湿度变化共同导致底座开裂。',
    motiveOrRootCause: '长期缺乏维护的自然老化，不是人为破坏。',
    timeline: [
      { time: '周三上午', event: '仓库湿度骤升，陶罐底座出现细裂', actors: [] },
      { time: '周三下午', event: '展厅展柜支架松动，陶罐跌落', actors: [] },
    ],
  },
  locations: [
    { id: 'loc-exhibit', name: '社区展厅', publicDesc: '白墙、玻璃展柜和一地陶片。', hiddenDetails: '展柜支架有旧裂纹。', connectedIds: ['loc-storage'] },
    { id: 'loc-storage', name: '社区仓库', publicDesc: '堆着清洁车和旧展具的仓库。', hiddenDetails: '温湿度记录本压在清洁车下。', connectedIds: ['loc-exhibit'] },
  ],
  npcs: [],
  keyEvidence: [
    { id: 'ev-1', title: '陶罐底座的旧裂纹', category: '物证', evidence: '陶罐底座内侧有一圈干涸的旧裂纹，裂纹边缘没有新鲜碰撞痕。', pointsTo: '陶罐在跌落前底座已经开裂，不是被人砸碎。', isRedHerring: false, accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-exhibit', conditionText: '检查陶罐碎片与展柜底座', requiredLocationId: 'loc-exhibit' }] },
    { id: 'ev-2', title: '清洁车下的温湿度记录', category: '记录', evidence: '仓库记录显示周三上午湿度骤升，展柜维护日志写着支架松动待修。', pointsTo: '环境变化与支架老化共同造成跌落。', isRedHerring: false, accessPaths: [{ id: 'ap-2', sourceType: 'location', sourceId: 'loc-storage', conditionText: '查看清洁车下的温湿度记录与维护日志', requiredLocationId: 'loc-storage' }] },
  ],
  riskRules: { maxRisk: 3, protectedActions: ['常规探索', '移动', '查看展品', '核对记录'], triggers: ['破坏关键物证'] },
  verdictSpec: { target: '展柜支架老化与温湿度变化', coreConclusion: '陶罐因支架老化与温湿度变化自然跌落，不是人为打碎。', validProofPaths: [{ description: '旧裂纹 + 温湿度记录证明自然跌落', requiredEvidenceIds: ['ev-1', 'ev-2'] }], minEvidenceFloor: 2 },
  tropeFingerprint: { settingTag: '社区展厅', mechanismTag: '支架老化', twistTag: '自然跌落' },
}

let calls = 0

function sseHeaders(res: import('node:http').ServerResponse) {
  res.statusCode = 200
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
}

function send(res: import('node:http').ServerResponse, payload: unknown) {
  res.write('data: ' + JSON.stringify(payload) + '\n\n')
}

function streamTool(
  res: import('node:http').ServerResponse,
  name: string,
  args: Record<string, unknown>,
  opts: { delayMs?: number; chunkSize?: number; chunkDelayMs?: number; reasoning?: string } = {},
) {
  sseHeaders(res)
  const raw = JSON.stringify(args)
  const delayMs = opts.delayMs ?? 0
  const chunkSize = opts.chunkSize ?? 90
  const chunkDelayMs = opts.chunkDelayMs ?? 55
  const start = () => {
    if (opts.reasoning) send(res, { choices: [{ delta: { reasoning_content: opts.reasoning } }] })
    send(res, { choices: [{ delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call-' + name, type: 'function', function: { name, arguments: '' } }] } }] })
    let offset = 0
    const timer = setInterval(() => {
      const chunk = raw.slice(offset, offset + chunkSize)
      offset += chunkSize
      if (chunk) {
        send(res, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: chunk } }] } }] })
      }
      if (offset >= raw.length) {
        clearInterval(timer)
        send(res, { choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
        send(res, '[DONE]')
        res.end()
      }
    }, chunkDelayMs)
  }
  if (delayMs > 0) setTimeout(start, delayMs)
  else start()
}

function streamText(
  res: import('node:http').ServerResponse,
  text: string,
  opts: { delayMs?: number; chunkDelayMs?: number; reasoning?: string } = {},
) {
  sseHeaders(res)
  const start = () => {
    if (opts.reasoning) send(res, { choices: [{ delta: { reasoning_content: opts.reasoning } }] })
    let offset = 0
    const timer = setInterval(() => {
      const chunk = text.slice(offset, offset + 8)
      offset += 8
      if (chunk) send(res, { choices: [{ delta: { content: chunk } }] })
      if (offset >= text.length) {
        clearInterval(timer)
        send(res, { choices: [{ delta: {}, finish_reason: 'stop' }] })
        send(res, '[DONE]')
        res.end()
      }
    }, opts.chunkDelayMs ?? 40)
  }
  if (opts.delayMs) setTimeout(start, opts.delayMs)
  else start()
}

const upstream = createServer((req, res) => {
  if (req.method !== 'POST') {
    res.statusCode = 404
    res.end()
    return
  }
  calls++
  if (calls === 1) {
    streamTool(res, 'set_scene_options', {
      intro: '三份与午后展厅有关的卷宗。',
      options: [{ caseName: '午后的陶罐', sceneName: '社区展厅', sceneDesc: '周三下午，社区展厅里一只陶罐突然从展台跌落，碎在参观者脚边。', genreHint: '日常轻推理', playerHook: '你是社区展厅的临时值班志愿者。' }, { caseName: '空掉的长椅', sceneName: '社区公园', sceneDesc: '午后长椅上只剩一只被晒热的保温杯。', genreHint: '日常', playerHook: '你是来公园值班的社区巡逻员。' }, { caseName: '借走的钥匙', sceneName: '社区门房', sceneDesc: '门房钥匙串上少了一把，但没人记得借给谁。', genreHint: '日常', playerHook: '你是临时替班的门房。' }],
    }, { chunkDelayMs: 20 })
    return
  }
  if (calls === 2) {
    streamTool(res, 'save_case_outline', blueprint as unknown as Record<string, unknown>, {
      delayMs: 700,
      chunkSize: 70,
      chunkDelayMs: 45,
      reasoning: '先核对展厅、仓库、证据可达路径，再提交完整蓝图。',
    })
    return
  }
  if (calls === 3) {
    streamText(res, '审查结论:FAIL\n修改意见:1. premise.sceneDesc 提到「陶罐突然跌落」，请改成只写可观察现象。', { delayMs: 300, chunkDelayMs: 30, reasoning: '逐条核对八条契约，发现可见字段有轻微剧透。' })
    return
  }
  if (calls === 4) {
    streamTool(res, 'save_case_outline', blueprint as unknown as Record<string, unknown>, { delayMs: 500, chunkSize: 80, chunkDelayMs: 40, reasoning: '按审查意见只修正可见描述，保留其余结构。' })
    return
  }
  if (calls === 5) {
    streamText(res, '审查结论:PASS\n修改意见:', { delayMs: 300, chunkDelayMs: 40, reasoning: '复核修改后的可见字段，八条契约通过。' })
    return
  }
  if (calls === 6) {
    streamTool(res, 'start_game', {
      body: '你站在社区展厅的玻璃展柜前。午后的光斜斜落在白墙上，脚边是一圈还没来得及扫走的陶片。\n\n🔍 展台前没有风，也没有人靠近。碎了的那只陶罐，底座内侧有一道干涸的旧裂纹。\n\n管理员在你身后小声说：「周三上午仓库那边潮得厉害，记录本还在清洁车下面。」',
      options: ['检查陶罐碎片与展柜底座', '去仓库找温湿度记录', '问管理员上午发生了什么'],
      unlockedEvidenceIds: [],
      notes: [{ category: '环境', text: '展台前没有风，也没有人靠近。' }],
      suspicions: ['陶罐为什么会自己掉下来？'],
      sceneLocationId: 'loc-exhibit',
    }, { delayMs: 400, chunkSize: 36, chunkDelayMs: 70, reasoning: '开场只写玩家可感知的场景与异常，不提前揭示支架老化。' })
    return
  }
  if (calls === 8) {
    streamTool(res, 'start_game', {
      body: '你重新站在社区展厅的玻璃展柜前。午后的光换个角度落在白墙上，陶片已经被扫到一边。\n\n🔍 展台前没有风。那只陶罐的底座裂纹里，卡着一小片不该出现的蓝漆。\n\n管理员在你身后小声说：「上次检修是两年前，记录本还在清洁车下面。」',
      options: ['检查陶罐碎片与展柜底座', '去仓库找温湿度记录', '问管理员上次检修是什么时候'],
      unlockedEvidenceIds: [],
      notes: [{ category: '环境', text: '陶片已经被扫到一边，裂纹里卡着蓝漆。' }],
      suspicions: ['蓝漆是从哪里来的？'],
      sceneLocationId: 'loc-exhibit',
    }, { delayMs: 400, chunkSize: 36, chunkDelayMs: 70, reasoning: '重写开场只改可观察细节，不提前揭示支架老化。' })
    return
  }
  streamTool(res, 'submit_turn', {
    body: '你蹲下去检查陶罐碎片与展柜底座。碎片边缘很干净，底座内侧却有一圈干涸的旧裂纹，裂纹里积着薄薄的灰。\n\n🔍 你把碎片翻过来，发现裂纹从底座中心一直延伸到承重点，像是长期受力后慢慢裂开的。管理员在你身后屏住呼吸。',
    options: ['去仓库找温湿度记录', '问管理员展柜多久没检修', '把裂纹指给管理员看'],
    unlockedEvidenceIds: ['ev-1'],
    notes: [{ category: '物证', text: '底座内侧的旧裂纹边缘没有新鲜碰撞痕。' }],
    suspicions: [],
    npcDeltas: [],
    riskDelta: { delta: 0, reason: '' },
    sceneLocationId: 'loc-exhibit',
  }, { delayMs: 500, chunkSize: 30, chunkDelayMs: 90, reasoning: '玩家在检查碎片，正文只写观察过程，不直接给结论。' })
})
await new Promise<void>((resolve) => upstream.listen(7998, '127.0.0.1', resolve))

const profile = {
  id: 'stream-profile', name: 'stream', baseUrl: 'http://127.0.0.1:7998/v1', apiKey: 'fake',
  models: [{ id: 'stream-model', label: 'stream-model' }], protocol: 'openai', model: 'stream-model',
}
const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  const theme = process.env.V4_THEME === 'light' ? 'light' : 'dark'
  await browser.evaluate(`localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); localStorage.setItem('mystery-theme', ${JSON.stringify(theme)}); true`)
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>('document.querySelectorAll("button").length > 0'), 20_000, '等待大厅')
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").replace(/\\s+/g, "").includes("开始游戏")); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("选择一份卷宗")'), 20_000, '等待场景候选')
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes("午后的陶罐")); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("难度决定世界的容错")'), 10_000, '等待难度选择')
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim().startsWith("标准")); if (!b) return false; b.click(); return true })()')
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "进入案件"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("正在构建")'), 10_000, '等待生成进度卡')
  const noBanner = await browser.evaluate<boolean>('!document.body.innerText.includes("查看推理")')
  const progressTitle = await browser.evaluate<string>('document.querySelector(".cinema-panel")?.innerText || ""')

  async function rowText(label: string): Promise<string> {
    return browser.evaluate<string>(`(() => { const rows = [...document.querySelectorAll('.cinema-panel ol li')]; const row = rows.find((item) => (item.innerText || '').includes(${JSON.stringify(label)})); return row ? row.innerText : '' })()`)
  }

  await waitFor(async () => (await rowText('生成案件真相')).includes('进行中'), 10_000, '等待生成真相进行中')
  const truthRunning = await rowText('生成案件真相')
  await waitFor(async () => (await rowText('审查真相')).includes('进行中'), 20_000, '等待审查真相进行中')
  const reviewRunning = await rowText('审查真相')
  const truthDone = (await rowText('生成案件真相')).includes('完成')
  await browser.shoot(join(outDir, '00-generation-progress.png'))
  // 进度卡本身也能点开阶段，查看发给模型的内容 / 模型回复（与侧边过程共用一套详情）。
  const stageOpened = await browser.evaluate<boolean>('(() => { const rows = [...document.querySelectorAll(".cinema-panel ol li")]; const row = rows.find((item) => (item.innerText || "").includes("生成案件真相")); const button = row && row.querySelector("button"); if (!button) return false; button.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.querySelector(".cinema-panel")?.innerText.includes("发送给模型")'), 10_000, '等待进度卡阶段展开')
  const progressStageDetailVisible = await browser.evaluate<boolean>('document.querySelector(".cinema-panel")?.innerText.includes("调用信息（不发给模型）") && document.querySelector(".cinema-panel")?.innerText.includes("发送给模型")')
  await browser.shoot(join(outDir, '00b-generation-stage-expanded.png'))

  await browser.click('button[title*="推理过程"]')
  await waitFor(async () => browser.evaluate<boolean>(`[...document.querySelectorAll("aside")].some((item) => (item.innerText || "").includes("推理过程") && (item.innerText || "").includes("审查真相"))`), 10_000, '等待过程面板')
  const reviewPanelText = await browser.evaluate<string>(`(() => { const panel = [...document.querySelectorAll("aside")].find((item) => (item.innerText || "").includes("推理过程")); return panel ? panel.innerText : "" })()`)
  const truthRecordedWhileReviewing = reviewPanelText.includes('生成案件真相') && reviewPanelText.includes('审查真相')
  await waitFor(async () => (await rowText('修正真相')).includes('进行中'), 20_000, '等待修正真相进行中')
  const reviseRunning = await rowText('修正真相')
  await waitFor(async () => (await rowText('写开场')).includes('进行中'), 20_000, '等待写开场进行中')
  const openingRunning = await rowText('写开场')
  const openingPanelText = await browser.evaluate<string>('document.querySelector("aside")?.innerText || ""')
  const reviseRecorded = openingPanelText.includes('修正真相')
  const reviewFailRecorded = openingPanelText.includes('审查未通过')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("模型回复（生成中）")'), 10_000, '等待开场正文流式出现')
  const streamedOpening = await browser.evaluate<string>('document.body.innerText')
  const streamingBodyVisible = streamedOpening.includes('你站在社区展厅的玻璃展柜前')
  await browser.shoot(join(outDir, '01-opening-streaming.png'))

  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("故事流")'), 20_000, '等待进入游戏')
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "关闭"); if (!b) return false; b.click(); return true })()')
  await sleep(400)
  const storyText = await browser.evaluate<string>('document.body.innerText')
  const fullOpening = storyText.includes('管理员在你身后小声说')
  await browser.shoot(join(outDir, '02-game-after-stream.png'))

  // 行动回合：正文同样应该在工具参数流中实时出现在故事流。
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes("检查陶罐碎片与展柜底座")); if (!b) return false; b.click(); return true })()')
  await sleep(200)
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "执行"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("正在书写") || document.body.innerText.includes("你蹲下去检查陶罐碎片")'), 10_000, '等待行动正文流式出现')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("你蹲下去检查陶罐碎片")'), 10_000, '等待行动正文片段')
  const actionStreamingVisible = await browser.evaluate<boolean>('document.body.innerText.includes("你蹲下去检查陶罐碎片")')
  const actionLoading = await browser.evaluate<{ text: string; spinner: boolean }>(`(() => { const el = document.querySelector("[data-action-loading]"); return { text: el?.innerText || "", spinner: !!el?.querySelector(".animate-spin") } })()`)
  const actionLoadingVisible = actionLoading.spinner && /[0-9]+\.[0-9]s/.test(actionLoading.text)
  await browser.shoot(join(outDir, '03-action-streaming.png'))
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("第 1 回合")'), 20_000, '等待行动回合完成')
  const actionFullVisible = await browser.evaluate<boolean>('document.body.innerText.includes("裂纹从底座中心一直延伸到承重点")')

  await browser.click('button[title*="推理过程"]')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("生成案件真相") && document.body.innerText.includes("写开场")'), 10_000, '等待完成后的过程面板')
  const processLabels = await browser.evaluate<string>('document.body.innerText')
  const stagesRecorded = ['生成案件真相', '审查真相', '修正真相', '写开场'].every((label) => processLabels.includes(label))
  const turnRecorded = processLabels.includes('行动回合')
  // 过程抽屉带全屏遮罩；用抽屉自己的「关闭」收起，再测故事流入口。
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "关闭"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('!document.body.innerText.includes("推理过程")'), 5_000, '等待过程抽屉关闭')
  await sleep(300)

  // 玩家发言独立气泡；回复结尾提供分支/重生成图标；右侧提供无文字跳转轨。
  const storyUserBubble = await browser.evaluate<boolean>('!!document.querySelector("[data-story-user]")')
  const messageActionCount = await browser.evaluate<number>('document.querySelectorAll("[data-message-action]").length')
  const turnRailPresent = await browser.evaluate<boolean>('!!document.querySelector("[data-turn-rail]")')
  const turnRailItemCount = await browser.evaluate<number>('document.querySelectorAll("[data-turn-rail-item]").length')
  await browser.shoot(join(outDir, '03a-before-nav.png'))
  if (turnRailPresent) await browser.click('[data-turn-rail-item]')
  await sleep(400)
  const turnRailJumped = await browser.evaluate<boolean>('document.body.innerText.includes("回到最新")')
  await browser.shoot(join(outDir, '03a-story-rail.png'))

  // 用开场回复结尾的「重新生成」图标重写开场（新分支）。
  await browser.evaluate<boolean>(`(() => { const b = document.querySelector('[data-message-action="regenerate"]'); if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("重新生成开场？")'), 5_000, '等待重新生成确认')
  await browser.evaluate<boolean>(`(() => { const dialog = document.querySelector('[aria-label="重新生成开场？"]'); const b = dialog && [...dialog.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "重新生成"); if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("蓝漆")'), 20_000, '等待新开场生成')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]') && document.body.innerText.includes("蓝漆")`), 20_000, '等待新开场提交')
  const openingRewriteVisible = await browser.evaluate<boolean>('document.body.innerText.includes("蓝漆")')
  await browser.click('button[title*="推理过程"]')
  await waitFor(async () => browser.evaluate<boolean>(`[...document.querySelectorAll("aside")].some((item) => (item.innerText || "").includes("推理过程") && (item.innerText || "").includes("新分支"))`), 5_000, '等待重写后的过程面板')
  const rewriteProcessText = await browser.evaluate<string>(`(() => { const asides = [...document.querySelectorAll("aside")]; const panel = asides.find((item) => (item.innerText || "").includes("推理过程")); return panel ? panel.innerText : "" })()`)
  const openingRewriteProcessAppended = rewriteProcessText.includes('新分支：') && rewriteProcessText.includes('开场分支') && rewriteProcessText.includes('生成案件真相') && rewriteProcessText.includes('写开场')
  await browser.shoot(join(outDir, '03b-opening-rewrite.png'))

  // 刷新后应恢复新分支，再从 HUD 返回大厅。
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]') && document.body.innerText.includes("蓝漆")`), 20_000, '刷新后恢复新分支')
  await browser.click('button[title*="推理过程"]')
  await waitFor(async () => browser.evaluate<boolean>(`[...document.querySelectorAll("aside")].some((item) => (item.innerText || "").includes("分支：") && (item.innerText || "").includes("生成案件真相"))`), 10_000, '刷新后打开过程面板')
  const restoredProcess = await browser.evaluate<string>(`(() => { const panel = [...document.querySelectorAll("aside")].find((item) => (item.innerText || "").includes("推理过程")); return panel ? panel.innerText : "" })()`)
  const branchProcessRestored = restoredProcess.includes('分支：') && restoredProcess.includes('生成案件真相') && restoredProcess.includes('写开场')
  const indexedCaseStore = await browser.evaluate<boolean>(`(async () => { const dbs = await indexedDB.databases(); return localStorage.getItem('mystery-cases-v1') === null && dbs.some((db) => db.name === 'mystery-cases-idb') })()`)
  await browser.shoot(join(outDir, '04b-restored-branch-process.png'))
  // 再刷新一次关闭面板，回到 HUD 可点击状态。
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '再次刷新恢复游戏')
  await browser.click('button[title*="返回大厅"]')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("返回大厅？")'), 10_000, '等待返回大厅确认')
  await browser.evaluate<boolean>(`(() => { const dialog = document.querySelector('[aria-label="返回大厅？"]'); const b = dialog && [...dialog.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "返回大厅"); if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>(`document.body.innerText.replaceAll(" ", "").includes("开始游戏") && document.body.innerText.includes("推理游戏引擎")`), 10_000, '等待回到大厅')
  const returnedLobby = await browser.evaluate<boolean>(`document.body.innerText.replaceAll(" ", "").includes("开始游戏") && document.body.innerText.includes("推理游戏引擎")`)
  const hasContinue = await browser.evaluate<boolean>('document.body.innerText.includes("继续上次调查")')
  await sleep(700)
  await browser.shoot(join(outDir, '04-lobby-return.png'))

  // 档案里能展开分支，看到原始分支与开场重写分支。
  await browser.click('button[title*="案件档案"]')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("案件档案")'), 10_000, '等待案件档案')
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "查看分支"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("开场分支") && document.body.innerText.includes("根分支")'), 10_000, '等待档案分支列表')
  const archiveBranches = await browser.evaluate<boolean>('document.body.innerText.includes("开场分支") && document.body.innerText.includes("根分支")')
  const archiveBranchActions = await browser.evaluate<boolean>(`(() => {
    const buttons = [...document.querySelectorAll('button')]
    const exports = buttons.filter((b) => (b.textContent || '').trim() === '导出').length
    const deletes = buttons.filter((b) => (b.textContent || '').trim() === '删除').length
    const renames = buttons.filter((b) => (b.textContent || '').trim() === '重命名').length
    const caseContinue = buttons.some((b) => (b.textContent || '').trim() === '继续')
    return exports >= 2 && deletes >= 2 && renames >= 2 && !caseContinue
  })()`)
  await browser.shoot(join(outDir, '05-archive-branches.png'))
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "收起分支"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('!document.body.innerText.includes("开场分支")'), 5_000, '等待档案分支收起')
  const archiveCollapses = await browser.evaluate<boolean>('!document.body.innerText.includes("开场分支")')

  // 从档案继续当前分支，进入游戏后再验证时间线分支收起。
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "查看分支"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("继续此分支")'), 5_000, '等待重新展开分支')
  await browser.evaluate<boolean>('(() => { const buttons = [...document.querySelectorAll("button")].filter((x) => (x.textContent || "").trim() === "继续此分支"); const b = buttons[buttons.length - 1]; if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 10_000, '等待进入分支')
  await waitFor(async () => browser.evaluate<boolean>('!document.body.innerText.includes("案件档案")'), 5_000, '等待档案关闭')
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "时间线"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("案件时间线")'), 10_000, '等待案件时间线')
  await browser.evaluate<boolean>('(() => { const b = document.querySelector("[data-timeline-checkpoint]"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('!!document.querySelector("[data-timeline-detail]")'), 5_000, '等待 checkpoint 正文展开')
  await browser.evaluate<boolean>('(() => { const b = document.querySelector("[data-timeline-checkpoint]"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('!document.querySelector("[data-timeline-detail]")'), 5_000, '等待 checkpoint 正文收起')
  const checkpointCollapses = await browser.evaluate<boolean>('!document.querySelector("[data-timeline-detail]")')
  await browser.evaluate<boolean>('(() => { const b = document.querySelector("[data-timeline-details-toggle]"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('!document.querySelector("[data-timeline-checkpoint]")'), 5_000, '等待案件时间线详情收起')
  const timelineCollapses = await browser.evaluate<boolean>('!document.querySelector("[data-timeline-checkpoint]")')
  await browser.shoot(join(outDir, '06-timeline-collapsed.png'))
  console.log(JSON.stringify({
    calls,
    noBanner,
    progressTitle: progressTitle.split('\n').slice(0, 8),
    truthRunning,
    reviewRunning,
    truthDone,
    stageOpened,
    progressStageDetailVisible,
    truthRecordedWhileReviewing,
    reviseRunning,
    reviseRecorded,
    reviewFailRecorded,
    openingRunning,
    streamingBodyVisible,
    fullOpening,
    actionStreamingVisible,
    actionLoadingVisible,
    actionFullVisible,
    stagesRecorded,
    turnRecorded,
    storyUserBubble,
    messageActionCount,
    turnRailPresent,
    turnRailItemCount,
    turnRailJumped,
    openingRewriteVisible,
    openingRewriteProcessAppended,
    branchProcessRestored,
    indexedCaseStore,
    returnedLobby,
    archiveBranches,
    archiveBranchActions,
    archiveCollapses,
    checkpointCollapses,
    timelineCollapses,
    hasContinue,
    shots: outDir,
  }, null, 2))
  if (!noBanner || !truthRunning.includes('进行中') || !reviewRunning.includes('进行中') || !truthDone || !stageOpened || !progressStageDetailVisible || !truthRecordedWhileReviewing || !reviseRunning.includes('进行中') || !reviseRecorded || !reviewFailRecorded || !openingRunning.includes('进行中') || !streamingBodyVisible || !fullOpening || !actionStreamingVisible || !actionLoadingVisible || !actionFullVisible || !stagesRecorded || !turnRecorded || !storyUserBubble || messageActionCount < 2 || !turnRailPresent || turnRailItemCount < 1 || !turnRailJumped || !openingRewriteVisible || !openingRewriteProcessAppended || !branchProcessRestored || !indexedCaseStore || !returnedLobby || !hasContinue || !archiveBranches || !archiveBranchActions || !archiveCollapses || !checkpointCollapses || !timelineCollapses) process.exit(1)
} finally {
  await browser.close()
  await new Promise<void>((resolve) => upstream.close(() => resolve()))
}