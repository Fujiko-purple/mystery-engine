/** 线索图 Graph Artist 纯逻辑测试 */
import type { Clue, ClueLink } from '../src/engine/types'
import { fallbackClueGraph, parseClueGraph } from '../src/governance/clue-graph'

let pass = 0
let fail = 0
function check(label: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + label) }
  else { fail++; console.log('  ❌ ' + label + ' ' + detail) }
}

const clues: Clue[] = [
  { id: 'c1', category: '物证', text: '透镜上有新鲜折痕', isKey: true, isNew: false },
  { id: 'c2', category: '证言', text: '守塔人说昨夜无人靠近', isKey: false, isNew: false },
]
const links: ClueLink[] = [{ fromId: 'c1', toId: 'c2', relation: '⊗', note: '矛盾', isNew: false }]

const fb = fallbackClueGraph(clues, links)
check('fallback 保留全部节点', fb.nodes.length === 2)
check('fallback 保留已有关系', fb.edges.length === 1)

const valid = parseClueGraph(JSON.stringify({ version: 1, nodes: [{ id: 'c1', label: '折痕', category: '物证', importance: 0.9, group: '现场' }], edges: [], suggestedLayout: { direction: 'LR', clusters: ['现场'] } }), clues)
check('合法 JSON 可解析', !!valid && valid.nodes[0].id === 'c1')
const invalid = parseClueGraph(JSON.stringify({ nodes: [{ id: 'ghost', label: '编造' }] }), clues)
check('未知 clue id 被拒绝', invalid === null)
const edgeInvalid = parseClueGraph(JSON.stringify({ nodes: [{ id: 'c1', label: 'x' }], edges: [{ from: 'c1', to: 'ghost', relation: '→' }] }), clues)
check('未知边被过滤', !!edgeInvalid && edgeInvalid.edges.length === 0)

console.log('\n========== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ==========')
if (fail > 0) process.exit(1)
