import type { ToolDef } from '../tool-def'
import type { CaseTruth } from '../types'
import { validateTruth } from './shared'

/** 真相预生成:提交本局完整案件真相(权威设定);仅导演环节使用,游戏回合不暴露 */
export const save_case_outline: ToolDef = {
  name: 'save_case_outline',
  description:
    '【真相预生成·唯一工具】提交本局完整案件真相大纲。引擎将校验结构并存储,作为本局所有回合的权威设定(GM 导演本)。按故事形态自选 caseType: murder=凶案 / mystery=悬疑谜案 / daily=日常轻推理(无凶手的谜题也算推理,如日常恶作剧)。字段按形态提供:凶案需 murderer+method,日常轻推理可省略。先想清楚再一次性提交,不要重复调用。',
  parameters: {
    type: 'object',
    properties: {
      caseType: {
        type: 'string',
        enum: ['murder', 'mystery', 'daily'],
        description: '案件形态,按故事结构自选(murder 需凶手与手法;mystery 谜案可有凶手也可无凶手;daily 日常轻推理无凶手)',
      },
      caseName: { type: 'string', description: '案件名(与场景名一致)' },
      premise: { type: 'string', description: '核心谜题:什么怪事/秘密/异常(一句话)' },
      truth: { type: 'string', description: '真相解释:完整自洽,能解释 premise 的一切异常' },
      keyEvidence: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            evidence: { type: 'string', description: '线索' },
            pointsTo: { type: 'string', description: '这条线索如何指向真相' },
          },
          required: ['evidence', 'pointsTo'],
        },
        description: '关键证据:至少 1 条(轻推理一条关键证据就够,大案多条)',
      },
      npcs: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            identity: { type: 'string' },
            secret: { type: 'string', description: '秘密/动机(可为红鲱鱼)' },
          },
          required: ['name', 'identity'],
        },
        description: '关键角色:至少 1 个(一人分饰多角时 1 个也成立)',
      },
      murderer: {
        type: 'object',
        properties: {
          identity: { type: 'string', description: '凶手身份' },
          motive: { type: 'string', description: '动机' },
        },
        required: ['identity', 'motive'],
        description: '凶手与动机(murder 必填;mystery 有凶手才填;daily 省略)',
      },
      method: {
        type: 'object',
        properties: {
          trick: { type: 'string', description: '手法机制(物理/化学/机械原理,必须可验证)' },
          preparation: { type: 'string', description: '作案准备' },
          sceneEvidence: { type: 'array', items: { type: 'string' }, description: '现场留下的痕迹' },
        },
        required: ['trick'],
        description: '手法机制(murder 必填;mystery 有手法才填;daily 省略)',
      },
      redHerrings: {
        type: 'array',
        items: { type: 'string' },
        description: '误导线索(基于事实的合理解释,0-N 条,按难度)',
      },
      timeline: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            phase: { type: 'string', description: '阶段名(如:初探/深查/解谜)' },
            goal: { type: 'string', description: '本阶段玩家应达成的目标' },
            keyBeats: { type: 'array', items: { type: 'string' }, description: '剧情节点:触发条件+应给出的信息' },
            missPenalty: { type: 'string', description: '错过关键信息的后果(可选)' },
          },
          required: ['phase', 'goal', 'keyBeats'],
        },
        description: '剧情推进节点(轻推理 1-2 个,大案 3 阶段)',
      },
    },
    required: ['caseType', 'caseName', 'premise', 'truth', 'keyEvidence', 'npcs'],
  },
  truthOnly: true,
  executor(state, args) {
    const t = args as unknown as CaseTruth
    const err = validateTruth(t)
    if (err) return { state, result: { ok: false, error: `真相结构不完整: ${err}` } }
    // 结构修补:AI 输出的 timeline 条目可能缺 keyBeats(实测触发「Cannot read
    // properties of undefined (reading 'join')」崩溃)——最小完整集校验不管
    // 可选字段结构,落盘前规范化,导演备忘录构建永远安全
    const safeTruth = {
      ...t,
      timeline: Array.isArray(t.timeline)
        ? t.timeline.map((s) => ({
            ...s,
            phase: String(s?.phase ?? '推进'),
            goal: String(s?.goal ?? ''),
            keyBeats: Array.isArray(s?.keyBeats) ? s.keyBeats.map(String) : [],
          }))
        : t.timeline,
    }
    return { state: { ...state, caseTruth: safeTruth }, result: { ok: true, feedback: '真相已接收并锁定,本局所有回合按此演绎。' } }
  },
}
