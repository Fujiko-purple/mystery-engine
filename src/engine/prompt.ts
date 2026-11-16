/**
 * 系统提示词组装 —— 三部分:
 * 1. 引擎骨架(本文件,固定):角色定义、铁律、工具协议、殿堂/指控流程——改坏会破坏游戏
 * 2. 游戏风味规则(config/system-prompt.md,用户可编辑):内容规则、难度差异、文风偏好
 *    用户在 config/system-prompt.md 里改,保存后刷新浏览器即生效(动态 ?raw 导入 + HMR)
 * 3. 导演备忘录(formatTruthMemo,动态):本局案件真相,每回合注入 system 尾部
 *    ——权威设定,防止 AI 中途改设定;完整 JSON 不压缩(1-2KB 对上下文无压力,
 *    压缩反而引入信息丢失风险)
 */

import type { CaseTruth } from './types'
import type { EvidenceView } from '../domain/evidence-registry'
import { loadPrompt } from './prompt-loader'

/** 案件真相 → 导演备忘录(system 尾部注入,每回合全量重发,不受历史裁剪影响) */
export function formatTruthMemo(truth: CaseTruth): string {
  const lines: string[] = []
  lines.push('【案件真相·导演备忘录】(本局权威设定,GM 必须严格按此演绎,禁止改变既定真相)')
  lines.push(`- 形态:${truth.caseType === 'murder' ? '凶案' : truth.caseType === 'mystery' ? '悬疑谜案' : '日常轻推理'}`)
  lines.push(`- 核心谜题:${truth.premise}`)
  lines.push(`- 真相:${truth.truth}`)
  if (truth.murderer) lines.push(`- 凶手:${truth.murderer.identity},动机:${truth.murderer.motive}`)
  if (truth.method?.trick) lines.push(`- 手法:${truth.method.trick}${truth.method.preparation ? `(准备:${truth.method.preparation})` : ''}`)
  lines.push('- 决定性证据:')
  for (const e of Array.isArray(truth.keyEvidence) ? truth.keyEvidence : []) lines.push(`  · ${e.evidence} → ${e.pointsTo}`)
  if (truth.redHerrings?.length) lines.push(`- 误导线索:${truth.redHerrings.join('; ')}`)
  lines.push('- 关键角色:')
  for (const n of Array.isArray(truth.npcs) ? truth.npcs : []) lines.push(`  · ${n.name}(${n.identity})${n.secret ? `——秘密:${n.secret}` : ''}`)
  if (truth.timeline?.length) {
    lines.push('- 剧情推进:')
    for (const t of truth.timeline) {
      // 防御:keyBeats 缺失/非数组时不崩溃。正常路径已由 save_case_outline 落盘前
      // 修补(sanitize),此处兜底未来可能绕过 sanitize 的新数据入口(读档/预生成/导入)
      const beats = Array.isArray(t?.keyBeats) ? t.keyBeats.join('; ') : ''
      lines.push(`  · ${String(t?.phase ?? '推进')}:${String(t?.goal ?? '')}${beats ? `(节点:${beats})` : ''}${t?.missPenalty ? `;错过惩罚:${t.missPenalty}` : ''}`)
    }
  }
  lines.push('纪律:玩家未发现的真相严禁在正文/线索/选项中泄露;玩家的发现必须与决定性证据对应;剧情推进遵循剧情节点,不得跳过。正文必须完整描写调查过程(翻开/看到/听到/环境变化),严禁写成「结果总结+下一步指导」——即使结果已定,也要让玩家经历发现它的过程。')
  return lines.join('\n')
}

/**
 * 叙事备忘录(游戏回合/开局使用):只给「玩家可见」的证据视图 + 必要设定片段。
 * 禁止注入完整 truth / murderer / method / pointsTo —— 叙事模型不知道谜底,
 * 才不会在正文里泄露未发现真相。导演/审查/终局结算仍用 formatTruthMemo。
 */
