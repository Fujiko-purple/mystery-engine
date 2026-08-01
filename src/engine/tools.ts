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
        '【扣行动点】玩家的行动消耗 AP 时调用。注意:选择 AI 生成的选项(A/B/C/D)和普通自由行动默认消耗 1 AP;若玩家只是追问/检视已获物品/重复调查,不调用本工具(0 AP)。',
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
        '【奖励行动点】仅在玩家触发预设的关键剧情突破点 / 发现定案级关键证据 / 看破核心手法时调用。辅助线索、常规调查不奖励。通知文本由引擎以 🎯 关键发现! 呈现。',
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
        '【思维殿堂反馈】玩家在思维殿堂提交推理后,AI 判定并反馈。guide=方向正确但缺证据(生成新的调查目标);correct=逻辑有漏洞(引用已发现线索反驳);complete=逻辑完备(给出指认凶手入口)。',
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
      name: 'accuse',
      description: '【最终指控】玩家指认凶手后的终局判定。正确指认凶手/手法/决定性证据 → success(胜利);指认错误或核心逻辑错误 → fail(失败)。',
      parameters: {
        type: 'object',
        properties: {
          result: { type: 'string', enum: ['success', 'fail'] },
          summary: { type: 'string', description: '真相揭示或失败原因的描述' },
        },
        required: ['result', 'summary'],
      },
    },
  },
]
