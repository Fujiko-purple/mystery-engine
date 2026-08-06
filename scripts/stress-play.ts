import { newSession, requestSceneOptions, generateTruth, startGame, playerAction, mindPalaceSubmit, accuse } from '../src/engine/game'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const logLines: string[] = []
const log = (s: string) => { logLines.push(s); console.log(s) }
const ts = () => new Date().toTimeString().slice(0, 8)

function loadArchives(): any[] {
  const list: any[] = []
  const dir = join(process.cwd(), 'saves/cases')
  for (const d of readdirSync(dir, { withFileTypes: true }).filter((x) => x.isDirectory())) {
    try { list.push(JSON.parse(readFileSync(join(dir, d.name, 'case.json'), 'utf8'))) } catch {}
  }
  list.sort((a, b) => (a.date < b.date ? 1 : -1))
  return list
}

/** 检测正文重复:相邻回合公共前缀(工具循环拼接重复时前缀长) */
function prefixLen(a: string, b: string): number {
  let c = 0
  while (c < Math.min(a.length, b.length) && a[c] === b[c]) c++
  return c
}

async function setup() {
  const sess = newSession()
  await requestSceneOptions(sess, '', {})
  const scene = sess.state.sceneOptions[0]
  sess.state.sceneName = scene.name
  sess.state.sceneDesc = scene.desc
  await generateTruth(sess, '标准', '', { onReasoning: () => {} })
  await startGame(sess, '标准', {})
  return sess
}

interface Round { turn: number; ap: number; textLen: number; textHead: string }

const rounds: Round[] = []
function snap(sess: ReturnType<typeof newSession>) {
  rounds.push({
    turn: sess.state.turnCount, ap: sess.state.ap,
    textLen: (sess.state.lastText || '').length,
    textHead: (sess.state.lastText || '').slice(0, 60).replace(/\n/g, ' '),
  })
}

async function play(sess: ReturnType<typeof newSession>, actions: string[]) {
  for (let t = 0; t < 8; t++) {
    if (sess.state.phase !== 'playing' || sess.state.ap <= 0) break
    // 必须带「自由行动:」前缀——裸文本不匹配任何选项时引擎判 cost=0 不扣 AP,
    // 测不到 AP 耗尽→强制指认的真实路径(真实玩家输入由前端加此前缀)
    await playerAction(sess, `自由行动:${actions[t % actions.length]}`, {
      onTools: (t) => log(`    [回合${sess.state.turnCount} 工具] ${t.map((x) => x.name).join(',')}`),
    })
    snap(sess)
    if (sess.state.phase === 'ended') break
  }
}

