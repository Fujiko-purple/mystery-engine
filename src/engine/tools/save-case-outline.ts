import type { ToolDef } from '../tool-def'
import type { CaseTruth, CaseAccessPath } from '../types'
import { validateTruth } from './shared'
import { normalizeEvidenceKey } from '../../domain/evidence-registry'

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
            id: { type: 'string', description: '稳定证据 ID(可选;缺省按 ev-1/ev-2… 生成,终局判定与 requiredEvidenceIds 引用它)' },
            evidence: { type: 'string', description: '线索原文/摘要' },
            pointsTo: { type: 'string', description: '这条线索如何指向真相' },
            aliases: { type: 'array', items: { type: 'string' }, description: '证据别名(玩家/线索的不同叫法,供 EvidenceRegistry 匹配)' },
            category: { type: 'string', enum: ['物证', '证言', '时间线', '技术数据', '推理', '关键发现'] },
            unlock: {
              type: 'object',
              properties: {
                requiredEvidenceIds: { type: 'array', items: { type: 'string' } },
                requiredClues: { type: 'array', items: { type: 'string' } },
                requiredActions: { type: 'array', items: { type: 'string' } },
                requiredScene: { type: 'string' },
                requiredNpc: { type: 'string' },
              },
              description: '解锁条件(全部满足才可发现;缺省=初始可发现)',
            },
            accessPaths: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', description: '路径 ID(可选;同一证据内唯一,供设计审查引用)' },
                  sourceType: { type: 'string', enum: ['npc', 'location', 'item_combine'], description: '来源类型:npc=NPC 对话 / location=地点调查 / item_combine=道具组合' },
                  sourceId: { type: 'string', description: '来源 ID(引用 npcs[].name / 场景 / 道具)' },
                  conditionText: { type: 'string', description: '获得该证据的具体条件(设计审查用)' },
                  blockedWhenHostile: { type: 'boolean', description: '该来源敌对时是否阻断(可选;设计审查用)' },
                },
                required: ['sourceType', 'sourceId', 'conditionText'],
              },
              description: '设计期解锁路径(可选):只用于设计审查,不是运行时死锁检测;不要求每条证据都有多条路径,允许单证人/纯物证/无证人',
            },
          },
          required: ['evidence', 'pointsTo'],
        },
        description: '关键证据:至少 1 条(轻推理一条关键证据就够,大案多条);每条尽量给稳定 id 与 aliases',
      },
      minEvidenceFloor: {
        type: 'number',
        description: '终局判定至少需要的已发现证据数(默认 1;简单案件可设 0 明确允许零证据凭结论)',
      },
      npcs: {
        type: 'array',
        minItems: 0,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            identity: { type: 'string' },
            secret: { type: 'string', description: '秘密/动机(可为红鲱鱼)' },
          },
          required: ['name', 'identity'],
        },
        description: '关键角色:可为 0 个(纯物件/无 NPC 的日常解谜);有 NPC 时每人填 name/identity',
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
      targetAliases: {
        type: 'array',
        items: { type: 'string' },
        description: '终局指认对象别名(凶手身份/核心对象的不同叫法;缺省回退 murderer.identity + npcs[].name)',
      },
      conclusionAliases: {
        type: 'array',
        items: { type: 'string' },
        description: '终局结论别名(真相/手法的关键表述;缺省用 truth 文本参与匹配)',
      },
      requiredEvidenceIds: {
        type: 'array',
        items: { type: 'string' },
        description: '终局必须被引用/发现的证据 ID(引用 keyEvidence[].id;缺省=全部 keyEvidence)',
      },
      minimalSolutionPath: {
        type: 'object',
        properties: {
          description: { type: 'string', description: '解法描述:从开场到关键结论的完整步骤' },
          requiredEvidenceIds: { type: 'array', items: { type: 'string' }, description: '该解法必须发现的证据 ID(引用 keyEvidence[].id;零证据凭结论的案件可为空数组)' },
          estimatedAp: { type: 'number', description: '预估 AP 消耗(可选;给出时必须 > 0)' },
        },
        required: ['description', 'requiredEvidenceIds'],
        description: '最小解法路径(可选):必须是「至少一条完整可玩解法」,供设计审查确认在当前难度与 AP 预算内可达;只用于设计审查,不参与运行时判定',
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
    const strings = (value: unknown): string[] | undefined =>
      Array.isArray(value) ? value.map((item) => String(item ?? '').trim()).filter(Boolean) : undefined
    const uniqueStrings = (value: unknown): string[] | undefined => {
      const list = strings(value)
      return list ? [...new Set(list)] : undefined
    }
    // accessPaths 只用于设计审查:落盘前只做 trim + 过滤全空项;
    // sourceType 合法性 / 必填字段由 validateTruth 报错(不做静默丢弃)
    const cleanAccessPaths = (value: unknown): CaseAccessPath[] | undefined => {
      if (!Array.isArray(value)) return undefined
      const out: CaseAccessPath[] = []
      for (const raw of value) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
        const item = raw as Partial<CaseAccessPath>
        const id = String(item.id ?? '').trim()
        const sourceType = String(item.sourceType ?? '').trim()
        const sourceId = String(item.sourceId ?? '').trim()
        const conditionText = String(item.conditionText ?? '').trim()
        if (!id && !sourceType && !sourceId && !conditionText) continue
        out.push({
          ...(id ? { id } : {}),
          sourceType: sourceType as CaseAccessPath['sourceType'],
          sourceId,
          conditionText,
          ...(typeof item.blockedWhenHostile === 'boolean' ? { blockedWhenHostile: item.blockedWhenHostile } : {}),
        })
      }
      return out.length ? out : undefined
    }
    // 证据别名/标题可能撞车(模型常把「河堤」同时给两条证据):先保留 ID/label 的主权,
    // 再按出现顺序保留不冲突的 alias,避免 createEvidenceRegistry 直接抛错导致整局真相失败。
    const normalizedEvidenceIds = t.keyEvidence.map((e, index) => String(e.id ?? '').trim() || `ev-${index + 1}`)
    const reservedEvidenceKeys = new Map<string, string>()
    for (const [index, evidence] of t.keyEvidence.entries()) {
      const id = normalizedEvidenceIds[index]
      for (const raw of [id, String(evidence.evidence ?? '').trim()]) {
        const key = normalizeEvidenceKey(raw)
        if (key && !reservedEvidenceKeys.has(key)) reservedEvidenceKeys.set(key, id)
      }
    }
    const cleanAliases = (value: unknown, id: string): string[] | undefined => {
      const list = uniqueStrings(value)
      if (!list) return undefined
      const kept: string[] = []
      for (const alias of list) {
        const key = normalizeEvidenceKey(alias)
        if (!key) continue
        const owner = reservedEvidenceKeys.get(key)
        if (owner && owner !== id) continue
        if (owner === id) continue
        reservedEvidenceKeys.set(key, id)
        kept.push(alias)
      }
      return kept
    }

    const safeTruth = {
      ...t,
      generated: true,
      // 稳定 ID:显式优先,缺省按 ev-1/ev-2… 生成(与 EvidenceRegistry 完全一致)
      keyEvidence: t.keyEvidence.map((e, index) => {
        const paths = cleanAccessPaths(e.accessPaths)
        const id = normalizedEvidenceIds[index]
        return {
          ...e,
          id,
          aliases: cleanAliases(e.aliases, id),
          ...(paths ? { accessPaths: paths } : {}),
        }
      }),
      targetAliases: strings(t.targetAliases),
      conclusionAliases: strings(t.conclusionAliases),
      requiredEvidenceIds: strings(t.requiredEvidenceIds),
      ...(t.minimalSolutionPath
        ? {
            minimalSolutionPath: {
              description: String(t.minimalSolutionPath.description ?? '').trim(),
              requiredEvidenceIds: uniqueStrings(t.minimalSolutionPath.requiredEvidenceIds) ?? [],
              ...(t.minimalSolutionPath.estimatedAp === undefined ? {} : { estimatedAp: t.minimalSolutionPath.estimatedAp }),
            },
          }
        : {}),
      timeline: Array.isArray(t.timeline)
        ? t.timeline.map((s) => ({
            ...s,
            phase: String(s?.phase ?? '推进'),
            goal: String(s?.goal ?? ''),
            keyBeats: Array.isArray(s?.keyBeats) ? s.keyBeats.map(String) : [],
          }))
        : t.timeline,
    }
    // 新真相 = 新证据图:清空上一局的 discovered / 判定记录,避免重开时继承旧证据状态
    return {
      state: {
        ...state,
        caseTruth: safeTruth,
        evidenceDiscovered: [],
        lastJudgment: null,
        lastSubmitTurnId: undefined,
      },
      result: { ok: true, feedback: '真相已接收并锁定,本局所有回合按此演绎。' },
    }
  },
}
