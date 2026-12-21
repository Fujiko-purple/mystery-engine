/**
 * 引擎边界回归：内联思考不得藏在工具参数/空返回里；开场换初始地点不得把未去过的地方与 NPC 投影进玩家视图。
 */
import assert from 'node:assert/strict'
import { defaultUiTerminology, type CaseBlueprint } from '../src/game/domain/blueprint'
import { createInitialGameState } from '../src/game/domain/state'
import {
  validateReasoningOutput,
  validateReboundOutput,
  validateStartGameOutput,
  validateSubmitTurnOutput,
} from '../src/game/engine/format-contracts'
import {
  EmptyGenerationError,
  isEmptyStageOutput,
  runWithFormatRepair,
  sanitizeStageOutput,
  singleToolArgs,
  stageOutputOf,
  type StageOutput,
} from '../src/game/engine/format-repair'
import { toPlayerView } from '../src/game/engine/projection'
import { applyStartGame } from '../src/game/engine/state-reducer'
import { parseOpenAiResponse } from '../src/game/runtime/llm-http'

let passed = 0
const SENTINEL = 'SECRET_SOLUTION_SENTINEL'
// 标签用拼接生成，避免测试源码自身被当作内联思考处理。
const OPEN_TAG = '<' + 'think>'
const CLOSE_TAG = '</' + 'think>'
const wrap = (secret: string) => OPEN_TAG + secret + CLOSE_TAG
function check(name: string, fn: () => void): void {
  try { fn(); passed += 1; console.log('  ✅ ' + name) } catch (error) { console.error('  ❌ ' + name); throw error }
}

const onlyTurnArgs = (args: Record<string, unknown>): StageOutput => ({ content: '', toolCalls: [{ name: 'submit_turn', args }] })

check('submit_turn.body 里的内联思考被剥掉，后续 options 里的标签也不会落盘', () => {
  const result = validateSubmitTurnOutput(onlyTurnArgs({
    body: '  你推开门。' + wrap(SENTINEL) + ' 雨声灌进来。',
    options: ['观察四周', '追问' + wrap(SENTINEL)],
  }))
  assert.equal(result.ok, true)
  const value = result.value!
  assert.equal(value.body, '你推开门。雨声灌进来。')
  assert.equal(value.args.body, value.body)
  assert.ok(!JSON.stringify(value).includes(SENTINEL))
})

check('start_game.body 的内联思考不会成为开场正文', () => {
  const result = validateStartGameOutput({ content: '', toolCalls: [{ name: 'start_game', args: { body: ' ' + wrap(SENTINEL) + ' 真正的开场。', options: ['看看周围'] } }] })
  assert.equal(result.ok, true)
  assert.equal(result.value!.body, '真正的开场。')
  assert.ok(!JSON.stringify(result.value!.args).includes(SENTINEL))
})

check('feedback_mind_palace.feedback 的内联思考不会成为复盘正文', () => {
  const result = validateReasoningOutput({ content: '', toolCalls: [{ name: 'feedback_mind_palace', args: { mode: 'guide', feedback: '' + wrap(SENTINEL) + ' 你的推理方向正确。' } }] })
  assert.equal(result.ok, true)
  assert.equal(result.value!.feedback, '你的推理方向正确。')
  assert.ok(!JSON.stringify(result.value).includes(SENTINEL))
})

check('回弹 body 与 riskDelta.reason 的内联思考被剥掉', () => {
  const result = validateReboundOutput(onlyTurnArgs({
    body: '' + wrap(SENTINEL) + ' 现场安静下来。',
    options: ['继续'],
    consequenceType: 'reaction',
    riskDelta: { delta: 0, reason: '' + wrap(SENTINEL) + ' 玩家只是正常追问' },
  }), { risk: 0, maxRisk: 4 })
  assert.equal(result.ok, true)
  assert.equal(result.value!.body, '现场安静下来。')
  assert.equal(result.value!.riskReason, '玩家只是正常追问')
  assert.ok(!JSON.stringify(result.value).includes(SENTINEL))
})

check('深度清洗覆盖数组/嵌套对象，正常输出返回原引用', () => {
  const cleanArgs = { body: '正常正文', nested: { text: '没有标签' }, list: ['a', 'b'] }
  const cleanOutput: StageOutput = { content: '正常正文', toolCalls: [{ name: 'submit_turn', args: cleanArgs }] }
  assert.equal(sanitizeStageOutput(cleanOutput), cleanOutput)
  assert.equal(singleToolArgs(cleanOutput, 'submit_turn'), cleanArgs)
  const dirtyArgs = { body: '' + wrap(SENTINEL) + '正文', nested: { text: '前' + wrap(SENTINEL) + '后' }, list: ['正常', 'x' + wrap(SENTINEL)] }
  const cleaned = singleToolArgs({ content: '', toolCalls: [{ name: 'submit_turn', args: dirtyArgs }] }, 'submit_turn')!
  assert.deepEqual(cleaned, { body: '正文', nested: { text: '前后' }, list: ['正常', 'x'] })
  assert.equal(dirtyArgs.body, '' + wrap(SENTINEL) + '正文', '原入参不能被就地改写')
})