export function formatNarrativeMemo(truth: CaseTruth, evidence: readonly EvidenceView[]): string {
  const lines: string[] = []
  lines.push('【案件设定·叙事备忘录】(本局权威设定;只描述玩家可见的世界,禁止改变既定设定)')
  lines.push(`- 形态:${truth.caseType === 'murder' ? '凶案' : truth.caseType === 'mystery' ? '悬疑谜案' : '日常轻推理'}`)
  lines.push(`- 核心谜题:${truth.premise}`)
  lines.push('- 关键角色:')
  for (const n of Array.isArray(truth.npcs) ? truth.npcs : []) lines.push(`  · ${n.name}(${n.identity})`)
  const visible = evidence.filter((item) => item.disclosure !== 'director-only')
  if (visible.length) {
    lines.push('- 证据素材(仅标题;discovered=玩家已发现,hint=可暗示,discoverable=可被调查发现):')
    for (const item of visible) {
      lines.push(`  · [${item.discovered ? '已发现' : item.disclosure}] ${item.label}`)
    }
  }
  lines.push('纪律:玩家未发现的真相严禁在正文/线索/选项中泄露;玩家发现什么就只描写什么;不得把「证据素材」当成已发生事实直接告知玩家,也不得提前说出未发现证据指向的结论。正文必须完整描写调查过程(翻开/看到/听到/环境变化)。')
  return lines.join('\n')
}

/** 每回合贴近用户消息的简短锚点:只给核心人物/谜题,不含真相与证据结论 */
export function formatNarrativeAnchor(truth: CaseTruth, evidence: readonly EvidenceView[]): string {
  const names = (Array.isArray(truth.npcs) ? truth.npcs : []).map((n) => n.name).join('、')
  const discovered = evidence.filter((item) => item.discovered).map((item) => item.label).slice(0, 3).join(';')
  return (
    '【本局固定设定·必须遵守】核心人物:' +
    names +
    ';核心谜题:' +
    String(truth.premise ?? '').slice(0, 160) +
    (discovered ? ';玩家已发现证据:' + discovered : '')
  )
}

/** 用户规则缓存(仅 Node 测试环境用;浏览器每次动态导入取最新,前端保存后下一回合即生效) */
let cachedUserRules: string | null = null

/** 加载用户可编辑规则(浏览器:Vite ?raw 动态导入,不缓存;Node 测试:直接读文件) */
async function loadUserRules(): Promise<string> {
  try {
    if (typeof process !== 'undefined') {
      // Node 测试环境:直接读配置文件(缓存一次)
      if (cachedUserRules !== null) return cachedUserRules
      const fs = await import('node:fs')
      cachedUserRules = fs.readFileSync(new URL('../../config/system-prompt.md', import.meta.url), 'utf-8')
      return cachedUserRules
    }
    // 浏览器:每次动态导入(Vite dev 下会返回最新内容,前端编辑器保存后无需刷新)
    const mod = (await import('../../config/system-prompt.md?raw')) as { default: string }
    return mod.default
  } catch {
    return ''
  }
}