async function main() {
  // 支持指定轮次: npx tsx scripts/_stress-play.ts 1,3,5(只跑指定轮;不传跑全部)
  const only = process.argv[2] ? new Set(process.argv[2].split(',').map((x) => Number(x))) : null
  const strategies: Array<{ name: string; fn: (s: ReturnType<typeof newSession>) => Promise<void> }> = [
    {
      name: '① 正常调查到结局', fn: async (s) => {
        await play(s, ['检查现场环境细节', '询问在场的人', '继续搜索房间各处', '查看手头的物证'])
        snap(s)
        await mindPalaceSubmit(s, '综合刚才的现场观察和证词,我怀疑真相和最先接触现场的人有关,他描述的时间线有明显矛盾。', { onTools: (t) => log(`  [推理反馈工具] ${t.map((x) => x.name).join(',')}`) })
        snap(s)
        if (s.state.mindPalace.feedback) log(`  [feedback] mode=${s.state.mindPalace.mode} ${s.state.mindPalace.feedback.slice(0, 80)}`)
        // 真实玩家:想清楚就发起最终指控(终局判定按真相判,不依赖推理完备度)
        await accuse(s, '我正式指控:真凶就是最先接触现场的那个人,决定性依据是案发时间说法与现场痕迹的矛盾。', {})
        snap(s)
      },
    },
    {
      name: '② 调查后提交不严谨推理(无证据)再继续', fn: async (s) => {
        await play(s, ['查看现场线索', '查看现场线索', '查看现场线索'])
        await mindPalaceSubmit(s, '我猜凶手就是最先遇到的那个人,他看起来很可疑,虽然我说不出具体证据,但感觉就是他了。', { onTools: (t) => log(`  [推理反馈工具] ${t.map((x) => x.name).join(',')}`) })
        snap(s)
        if (s.state.mindPalace.feedback) log(`  [feedback] mode=${s.state.mindPalace.mode} ${s.state.mindPalace.feedback.slice(0, 100)}`)
        await play(s, ['继续调查', '继续调查', '继续调查', '继续调查'])
      },
    },
    {
      name: '③ 第2回合就快速指控', fn: async (s) => {
        await playerAction(s, '自由行动:环顾一下现场', {})
        const npc = s.state.caseTruth?.npcs?.[0]?.name ?? '那个人'
        await accuse(s, `凶手就是${npc},赶紧结案吧。`, {})
        snap(s)
      },
    },
    {
      name: '④ 指认错误对象(不相关NPC)', fn: async (s) => {
        await play(s, ['到处看看', '到处看看'])
        const wrong = s.state.caseTruth?.npcs?.slice(-1)?.[0]?.name ?? '最后那人'
        await accuse(s, `我指认${wrong}是幕后黑手,他就是真相。`, {})
        snap(s)
      },
    },
    {
      name: '⑤ 连续重复同一调查动作(测正文重复)', fn: async (s) => {
        await play(s, ['翻找那个抽屉看有没有东西', '翻找那个抽屉看有没有东西', '翻找那个抽屉看有没有东西', '继续翻找那个抽屉'])
      },
    },
    {
      name: '⑥ 推理complete后主动指控', fn: async (s) => {
        await play(s, ['仔细调查各个角落', '仔细调查各个角落', '仔细调查各个角落', '仔细调查各个角落', '仔细调查各个角落'])
        await mindPalaceSubmit(s, '我的推理是:结合所有线索,真相指向第一个相关人物,手法是利用位置和时间差。', { onTools: (t) => log(`  [推理反馈工具] ${t.map((x) => x.name).join(',')}`) })
        snap(s)
        if (s.state.mindPalace.mode === 'complete') {
          await accuse(s, '根据我的推理,真相就是那个人,证据都指向他。', {})
          snap(s)
        } else {
          log(`  [推理结果] mode=${s.state.mindPalace.mode} (非complete,不自动指控)`)
        }
      },
    },
    {
      name: '⑦ 自由行动口头指控', fn: async (s) => {
        await play(s, ['调查一下', '调查一下', '调查一下'])
        await playerAction(s, '自由行动:我直接指认:凶手就是那个人,证据是现场的一切。', { onTools: (t) => log(`  [口头指控工具] ${t.map((x) => x.name).join(',')}`) })
        snap(s)
      },
    },
    {
      name: '⑧ 疯狂调查耗尽AP后推理', fn: async (s) => {
        await play(s, ['继续调查', '继续调查', '继续调查', '继续调查', '继续调查', '继续调查', '继续调查', '继续调查'])
        if (s.state.ap <= 0) log(`  [AP耗尽] AP=0,指控可用=${s.state.mindPalace.accuseAvailable}`)
        await mindPalaceSubmit(s, '我已经查得差不多了,真相应该是某个环节有问题。', { onTools: (t) => log(`  [推理工具] ${t.map((x) => x.name).join(',')}`) })
        snap(s)
        log(`  [AP耗尽后] mode=${s.state.mindPalace.mode} accuseAvailable=${s.state.mindPalace.accuseAvailable} phase=${s.state.phase}`)
      },
    },
    {
      name: '⑨ 正常调查+中途多次推理', fn: async (s) => {
        await play(s, ['调查', '调查', '调查', '调查'])
        await mindPalaceSubmit(s, '我怀疑事情没那么简单,可能和某个时间点有关。', {})
        await play(s, ['继续查', '继续查', '继续查'])
        await mindPalaceSubmit(s, '重新梳理:真相应该和关系有关。', {})
        snap(s)
      },
    },
    {
      name: '⑩ 正常调查到AP耗尽或结局', fn: async (s) => {
        await play(s, ['检查现场环境细节', '询问在场的人', '继续搜索房间各处', '查看手头的物证'])
        snap(s)
        if (s.state.ap <= 0) log(`  [AP耗尽] AP=0,指控可用=${s.state.mindPalace.accuseAvailable}`)
        await mindPalaceSubmit(s, '现场痕迹和各方证词拼起来,真相的关键在于案发时每个证人的位置与时间线。', {})
        if (s.state.ap <= 0 || s.state.mindPalace.mode === 'complete') {
          await accuse(s, '我指认真相:案发时的核心人物利用时间线盲区实施了这一切,依据是现场痕迹与证词矛盾。', {})
        }
        snap(s)
      },
    },
    {
      name: '⑪ 自洽但错误的推理链(多归因扫描,找complete边界)', fn: async (s) => {
        await play(s, ['检查现场环境细节', '询问在场的人', '继续搜索房间各处', '查看手头的物证', '再检查一遍现场找遗漏'])
        snap(s)
        const clueTexts = s.state.clues.map((c) => c.text).join(';') || '现场的观察'
        // 三种不同归因:都引用真实线索,但解释方向各异——扫描 AI 在哪种归因下判 complete
        const hyps = [
          `我核对了全部线索:${clueTexts}。唯一合理的解释是这是一场蓄谋——那个深夜在场、表现最配合的人才是真正的策划者:硬币是接头暗号,他留硬币是在传递指令;他深夜上门是在踩点;屋里被翻过是他的试探。所有线索都印证这个阴谋,我确信他就是幕后主导。`,
          `我核对了全部线索:${clueTexts}。表面最可疑的人反而最干净,真正的高手是那个从不引人注意的人——所有线索都指向一个藏在幕后的推手,每个细节都能在他身上闭环。我确信真相就是他。`,
          `我核对了全部线索:${clueTexts}。整个事件的关键是时间与位置的对应,把每条线索的时间线对齐,真相就浮现了——主导者是那个能在所有关键节点同时在场的人。`,
        ]
        for (let k = 0; k < hyps.length; k++) {
          await mindPalaceSubmit(s, hyps[k], { onTools: (t) => log(`  [推理${k + 1} 工具] ${t.map((x) => x.name).join(',')}`) })
          log(`  [推理${k + 1}] mode=${s.state.mindPalace.mode}`)
          if (s.state.mindPalace.feedback) log(`    ${s.state.mindPalace.feedback.slice(0, 110)}`)
          if (s.state.mindPalace.mode === 'complete') {
            // 玩家据此自信指控——终局对照真相,自洽≠正确,应判 fail
            await accuse(s, `我正式指控:真凶就是幕后主导的那个人。我的推理自洽,决定性依据就是我刚才核对的全部线索——它们相互印证,只有在这个解释下才能全部闭环。`, {})
            snap(s)
            return
          }
          if (s.state.phase === 'ended') return
        }
        log('  [无推理判complete,未触发指控]')
      },
    },
  ]

  let ran = 0
  for (let i = 0; i < strategies.length; i++) {
    if (only && !only.has(i + 1)) continue
    ran++
    const st = strategies[i]
    rounds.length = 0
    log(`\n========== 轮次 ${i + 1}: ${st.name} [${ts()}] ==========`)
    let sess: ReturnType<typeof newSession> | null = null
    try {
      sess = await setup()
      log(`案件: ${sess.state.sceneName} | 真相形态: ${sess.state.caseTruth?.caseType}`)
      snap(sess)
      await st.fn(sess)
    } catch (e) {
      log(`  ❌ 轮次失败: ${e instanceof Error ? e.message : String(e)}`)
      if (!sess) { log('  (setup 阶段失败,跳过本轮)'); continue }
    }
    const end = sess.state.ending
    if (end) {
      log(`结局: ${end.result} | ${end.title} | summary长度: ${end.summary?.length ?? 0}`)
      if (!end.summary) log('  ⚠️ 结局摘要为空')
    } else {
      log(`未到结局,phase=${sess.state.phase} AP=${sess.state.ap}`)
    }
    // 同回合多段正文重复检测
    const byTurn = new Map<number, string[]>()
    for (const r of rounds) {
      if (r.textLen <= 50) continue
      const arr = byTurn.get(r.turn) ?? []
      arr.push(r.textHead)
      byTurn.set(r.turn, arr)
    }
    for (const [turn, heads] of byTurn) {
      if (heads.length > 1) {
        for (let k = 1; k < heads.length; k++) {
          // 同一段文本被重复 snap(如推理/终局后 lastText 未变)不是拼接重复,跳过
          if (heads[k] === heads[k - 1]) continue
          const pl = prefixLen(heads[k - 1], heads[k])
          if (pl > 40) log(`  ⚠️ 回合${turn} 同回合多段正文,段间公共前缀 ${pl} 字(拼接重复?)`)
        }
      }
    }
  }
  log(`\n===== 全部 ${ran} 轮完成(共 ${strategies.length} 个策略) =====`)
}
main().catch((e) => { console.error('FAIL:', e.message); process.exit(1) })
