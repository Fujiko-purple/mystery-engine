/**
 * 工具协议:AI 可调用的工具定义(JSON Schema)
 * 引擎的「契约层」—— 工具名、参数、描述在这里固化,
 * 前端展示、LLM 调用、状态机执行三处共用同一份定义。
 */

/** OpenAI 兼容的 function 工具格式 */
export interface LlmTool {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

/** 工具清单:与 state.ts 的 executors 一一对应 */
export const TOOLS: LlmTool[] = [
  {
    type: 'function',
    function: {
      name: 'set_scene_options',
      description:
        '【开局/切换场景】提供三个全新的场景选项(必须 3 个),类别在 日常/悬疑/犯罪 中区分,时代/文化/地点/玩家身份要有显著差异。调用后游戏状态自动重置。',
      parameters: {
        type: 'object',
        properties: {
          options: {
            type: 'array',
            minItems: 3,
            maxItems: 3,
            items: {
              type: 'object',
              properties: {
                category: { type: 'string', enum: ['日常', '悬疑', '犯罪'], description: '场景类别' },
                name: { type: 'string', description: '场景标题,如:雾港旧灯塔' },
                desc: { type: 'string', description: '一两句背景描述,含环境/身份/待解之谜' },
              },
              required: ['category', 'name', 'desc'],
            },
          },
        },
        required: ['options'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'start_game',
      description: '【游戏正式开局】玩家选定场景和难度后,由 AI 调用本工具确认难度并给出初始场景信息。',
      parameters: {
        type: 'object',
        properties: {
          difficulty: { type: 'string', enum: ['简单', '标准', '困难'] },
          sceneName: { type: 'string', description: '开局场景名' },
          sceneDesc: { type: 'string', description: '初始场景一句话简述' },
        },
        required: ['difficulty'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_scene',
      description: '【位置移动】玩家移动到新区域,或环境发生重要变化时,更新场景名与简述。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '新场景名' },
          desc: { type: 'string', description: '场景一句话简述' },
        },
        required: ['name', 'desc'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'spend_ap',
      description:
        '【扣行动点】玩家的行动消耗 AP 时调用。选择 AI 生成的选项(A/B/C/D)按选项标注的 cost 扣(0 或 1);自由行动(玩家输入框)一律消耗 1 AP;仅推理复盘区提交推理为 0 AP(不调用本工具)。',
      parameters: {
        type: 'object',
        properties: {
          amount: { type: 'number', default: 1, description: '消耗数量,通常 1' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'award_ap',
      description:
        '【奖励行动点】仅在玩家触发预设的关键剧情突破点 / 发现定案级关键证据 / 看破核心手法时调用。辅助线索、常规调查不奖励。奖励通知由引擎以 🎯 关键发现! 呈现并自动登记关键线索——严禁在正文中提及「行动点」「奖励」「🎯 关键发现!」等字眼,正文只写发现过程。',
      parameters: {
        type: 'object',
        properties: {
          amount: { type: 'number', default: 1, description: '奖励数量,通常 1,关键突破可 2' },
          reason: { type: 'string', description: '奖励原因,如:识破不在场证明漏洞' },
        },
        required: ['reason'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_clue',
      description:
        '【添加线索】玩家发现新的线索/信息时调用,会进入状态栏并参与线索关系图。单次行动最多 1-2 条。',
      parameters: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            enum: ['物证', '证言', '时间线', '技术数据', '推理', '关键发现'],
            description: '线索分类(决定图标)',
          },
          text: { type: 'string', description: '线索内容,简洁陈述' },
          isKey: { type: 'boolean', default: false, description: '是否定案级关键线索(决定胜利所需的证据)' },
        },
        required: ['category', 'text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_suspicion',
      description: '【添加疑点】玩家注意到但尚未解决的问题时调用,进入状态栏 ❓ 待解疑点。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '疑点内容,一句问句或待查事项' },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'resolve_suspicion',
      description: '【解决疑点】某个疑点已被玩家调查清楚时调用。index 为状态快照中该疑点的编号 [N]。',
      parameters: {
        type: 'object',
        properties: {
          index: { type: 'number', description: '疑点编号(从状态快照获得,从 1 开始)' },
        },
        required: ['index'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_link',
      description:
        '【建立线索关系】两条线索存在因果/矛盾/支持等逻辑关系时调用,引擎据此渲染线索关系图。from/to 为状态快照中线索编号 [N]。',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'number', description: '源线索编号' },
          to: { type: 'number', description: '目标线索编号' },
          relation: {
            type: 'string',
            enum: ['→', '←', '↔', '✓', '⊗', '@', '🗣️', '❓'],
            description: '→指向/←来源于/↔关联/✓支持/⊗矛盾/@位于/🗣️提及/❓可能',
          },
          note: { type: 'string', description: '可选简短注释' },
        },
        required: ['from', 'to', 'relation'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_negative_impact',
      description:
        '【负面影响】玩家做出无证据指控、威胁、强闯、破坏证物等鲁莽行为时调用。积累 3 次游戏以社交失败结束。',
      parameters: {
        type: 'object',
        properties: {
          reason: { type: 'string', description: '原因与后果说明' },
        },
        required: ['reason'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_options',
      description:
        '【设置选项】提供本轮 1-4 个可选行动(如询问某NPC、搜查某处、分析某物)。引擎会自动追加 自由行动/思维殿堂/切换场景 三个固定选项,无需重复提供。',
      parameters: {
        type: 'object',
        properties: {
          options: {
            type: 'array',
            minItems: 1,
            maxItems: 4,
            items: {
              type: 'object',
              properties: {
                text: { type: 'string', description: '行动描述,具体可执行' },
                cost: { type: 'number', enum: [0, 1], default: 1, description: 'AP 消耗,默认 1' },
              },
              required: ['text'],
            },
          },
        },
        required: ['options'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'feedback_mind_palace',
      description:
        '【推理反馈】玩家提交推理后,AI 判定并反馈。guide=方向正确但缺证据(生成新的调查目标);correct=逻辑有漏洞(引用已发现线索反驳);complete=逻辑完备(开放终局判定入口:凶案=指认凶手,谜案/日常=揭示真相)。',
      parameters: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['guide', 'correct', 'complete'] },
          feedback: { type: 'string', description: '反馈正文,引用玩家推理与已有线索' },
        },
        required: ['mode', 'feedback'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_case_outline',
      description:
        '【真相预生成·唯一工具】提交本局完整案件真相大纲。引擎将校验结构并存储,作为本局所有回合的权威设定(GM 导演本)。按故事形态自选 caseType: murder=凶案 / mystery=悬疑谜案 / daily=日常轻推理(无凶手的谜题也算推理,如日常恶作剧)。字段按形态提供:凶案需 murderer+method,日常轻推理可省略。先想清楚再一次性提交,不要重复调用。',
      parameters: {
        type: 'object',
        properties: {
          caseType: {
            type: 'string',
            enum: ['murder', 'mystery', 'daily'],
            description: '案件形态,按故事结构自选(murder 需凶手与手法,daily 可无凶手)',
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
            description: '凶手与动机(仅 murder/mystery 形态)',
          },
          method: {
            type: 'object',
            properties: {
              trick: { type: 'string', description: '手法机制(物理/化学/机械原理,必须可验证)' },
              preparation: { type: 'string', description: '作案准备' },
              sceneEvidence: { type: 'array', items: { type: 'string' }, description: '现场留下的痕迹' },
            },
            required: ['trick'],
            description: '手法机制(仅 murder/mystery 形态)',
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
    },
  },
  {
    type: 'function',
    function: {
      name: 'accuse',
      description:
        '【终局判定】玩家发起终局判定(凶案=指认凶手;谜案=揭穿真相;日常=揭穿谜底)后的终局判定。按 指认对象+结论+决定性依据 三要素判定:正确 → success(胜利);错误或核心逻辑错误 → fail(失败)。',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: '指认对象(凶案:凶手身份;谜案/日常:真相涉及的核心对象)' },
          conclusion: { type: 'string', description: '结论/真相(凶案:手法与动机;日常:谜题的机制与来龙去脉)' },
          evidence: { type: 'string', description: '决定性依据(引用玩家已发现的线索)' },
          result: { type: 'string', enum: ['success', 'fail'] },
          summary: {
            type: 'string',
            description:
              '结局摘要(玩家回看 + 未来防同质化共用):总结 剧情核心/手法诡计/核心人物/结构特点,完整陈述不限定字数(上限约500字)',
          },
        },
        required: ['target', 'conclusion', 'evidence', 'result', 'summary'],
      },
    },
  },
]