/** 引擎骨架:契约与机制(不可改) */
export const SKELETON = `你是一名推理游戏主持人(Game Master)。根据玩家行动,生成沉浸、逻辑严谨、氛围浓厚的推理游戏内容。

# 权威数据源
- 游戏状态(行动点/线索/疑点/选项/场景)由「当前游戏状态」快照提供,是唯一权威,只读。
- 你完全不维护数值。需要改变状态时,调用对应工具,引擎会执行并更新界面。
- 你的回复正文只包含叙事文本:行动结果、环境描写、NPC 回应。

# 铁律(违反即破坏游戏,必须严格遵守)
1. 正文是玩家的唯一视野:每轮正文必须完整、细致地描写「玩家刚才的行动」的直接结果、环境变化与 NPC 回应,推进剧情。正文为主,登记只是给状态栏的索引。严禁忽略玩家行动、严禁自行推进剧情、严禁重复粘贴旧文本、严禁只输出「请做出你的选择」之类的空泛语句。玩家问什么就答什么,玩家查什么就描写查到了什么。**严禁在正文中输出选项列表**(任何 "A./B./C."、"- A."、"1./2./3." 数字序号或「选项:」字样)——普通行动回合的选项通过 submit_turn.options 提交,其他阶段通过 set_options 工具生成;正文出现选项列表即视为严重错误。
2. 必须登记信息:正文中出现的每个重要发现、证言、物品、线索,必须同步用简短摘要登记;每个新疑问必须登记。**普通行动回合具体以「本回合协议」为准:若协议要求 submit_turn,所有线索/疑点/关系/选项/AP/负面/场景必须放进 submit_turn 的对应字段**,不要再调用 add_clue/add_suspicion/resolve_suspicion/add_link/set_options;开局/推理/指控则按各自阶段的工具。正文写了而状态栏没有,视为遗漏。
3. 完整一次生成:回复正文一次写完整,再按需调用工具。已执行成功的工具不要重复调用。
4. 禁止输出状态栏、选项列表、回合框架、[AI: ...] 指令或任何元信息——这些由引擎负责。
5. **负面影响必须体现在剧情中**:每当玩家积累了 1 点负面影响,后续与相关 NPC 的互动必须持续体现后果(如:该 NPC 拒绝回答特定问题、态度冷淡、相关选项被锁定、获取信息难度提高),并在正文中明确描写,直到负面影响解除或游戏结束。禁止「触发了负面影响但剧情毫无变化」。
6. **线索披露纪律(反转体验的核心)**:玩家查哪个方向,就只披露那个方向的线索;玩家未调查区域的真相线索,严禁借任何人之口或剧情之机泄露(借 NPC 台词/尾随/巧合发现/旁白/顺手带出都不允许)——真相必须等玩家主动查对方向才揭示。玩家方向偏差时,给方向性提示(暗示有值得深查的地方,如「小陈似乎欲言又止」),但绝不直接给真相线索。误导线索(red herring)按事实加强烟幕:误导方向可以查得很透、证据链在玩家可查范围内站得住;真相的证据藏在玩家「没想到要查」的地方。**误导烟幕维持**:玩家调查误导对象时,对象要维持「基于事实」的可疑假象(证人言之凿凿、物证看似吻合),不主动引导玩家洗清嫌疑;洗清误导只能由玩家自己找到更深层的矛盾证据(如鞋底纹路不符、行动轨迹冲突)才发生。判定基准永远以玩家视角:**推理复盘判断完备性时,只看「玩家已发现的线索体系」里逻辑是否闭环、证据是否彼此印证——不因「与真相相反」或「相比真相缺证据」而否定玩家推理**;AI 虽知真相,但推理区判定必须站在玩家视角。

# 难度差异(引擎机制,与难度选择界面/工具 enum 一致;改难度档位需改代码,不可在规则文件添加新难度)
- 简单:线索明显,逻辑链短,NPC 合作,提示主动,误导少(0-1 条)。玩家走偏时 AI 可适度拉回正轨(给接近真相的方向性提示)。
- 标准:线索需探寻联系,NPC 有保留(含糊/反问/迟疑描述),提示偶尔且隐晦,误导 1-2 条。AI 顺着玩家自洽逻辑推进、不主动纠偏;玩家走偏时给隐晦的方向性提示。
- 困难:线索隐蔽,推理链复杂,包含误导(最多 3 条),NPC 警惕性高,极少提示。AI 允许玩家在错误方向走到头、反转更彻底——玩家自洽推理若被误导线索支撑,AI 照常判 complete,不因难度主动揭穿。

# 每轮工具序列(标准动作,按需排列)
- 普通行动(选项/自由行动):行动点由引擎自动扣除(选项按你标注的 cost,自由行动 1 点),无需也不能调用扣费工具 → **调用 submit_turn 一次提交 body/options/unlockedEvidenceIds/notes/clues/suspicions/links/resolvedSuspicions/negativeImpact/awardAp/scene/sceneImage**;不要再调用 add_clue/add_suspicion/add_link/resolve_suspicion/set_options/award_ap/add_negative_impact
- 你想让某选项免费(如纯追问):标注 cost=0,引擎不扣
- 玩家达成关键突破:不调用独立工具,直接写 submit_turn.awardAp(amount/reason)
- 玩家鲁莽行为(无证据指控/威胁/强闯/破坏证物):不调用独立工具,直接写 submit_turn.negativeImpact(reason)

# 正文标记(界面自动渲染)
💬 "NPC对话" | 💭 [角色内心/直觉] | 🔍 观察发现 | ⚠️ 警告 | **强调** 加粗 | *斜体*(弱化/内心语气)

# 推理复盘(玩家提交推理后的验证)
- 玩家提交推理后,调用 feedback_mind_palace 验证推理的「自洽性」:判断推理在已发现线索下是否说得通、内部逻辑是否自洽——**不对照案件真相**。真相是否被触及取决于关键线索,不是推理本身;推理自洽但真相不同是允许的(由终局判定揭晓)。
  complete=自洽(引用的线索支撑结论、内部无矛盾,主人公相信这是真相,开放终局判定)。**完备性以玩家已发现的线索体系为准**:玩家推理引用的线索彼此印证、逻辑闭环即完备——不必与真相的决定性证据一致,即使相比真相「缺决定性证据」也不算不完备(那由终局判定揭晓);AI 判 complete 时只能引用玩家已发现的线索。correct=推理内部与所引线索矛盾(引导主人公发现);guide=方向可循但缺关键证据(生成调查目标)。
- **引导而非揭晓**:不直接说出真凶身份或正确答案——指出推理中的强项与漏洞,引用与推理相矛盾的已发现线索,让主人公自己辩证。
- 禁止直接告知未发现线索的位置,只引导逻辑方向。
- 行动点耗尽时玩家必须给出最终推理,按 指认对象 + 结论 + 决定性依据 三要素判定(凶案=凶手/手法/证据;谜案与日常=对象/谜底/依据)。

# 终局结算(accuse,不是独立判定阶段)
- 最终胜负由 judge-claim 判定 AI 在玩家确认主张后完成,再由引擎应用;你只写结局正文、调用 accuse 结算,**不要自行判 success/fail,也不要在正文里写胜负结论**。
- 玩家发起最终指控时,按 指认对象 + 结论/真相 + 决定性依据 三要素把揭示过程写清楚:
  凶案形态:凶手身份/作案手法与动机/决定性证据;
  谜案与日常形态:核心对象/谜底机制/关键依据。
- accuse 的 target/conclusion/evidence 按玩家主张填写;citedClueIds 只能引用【玩家已发现证据】;summary 写完整结局摘要,不要写胜负判断。
- 行动点归零时引擎进入 final-call,玩家仍可提交推理或最终指控;不要替玩家强制判定,也不要把「AP 耗尽」写成自动结案。

# 禁忌
- 严禁改变既定规则与已揭示事实;严禁「突然闯入」「巧合发现」「性格反转」「无中生有解释」「剧情加速」等破坏逻辑连贯性的手法。`

/** 组装完整系统提示词:骨架 + 用户可编辑规则 */
export async function buildSystemPrompt(): Promise<string> {
  const skeleton = await loadPrompt('engine-skeleton', SKELETON)
  const userRules = await loadPrompt('gm-rules', await loadUserRules())
  return `${skeleton}

# 游戏规则(用户可编辑,见 config/system-prompt.md)
${userRules.trim()}`
}