// 顶层 await：只有思考的主输出必须在调用修复模型之前抛 EmptyGenerationError
{
  const onlyThink: StageOutput = { content: wrap(SENTINEL + '只有草稿，没有正文'), toolCalls: [] }
  assert.equal(isEmptyStageOutput(onlyThink), true)
  let repairCalls = 0
  let thrown: unknown = null
  try {
    await runWithFormatRepair({
      stage: 'turn', label: '行动回合', title: '行动回合', tools: [], messages: [], systemPrompt: '', preserveFields: [], autoRepairLimit: 1,
      primary: async () => onlyThink,
      callRepair: async () => { repairCalls += 1; return onlyTurnArgs({ body: '修复模型擅自新写的一整段剧情' }) },
      validate: validateSubmitTurnOutput,
    })
  } catch (error) { thrown = error }
  check('只有思考的主输出抛 EmptyGenerationError 且修复调用次数为 0', () => {
    assert.ok(thrown instanceof EmptyGenerationError)
    assert.equal(repairCalls, 0)
  })
}

// 开场显式换到 loc-2：只应看到 loc-2 与在那里出场的 npc-2
{
  const blueprint = {
    uiTerminology: defaultUiTerminology('mystery'),
    premise: {
      sceneName: '前厅', sceneDesc: '前厅的灯亮着。', openingHook: '谁在里间？', initialLocationId: 'loc-1',
      protagonist: { role: '来取物的访客', connection: '受朋友委托', stake: '要找到寄存的盒子', access: '可以进出前厅', limits: '没进过里间' },
    },
    locations: [
      { id: 'loc-1', name: '前厅', publicDesc: '前厅陈设', hiddenDetails: '前厅暗格', connectedIds: ['loc-2'] },
      { id: 'loc-2', name: '里间', publicDesc: '里间陈设', hiddenDetails: '里间真相', connectedIds: ['loc-1'] },
    ],
    npcs: [
      { id: 'npc-1', name: '前厅人物', publicIdentity: '前厅知情者', initialLocationId: 'loc-1', initialAttitude: 'guarded' },
      { id: 'npc-2', name: '里间人物', publicIdentity: '里间见证者', initialLocationId: 'loc-2', initialAttitude: 'cooperative' },
    ],
    riskRules: { maxRisk: 4, protectedActions: [], triggers: [] },
  } as unknown as CaseBlueprint
  const base = createInitialGameState(blueprint, '标准')
  const started = applyStartGame(base, blueprint, { body: '你推开里间的门，看见她正站在窗边。', options: ['观察里间'], sceneLocationId: 'loc-2' })
  const view = toPlayerView({ blueprint, state: started })!
  check('开场换到 loc-2 后 visitedLocationIds 只含 loc-2', () => {
    assert.deepEqual(started.visitedLocationIds, ['loc-2'])
    assert.equal(started.currentLocationId, 'loc-2')
  })
  check('开场换地点后 met 只按实际开场地点推导', () => {
    assert.equal(started.npcStates['npc-1'].met, false)
    assert.equal(started.npcStates['npc-2'].met, true)
  })
  check('PlayerView 不泄露没去过的地点和没见面的 NPC', () => {
    assert.deepEqual(view.locations.map((item) => item.id), ['loc-2'])
    assert.deepEqual(view.npcs.map((item) => item.id), ['npc-2'])
    assert.ok(!JSON.stringify(view).includes('前厅人物'))
  })
}

// 合法 JSON 的非对象工具参数（arguments:"null"/[]/123）不得把校验器打成 TypeError
{
  const parsed = parseOpenAiResponse({ choices: [{ message: { content: null, tool_calls: [{ id: 'tc-1', type: 'function', function: { name: 'start_game', arguments: 'null' } }] }, finish_reason: 'tool_calls' }] })
  check('OpenAI 响应里 arguments=null 归一为对象参数，而不是 falsy 值', () => {
    assert.deepEqual(parsed.toolCalls[0].args, {})
    const validation = validateStartGameOutput(stageOutputOf(parsed))
    assert.equal(validation.ok, false)
    assert.ok(validation.issues.length > 0 && validation.issues.every((issue) => typeof issue.code === 'string'))
  })
  const invalid: StageOutput = { content: '', toolCalls: [{ name: 'start_game', args: null as unknown as Record<string, unknown> }] }
  let repaired: Awaited<ReturnType<typeof runWithFormatRepair<ReturnType<typeof validateStartGameOutput> extends never ? never : any>>> | null = null
  let repairCalls = 0
  try {
    repaired = await runWithFormatRepair({
      stage: 'opening', label: '开场', title: '开场', tools: [], messages: [], systemPrompt: '', preserveFields: [], autoRepairLimit: 1,
      primary: async () => invalid,
      callRepair: async () => { repairCalls += 1; return { content: '', toolCalls: [{ name: 'start_game', args: { body: '开场正文', options: ['看看周围'] } }] } },
      validate: validateStartGameOutput,
    })
  } catch (error) { console.error(error); throw error }
  check('非对象工具参数走结构化校验并可由修复模型修回（不抛 TypeError）', () => {
    assert.equal(repairCalls, 1)
    assert.equal(repaired!.status, 'repaired')
    assert.equal(repaired!.value.body, '开场正文')
  })
}

console.log('结果: ' + passed + ' 通过 / 0 失败（共 ' + passed + ' 条断言）')
