import { readFileSync } from 'node:fs'
const keyData = JSON.parse(readFileSync(process.env.V4_KEY_FILE ?? 'D:/ai_ds/workbuddy2api-panel/data/api_keys.json', 'utf8')) as { keys?: Array<{ secret?: string; enabled?: boolean }> }
const secret = keyData.keys?.find((item) => item.enabled && item.secret)?.secret
if (!secret) throw new Error('no key')
process.env.LLM_ENDPOINT = process.env.V4_LLM_ENDPOINT ?? 'http://127.0.0.1:7863/v1/chat/completions'
process.env.LLM_MODEL = process.env.V4_LLM_MODEL ?? 'cn:deepseek-v4.1-flash'
process.env.LLM_API_KEY = secret
process.env.GAME_DEBUG_CALLS = '1'
const controller = await import('../src/game/runtime/game-controller')
const session = controller.newGameSession()
session.selectedCaseName = '三号柜的空白借条'
session.state = { ...session.state, phase: 'difficulty-select', sceneName: '放学后的图书馆', sceneDesc: '十月末的傍晚，夕阳斜进校图书馆。管理员梁予晴正把还书车推回三号柜，学生周知夏却坚称昨天下午还看见那本《海边的旧信》在架上，此刻只剩一张空白借条夹在书位。' }
const started = Date.now()
await controller.generateBlueprint(session, '标准')
console.log('BLUEPRINT', session.blueprint?.caseName, session.blueprint?.keyEvidence.length, 'ms', Date.now() - started)
await controller.startGame(session)
console.log('OPENING', session.state.phase, session.state.options.length, session.transcript.length, 'body', session.transcript[0]?.narratorBody.slice(0, 40))
console.log('VIEW_RISK', controller.playerView(session)?.risk, controller.playerView(session)?.maxRisk)
