/**
 * 设置 · 运行流程拓扑图（节点 / 连线定义与画布）。从 SettingsPanels.tsx 原样拆出。
 */

import { useEffect, useRef, useState } from 'react'
import { firstEnabledModelId, loadLlmProfiles, loadLlmRouting, saveLlmRouting } from '../../../config'
import { Icon } from '../../../ui/Icon'
import { isStageId, stageShortName } from '../../domain/stage-meta'
import { FORMAT_CONTRACT_LIST } from '../../engine/format-contracts'
import { getStageToolDefs, getStageTools } from '../../engine/tool-defs'
import { PROMPT_DEFS } from '../../prompts'
import {
  listPromptVersions,
  readPromptActive,
  readPromptVersion,
  writePromptActive,
  writePromptVersion,
} from '../../runtime/content-client'
import {
  getContentPromptDefault,
  notePromptActiveVersion,
  setContentPromptDefault,
} from '../../runtime/prompt-content'
import { useGameStore } from '../../store'

type FlowTone = 'setup' | 'truth' | 'play' | 'side' | 'end' | 'player'
type FlowNodeKind = 'stage' | 'validator' | 'ai' | 'revalidate' | 'pass' | 'choice' | 'outcome' | 'note'

interface FlowNodeDef {
  id: string
  /** 非阶段节点的手写标题；阶段节点留空，由 STAGE_META 的短名填充。 */
  label?: string
  /** 图里需要更具体说法的阶段节点（例如「格式修复 AI」）。 */
  labelOverride?: string
  desc: string
  phase: string
  tone: FlowTone
  kind?: FlowNodeKind
  /** 该节点对应的模型 / 提示词阶段；格式修复节点为 format_repair。 */
  stage?: string
  x: number
  y: number
  w: number
  h: number
}

/** 解析后的节点：label 一定存在，渲染层不用再判空。 */
interface FlowNode extends FlowNodeDef {
  label: string
}

interface FlowEdgeDef {
  from: string
  to: string
  label?: string
  labelX?: number
  labelY?: number
  dashed?: boolean
  tone?: FlowTone | 'validator' | 'ai' | 'revalidate' | 'pass' | 'choice' | 'amber' | 'violet' | 'emerald'
  /** 显式路径：用于回环与绕开节点的长边。 */
  d?: string
  /** 折线拐点：自动生成圆角正交路径，优先于 d。 */
  points?: Array<[number, number]>
}

const FLOW_NODE_DEFS: FlowNodeDef[] = [
  // 主流程（左侧主脊，从上到下）：节点间距按 120/140 递增，给连线和标签留出通道。
  { id: 'scene_generate', desc: '生成 3 份卷宗候选', phase: 'lobby', tone: 'setup', x: 60, y: 20, w: 220, h: 84 },
  { id: 'scene_select', label: '选择卷宗', desc: '玩家选择案件与场景', phase: 'scene-select', tone: 'player', x: 60, y: 140, w: 220, h: 84 },
  { id: 'difficulty_select', label: '选择难度', desc: '决定风险带与生成取向', phase: 'difficulty-select', tone: 'player', x: 60, y: 260, w: 220, h: 84 },
  { id: 'truth_generate', desc: '生成完整 CaseBlueprint', phase: 'difficulty-select', tone: 'truth', x: 60, y: 380, w: 220, h: 84 },
  { id: 'truth_review', desc: '独立审查八条契约', phase: 'difficulty-select', tone: 'truth', x: 60, y: 500, w: 220, h: 84 },
  { id: 'opening', desc: '开场正文 + 首批状态', phase: 'playing', tone: 'play', x: 60, y: 700, w: 220, h: 84 },
  { id: 'turn', desc: '调查、询问、移动、对峙', phase: 'playing', tone: 'play', x: 60, y: 840, w: 220, h: 84 },
  { id: 'accuse', desc: '主张理解 + 语义裁决 + 确认', phase: 'playing', tone: 'end', x: 60, y: 980, w: 220, h: 84 },
  { id: 'accusation_rebound', desc: '驳回后的现场反应 + Risk + 后果', phase: 'playing', tone: 'end', x: 60, y: 1120, w: 220, h: 84 },
  { id: 'epilogue', desc: '按结局写余韵', phase: 'ended', tone: 'end', x: 60, y: 1320, w: 220, h: 84 },
  // 侧分支（右列）：修正 / 补全 / 复盘，与主脊保持 100px 横向间隔。
  { id: 'truth_revise', desc: '按意见定向修正', phase: 'difficulty-select', tone: 'truth', x: 380, y: 500, w: 220, h: 84 },
  { id: 'state_sync', desc: '漏填字段补 JSON；格式错也走修复', phase: 'playing', tone: 'side', x: 380, y: 840, w: 220, h: 84 },
  { id: 'reasoning', desc: '思维殿堂，不推进回合', phase: 'playing', tone: 'side', x: 380, y: 980, w: 220, h: 84 },
  // 公共校验 / 修复路径（从左侧大框延伸出去）
  { id: 'validator', label: '程序格式校验', desc: '当前阶段 validator：字段 / 枚举 / 工具调用 / ID / 正文。', phase: '', tone: 'side', kind: 'validator', x: 700, y: 360, w: 200, h: 90 },
  { id: 'format_repair', labelOverride: '格式修复 AI', desc: '独立调用 · promptId=format-repair · 沿用原阶段工具 · 只改结构。', phase: '', tone: 'truth', kind: 'ai', stage: 'format_repair', x: 960, y: 355, w: 220, h: 100 },
  { id: 'revalidate', label: '再校验', desc: '同一套 validator 再跑一次；仍失败才交给玩家。', phase: '', tone: 'side', kind: 'revalidate', x: 1230, y: 360, w: 180, h: 90 },
  { id: 'repair-pass', label: '通过 → 继续', desc: '进入原阶段后续：审查 / reducer / 锁定 / 下一阶段。', phase: '', tone: 'play', kind: 'pass', x: 960, y: 260, w: 220, h: 80 },
  { id: 'repair-choice', label: '玩家选择', desc: '再修复一次\n重新生成这一阶段\n取消 / 返回', phase: '', tone: 'end', kind: 'choice', x: 1510, y: 380, w: 220, h: 150 },
  { id: 'repair-outcome', label: '重新生成 / 取消', desc: '换一批 / 重跑本回合（新分支）/ 返回上一阶段。', phase: '', tone: 'side', kind: 'outcome', x: 1510, y: 620, w: 220, h: 64 },
]

/**
 * 阶段节点的标题从注册表取，只有非阶段节点保留手写 label。
 * 这样改 STAGE_META 的短名时，流程图不会停留在旧文案。
 */
const FLOW_NODES: FlowNode[] = FLOW_NODE_DEFS.map((node) => ({
  ...node,
  label: node.labelOverride ?? (isStageId(node.id) ? stageShortName(node.id) : (node.label ?? node.id)),
}))

const FLOW_EDGES: FlowEdgeDef[] = [
  // 主脊：一条直线向下，标签贴在节点之间的空白带里。
  { from: 'scene_generate', to: 'scene_select', tone: 'setup' },
  { from: 'scene_select', to: 'difficulty_select', tone: 'player' },
  { from: 'difficulty_select', to: 'truth_generate', tone: 'setup' },
  { from: 'truth_generate', to: 'truth_review', tone: 'truth' },
  { from: 'truth_review', to: 'opening', label: 'PASS', labelX: 170, labelY: 642, tone: 'emerald' },
  // 审查失败 → 修正 → 回到审查：走节点上方，避开主脊。
  { from: 'truth_review', to: 'truth_revise', label: 'FAIL', labelX: 330, labelY: 518, tone: 'amber' },
  // 修正 → 重审：从两个节点的下沿绕行，避免横线穿过 truth_generate 的底部。
  { from: 'truth_revise', to: 'truth_review', points: [[490, 584], [490, 630], [210, 630], [210, 584]], label: '修正后重审', labelX: 350, labelY: 616, dashed: true, tone: 'violet' },
  { from: 'opening', to: 'turn', tone: 'play' },
  // 回合侧分支：状态补全走右侧短横线；推理复盘走节点下方再绕回，不穿主脊。
  { from: 'turn', to: 'state_sync', points: [[280, 882], [380, 882]], label: '漏字段时', labelX: 330, labelY: 860, dashed: true, tone: 'amber' },
  { from: 'turn', to: 'reasoning', points: [[240, 924], [240, 952], [360, 952], [360, 1022], [380, 1022]], label: '随时复盘', labelX: 320, labelY: 972, dashed: true, tone: 'amber' },
  { from: 'turn', to: 'accuse', tone: 'play' },
  // 终局分叉：裁决 → 回弹（主脊下段）；win / 证据不足走右侧旁路直接到后日谈。
  { from: 'accuse', to: 'accusation_rebound', points: [[140, 1064], [140, 1120]], label: '证据够但指错', labelX: 205, labelY: 1092, dashed: true, tone: 'amber' },
  { from: 'accuse', to: 'epilogue', points: [[280, 1000], [320, 1000], [320, 1362], [280, 1362]], label: 'win / 证据不足', labelX: 350, labelY: 1230, tone: 'end' },
  // 回弹 → 回到游戏（最左回环）；回弹 → 结案 / 社死（主脊继续向下）。
  { from: 'accusation_rebound', to: 'turn', points: [[60, 1162], [30, 1162], [30, 882], [60, 882]], label: '还能继续', labelX: 60, labelY: 960, dashed: true, tone: 'violet' },
  { from: 'accusation_rebound', to: 'epilogue', points: [[140, 1204], [140, 1320]], label: '结案 / 社死', labelX: 205, labelY: 1262, dashed: true, tone: 'end' },
  // Risk 触顶：最左侧独立通道，绕开回弹回环，从后日谈顶部进入。
  { from: 'turn', to: 'epilogue', points: [[60, 860], [15, 860], [15, 1280], [100, 1280], [100, 1320]], label: 'risk 触顶', labelX: 90, labelY: 1280, dashed: true, tone: 'amber' },
  // 公共校验 / 修复路径
  { from: 'validator', to: 'format_repair', label: '失败', labelX: 930, labelY: 393, tone: 'ai' },
  { from: 'format_repair', to: 'revalidate', label: '结果', labelX: 1205, labelY: 393, tone: 'ai' },
  { from: 'validator', to: 'repair-pass', points: [[800, 360], [800, 300], [960, 300]], label: '通过', labelX: 880, labelY: 288, tone: 'pass' },
  { from: 'revalidate', to: 'repair-pass', points: [[1320, 360], [1320, 300], [1180, 300]], label: '通过', labelX: 1250, labelY: 288, tone: 'pass' },
  { from: 'revalidate', to: 'repair-choice', points: [[1410, 405], [1510, 405]], label: '仍失败', labelX: 1460, labelY: 393, tone: 'amber' },
  { from: 'repair-choice', to: 'format_repair', points: [[1510, 470], [1470, 470], [1470, 560], [1070, 560], [1070, 455]], label: '再修复一次（不限次数）', labelX: 1245, labelY: 548, dashed: true, tone: 'violet' },
  { from: 'repair-choice', to: 'repair-outcome', label: '重新生成 / 取消', labelX: 1620, labelY: 575, tone: 'amber' },
]

const FLOW_WIDTH = 1770
// 主脊拉长到 1400+，避免裁决 / 回弹 / 后日谈挤在同一屏高度里。
const FLOW_HEIGHT = 1440

const FLOW_EDGE_COLOR: Record<string, string> = {
  setup: 'rgba(148,163,184,0.55)',
  truth: 'rgba(167,139,250,0.65)',
  play: 'rgba(52,211,153,0.65)',
  side: 'rgba(251,191,36,0.6)',
  end: 'rgba(251,191,36,0.7)',
  player: 'rgba(56,189,248,0.65)',
  validator: 'rgba(34,211,238,0.72)',
  ai: 'rgba(167,139,250,0.75)',
  revalidate: 'rgba(34,211,238,0.72)',
  pass: 'rgba(52,211,153,0.75)',
  choice: 'rgba(251,191,36,0.75)',
  amber: 'rgba(251,191,36,0.75)',
  violet: 'rgba(167,139,250,0.75)',
  emerald: 'rgba(52,211,153,0.75)',
}

const FLOW_NODE_STYLE: Record<FlowTone, string> = {
  setup: 'border-slate-700/80 bg-slate-950/90 hover:border-slate-500',
  truth: 'border-violet-500/35 bg-violet-500/5 hover:border-violet-400/60',
  play: 'border-emerald-500/30 bg-emerald-500/5 hover:border-emerald-400/60',
  side: 'border-dashed border-slate-700 bg-slate-950/75 hover:border-slate-500',
  end: 'border-amber-500/40 bg-amber-500/5 hover:border-amber-400/60',
  player: 'border-sky-500/40 bg-sky-500/5 hover:border-sky-400/60',
}

const FLOW_LANE_STYLE: Record<Exclude<FlowNodeKind, 'stage'>, string> = {
  validator: 'border-cyan-500/40 bg-cyan-500/10 hover:border-cyan-400/60',
  ai: 'border-violet-500/50 bg-violet-500/10 hover:border-violet-400/70',
  revalidate: 'border-cyan-500/40 bg-cyan-500/10 hover:border-cyan-400/60',
  pass: 'border-emerald-500/30 bg-emerald-500/5 hover:border-emerald-400/60',
  choice: 'border-amber-500/50 bg-amber-500/10 hover:border-amber-400/70',
  outcome: 'border-slate-700 bg-slate-950/80 hover:border-slate-500',
  note: 'border-dashed border-slate-700 bg-slate-950/60 hover:border-slate-500',
}

function nodeById(id: string): FlowNodeDef | null {
  return FLOW_NODES.find((node) => node.id === id) ?? null
}

/** 圆角正交折线：用于回环和侧向分支，避免贝塞尔曲线互相穿插。 */
function roundedPolyline(points: Array<[number, number]>, radius = 10): string {
  if (points.length < 2) return ''
  const parts: string[] = ['M ' + points[0][0] + ' ' + points[0][1]]
  for (let i = 1; i < points.length - 1; i++) {
    const [x0, y0] = points[i - 1]
    const [x1, y1] = points[i]
    const [x2, y2] = points[i + 1]
    const d1 = Math.hypot(x1 - x0, y1 - y0)
    const d2 = Math.hypot(x2 - x1, y2 - y1)
    if (d1 === 0 || d2 === 0) continue
    const r = Math.min(radius, d1 / 2, d2 / 2)
    const u1x = (x1 - x0) / d1
    const u1y = (y1 - y0) / d1
    const u2x = (x2 - x1) / d2
    const u2y = (y2 - y1) / d2
    const p1x = x1 - u1x * r
    const p1y = y1 - u1y * r
    const p2x = x1 + u2x * r
    const p2y = y1 + u2y * r
    parts.push('L ' + p1x + ' ' + p1y)
    parts.push('Q ' + x1 + ' ' + y1 + ' ' + p2x + ' ' + p2y)
  }
  const last = points[points.length - 1]
  parts.push('L ' + last[0] + ' ' + last[1])
  return parts.join(' ')
}

function edgePath(from: FlowNodeDef, to: FlowNodeDef): string {
  const x1 = from.x + from.w
  const y1 = from.y + from.h / 2
  const x2 = to.x
  const y2 = to.y + to.h / 2
  if (to.y > from.y + from.h && to.x < from.x + from.w) {
    const cx = from.x + from.w / 2
    return 'M ' + (from.x + from.w / 2) + ' ' + (from.y + from.h) + ' C ' + cx + ' ' + (from.y + from.h + 30) + ', ' + cx + ' ' + (to.y - 30) + ', ' + (to.x + to.w / 2) + ' ' + to.y
  }
  const mid = (x1 + x2) / 2
  return 'M ' + x1 + ' ' + y1 + ' C ' + mid + ' ' + y1 + ', ' + mid + ' ' + y2 + ', ' + x2 + ' ' + y2
}

/** 只读流程拓扑：可平移/缩放；点击节点在节点旁打开详情卡片。 */
export function SettingsFlow() {
  const phase = useGameStore((s) => s.session.state.phase)
  const [zoom, setZoom] = useState(0.54)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [promptDraft, setPromptDraft] = useState('')
  const [promptVersionId, setPromptVersionId] = useState('default')
  const [promptVersions, setPromptVersions] = useState<Array<{ id: string }>>([])
  const [profileId, setProfileId] = useState('')
  const [modelId, setModelId] = useState('')
  const [promptMsg, setPromptMsg] = useState('')
  const [modelMsg, setModelMsg] = useState('')
  const [promptBusy, setPromptBusy] = useState(false)
  /** 当前选中节点 id 与请求序号：所有跨 await 的编辑操作回来时必须仍属于同一节点，否则丢弃。 */
  const selectedIdRef = useRef<string | null>(null)
  const loadSeqRef = useRef(0)
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const scale = Math.min(1.5, Math.max(0.35, zoom))
  const zoomRef = useRef(scale)
  const panRef = useRef(pan)
  zoomRef.current = scale
  panRef.current = pan

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const onWheel = (event: WheelEvent): void => {
      // 在节点详情卡里滚动时不能缩放画布，否则卡片内容滚不动。
      if ((event.target as HTMLElement | null)?.closest('[data-flow-card]')) return
      event.preventDefault()
      event.stopPropagation()
      const rect = element.getBoundingClientRect()
      const mx = event.clientX - rect.left
      const my = event.clientY - rect.top
      const currentScale = zoomRef.current
      const currentPan = panRef.current
      const next = clampZoom(currentScale + (event.deltaY < 0 ? 0.08 : -0.08))
      setPan({
        x: mx - ((mx - currentPan.x) * next) / currentScale,
        y: my - ((my - currentPan.y) * next) / currentScale,
      })
      setZoom(next)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])
  const profiles = loadLlmProfiles().profiles
  const selectedNode = selectedId ? nodeById(selectedId) : null
  const selectedStage = selectedNode?.stage ?? selectedNode?.id ?? ''
  const selectedPrompt = selectedNode ? PROMPT_DEFS.find((item) => item.stage === selectedStage) ?? null : null
  // 阶段专属契约（accusation_rebound 的 submit_turn）必须按阶段取，不能按工具名从全局表反推。
  const selectedToolDefs = selectedNode ? getStageToolDefs(selectedStage) : []
  const selectedContract = selectedNode ? FORMAT_CONTRACT_LIST.find((item) => item.stage === selectedStage) ?? null : null
  const outgoing = selectedNode ? FLOW_EDGES.filter((edge) => edge.from === selectedNode.id) : []
  const selectedProfile = profiles.find((item) => item.id === profileId) ?? null
  const selectedIsPlayer = selectedNode?.tone === 'player'
  const selectedIsLane = selectedNode ? (selectedNode.kind ?? 'stage') !== 'stage' : false
  const selectedIsRepair = selectedNode?.id === 'format_repair'
  const hasModel = !!selectedPrompt

  function clampZoom(next: number): number {
    return Math.min(1.5, Math.max(0.35, next))
  }

  function resetView(): void {
    setZoom(0.54)
    setPan({ x: 0, y: 0 })
  }

  function closeNode(): void {
    loadSeqRef.current += 1
    selectedIdRef.current = null
    setSelectedId(null)
    setPromptBusy(false)
  }

  function selectNode(node: FlowNodeDef): void {
    const seq = ++loadSeqRef.current
    selectedIdRef.current = node.id
    setSelectedId(node.id)
    setPromptMsg('')
    setModelMsg('')
    // 立刻清空上一个节点的编辑区并置忙：加载完成前既不显示 A 的文本，也不允许误保存进 B。
    setPromptBusy(true)
    setPromptVersions([])
    setPromptVersionId('default')
    setPromptDraft('')
    setProfileId('')
    setModelId('')
    const route = loadLlmRouting().stages[node.stage ?? node.id]
    setProfileId(route?.profileId ?? '')
    setModelId(route?.model ?? '')
    const prompt = PROMPT_DEFS.find((item) => item.stage === (node.stage ?? node.id)) ?? null
    if (!prompt) { setPromptBusy(false); return }
    const stillCurrent = (): boolean => seq === loadSeqRef.current && selectedIdRef.current === node.id
    void (async () => {
      try {
        const files = await listPromptVersions(prompt.id)
        const active = (await readPromptActive(prompt.id)) || 'default'
        const text = await readPromptVersion(prompt.id, active)
        if (!stillCurrent()) return
        setPromptVersions(files)
        setPromptVersionId(active)
        setPromptDraft(text ?? getContentPromptDefault(prompt.id) ?? prompt.defaultText)
      } catch (error) {
        if (!stillCurrent()) return
        setPromptDraft(getContentPromptDefault(prompt.id) ?? prompt.defaultText)
        setPromptMsg('✗ 读取提示词失败：' + (error instanceof Error ? error.message : String(error)))
      } finally {
        if (stillCurrent()) setPromptBusy(false)
      }
    })()
  }

  async function changePromptVersion(value: string): Promise<void> {
    const prompt = selectedPrompt
    const nodeId = selectedIdRef.current
    if (!prompt || !nodeId) return
    const seq = ++loadSeqRef.current
    const stillCurrent = (): boolean => seq === loadSeqRef.current && selectedIdRef.current === nodeId
    setPromptBusy(true)
    setPromptMsg('')
    try {
      const text = await readPromptVersion(prompt.id, value)
      if (!stillCurrent()) return
      if (text === null) { setPromptMsg('✗ 版本文件不存在'); return }
      const ok = await writePromptActive(prompt.id, value)
      if (!ok) { if (stillCurrent()) setPromptMsg('✗ 写入 active.txt 失败'); return }
      // 文件指针已切到 A 的版本：缓存按捕获的 prompt.id 更新；编辑区只在仍查看 A 时更新。
      setContentPromptDefault(prompt.id, text)
      notePromptActiveVersion(prompt.id, value)
      if (!stillCurrent()) return
      setPromptVersionId(value)
      setPromptDraft(text)
      setPromptMsg('✓ 已切换并启用文件版本「' + value + '」')
    } finally {
      if (stillCurrent()) setPromptBusy(false)
    }
  }

  async function savePrompt(): Promise<void> {
    const prompt = selectedPrompt
    const nodeId = selectedIdRef.current
    if (!prompt || !nodeId) return
    // 捕获发起保存时的节点/版本/草稿：后续 await 期间即使用户切到别的节点，也只会写回原节点，绝不把 A 的正文写进 B。
    const version = promptVersionId || '节点编辑版本'
    const draft = promptDraft
    const seq = ++loadSeqRef.current
    const stillCurrent = (): boolean => seq === loadSeqRef.current && selectedIdRef.current === nodeId
    setPromptBusy(true)
    setPromptMsg('')
    try {
      const ok = await writePromptVersion(prompt.id, version, draft)
      if (!ok) { if (stillCurrent()) setPromptMsg('✗ 保存提示词文件失败'); return }
      const activeOk = await writePromptActive(prompt.id, version)
      if (!activeOk) { if (stillCurrent()) setPromptMsg('✗ 提示词文件已写，但写入 active.txt 失败，当前生效版本未切换'); return }
      setContentPromptDefault(prompt.id, draft)
      notePromptActiveVersion(prompt.id, version)
      const files = await listPromptVersions(prompt.id)
      if (!stillCurrent()) return
      setPromptVersions(files)
      setPromptVersionId(version)
      setPromptMsg('✓ 已写入 content/prompts/' + prompt.id + '/' + version + '.md')
    } finally {
      if (stillCurrent()) setPromptBusy(false)
    }
  }

  function saveModel(): void {
    if (!selectedNode) return
    try {
      const routing = loadLlmRouting()
      const stages = { ...routing.stages }
      const routeKey = selectedNode.stage ?? selectedNode.id
      if (profileId && modelId) stages[routeKey] = { profileId, model: modelId }
      else delete stages[routeKey]
      saveLlmRouting({ ...routing, stages })
      setModelMsg(profileId && modelId ? '✓ 模型路由已保存；下一次调用生效' : '✓ 已恢复跟随顶部模型')
    } catch (error) {
      setModelMsg('✗ ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  const flowViewportWidth = viewportRef.current?.clientWidth ?? 960
  const cardWidth = Math.min(380, Math.max(280, flowViewportWidth - 16))
  const cardLeft = selectedNode
    ? Math.max(8, Math.min(
        selectedNode.x > 700
          ? selectedNode.x * scale + pan.x - cardWidth - 16
          : selectedNode.x * scale + pan.x + selectedNode.w * scale + 12,
        flowViewportWidth - cardWidth - 8,
      ))
    : 0
  const cardTop = selectedNode ? Math.max(8, selectedNode.y * scale + pan.y) : 0

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-200"><Icon name="network" size={17} className="text-violet-300" />流程拓扑</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">主流程与公共校验/修复路径合并为一张图：程序/玩家阶段用单独颜色，模型阶段带「校验」徽标；点击节点查看该节点的模型、提示词与作用。</p>
        </div>
      </div>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
          当前阶段：<span className="text-amber-200">{phase}</span> · 拖动空白处上下平移；点击节点打开旁边的详情卡片。
        </div>
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/50 p-1">
            <button type="button" onClick={() => setZoom(clampZoom(scale - 0.1))} className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800">−</button>
            <span className="w-10 text-center text-[10px] tabular-nums text-slate-500">{Math.round(scale * 100)}%</span>
            <button type="button" onClick={() => setZoom(clampZoom(scale + 0.1))} className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800">＋</button>
            <button type="button" onClick={resetView} className="rounded px-2 py-1 text-[10px] text-slate-500 hover:bg-slate-800">重置</button>
            <button
              type="button"
              onClick={() => {
                const width = viewportRef.current?.clientWidth ?? 960
                const height = viewportRef.current?.clientHeight ?? 680
                const next = Math.max(0.35, Math.min((width - 24) / FLOW_WIDTH, (height - 24) / FLOW_HEIGHT, 1))
                setZoom(next)
                setPan({ x: Math.max(0, Math.round(width / 2 - 895 * next)), y: 0 })
              }}
              className="rounded px-2 py-1 text-[10px] text-slate-500 hover:bg-slate-800"
            >适应</button>
          </div>
      </div>
      <div
        ref={viewportRef}
        className="relative h-[620px] select-none overflow-hidden overscroll-contain rounded-xl border border-slate-800 bg-[radial-gradient(circle_at_1px_1px,rgba(148,163,184,0.14)_1px,transparent_0)] [background-size:24px_24px] active:cursor-grabbing"
        style={{ touchAction: 'none' }}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          dragRef.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y }
          event.currentTarget.setPointerCapture?.(event.pointerId)
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          if (!drag) return
          setPan({ x: drag.panX + event.clientX - drag.x, y: drag.panY + event.clientY - drag.y })
        }}
        onPointerUp={() => { dragRef.current = null }}
        onPointerLeave={() => { dragRef.current = null }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: FLOW_WIDTH,
            height: FLOW_HEIGHT,
            transform: 'translate(' + pan.x + 'px, ' + pan.y + 'px) scale(' + scale + ')',
            transformOrigin: '0 0',
          }}
        >
          <div className="pointer-events-none absolute rounded-2xl border border-slate-700/50 bg-slate-900/10" style={{ left: 20, top: 10, width: 600, height: 1410 }}>
            <span className="absolute right-2 top-2 rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-400">主流程</span>
          </div>
          <svg width={FLOW_WIDTH} height={FLOW_HEIGHT} className="pointer-events-none absolute inset-0">
            <defs>
              {Object.keys(FLOW_EDGE_COLOR).map((tone) => (
                <marker key={tone} id={'flow-arrow-' + tone} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0 L8,4 L0,8 Z" fill={FLOW_EDGE_COLOR[tone]} />
                </marker>
              ))}
            </defs>
            <path d="M 620 405 L 700 405" fill="none" stroke={FLOW_EDGE_COLOR.validator} strokeWidth="1.6" markerEnd="url(#flow-arrow-validator)" />
            <g>
              <rect x="624" y="383" width="70" height="20" rx="10" fill="rgba(2,6,23,0.97)" stroke={FLOW_EDGE_COLOR.validator} strokeOpacity="0.3" strokeWidth="0.8" />
              <circle cx="634" cy="393" r="2.5" fill={FLOW_EDGE_COLOR.validator} />
              <text x="642" y="396.5" fill="rgba(226,232,240,0.92)" fontSize="10.5">阶段输出</text>
            </g>
            {FLOW_EDGES.map((edge, index) => {
              const from = nodeById(edge.from)
              const to = nodeById(edge.to)
              if (!from || !to) return null
              const tone = edge.tone ?? 'setup'
              const color = FLOW_EDGE_COLOR[tone] ?? FLOW_EDGE_COLOR.setup
              const lx = edge.labelX ?? (from.x + from.w + to.x) / 2
              const ly = edge.labelY ?? (from.y + from.h / 2 + to.y + to.h / 2) / 2 - 6
              const labelWidth = (edge.label?.length ?? 0) * 11 + 26
              return (
                <g key={edge.from + '-' + edge.to + '-' + index}>
                  <path
                    d={edge.points ? roundedPolyline(edge.points) : edge.d ?? edgePath(from, to)}
                    fill="none"
                    stroke={color}
                    strokeWidth="1.5"
                    strokeDasharray={edge.dashed ? '6 5' : undefined}
                    markerEnd={'url(#flow-arrow-' + tone + ')'}
                  />
                  {edge.label && (
                    <g>
                      <rect x={lx - labelWidth / 2} y={ly - 10} width={labelWidth} height={20} rx="10" fill="rgba(2,6,23,0.97)" stroke={color} strokeOpacity="0.3" strokeWidth="0.8" />
                      <circle cx={lx - labelWidth / 2 + 10} cy={ly} r="2.5" fill={color} />
                      <text x={lx - labelWidth / 2 + 18} y={ly + 3.5} fill="rgba(226,232,240,0.92)" fontSize="10.5" textAnchor="start">{edge.label}</text>
                    </g>
                  )}
                </g>
              )
            })}
          </svg>
          {FLOW_NODES.map((node) => {
            const tools = getStageTools(node.id)
            const active = node.phase === phase
            const selected = node.id === selectedNode?.id
            const kind = node.kind ?? 'stage'
            const isLane = kind !== 'stage'
            const hasModelNode = PROMPT_DEFS.some((prompt) => prompt.stage === node.id)
            const laneLabel = kind === 'validator' || kind === 'revalidate' ? '程序校验' : kind === 'ai' ? 'AI 调用' : kind === 'choice' ? '玩家决定' : kind === 'note' ? '说明' : '路径'
            return (
              <button
                key={node.id}
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => selectNode(node)}
                style={{ left: node.x, top: node.y, width: node.w, height: node.h }}
                className={'absolute cursor-pointer rounded-xl border px-3 py-2.5 text-left shadow-lg transition ' + (selected ? 'border-violet-400/70 bg-slate-900/95 ring-2 ring-violet-400/30' : active ? 'border-amber-400/60 bg-slate-900/95 ring-1 ring-amber-400/30' : isLane ? FLOW_LANE_STYLE[kind] : FLOW_NODE_STYLE[node.tone])}
              >
                {isLane ? (
                  <>
                    <div className="text-[8px] uppercase tracking-[0.14em] text-slate-500">{laneLabel}</div>
                    <div className="mt-1 text-[15px] font-semibold leading-5 text-slate-100">{node.label}</div>
                    <div className={'mt-1 text-[11px] leading-4 ' + (kind === 'choice' ? 'whitespace-pre-line text-amber-100/90' : 'line-clamp-2 text-slate-400')}>{node.desc}</div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[9px] tabular-nums text-slate-600">{node.id}</span>
                      <div className="flex items-center gap-1">
                        {hasModelNode && <span className="rounded bg-cyan-500/15 px-1 py-0.5 text-[8px] text-cyan-200">校验</span>}
                        {node.tone === 'player' && <span className="rounded bg-sky-500/15 px-1 py-0.5 text-[8px] text-sky-200">程序</span>}
                        {active && <span className="rounded bg-amber-400/15 px-1 py-0.5 text-[9px] text-amber-200">当前</span>}
                      </div>
                    </div>
                    <div className="mt-1 text-[15px] font-semibold leading-5 text-slate-100">{node.label}</div>
                    <div className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-slate-500">{node.desc}</div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {tools.length > 0
                        ? tools.map((tool) => <code key={tool} className="rounded bg-violet-500/10 px-1 py-0.5 text-[10px] text-violet-200">{tool}</code>)
                        : <span className="text-[10px] text-slate-600">{node.tone === 'player' ? '玩家操作 / 无模型' : '无工具'}</span>}
                    </div>
                  </>
                )}
              </button>
            )
          })}
        </div>
        {selectedNode && (
          <div
            data-flow-card
            className="absolute z-30 select-text overflow-y-auto rounded-xl border border-violet-400/40 bg-slate-950/98 p-3 shadow-2xl"
            style={{ left: cardLeft, top: cardTop, width: cardWidth, maxHeight: Math.max(180, 620 - cardTop - 12) }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-slate-100">{selectedNode.label}</div>
                <div className="mt-0.5 flex flex-wrap gap-1 text-[9px] text-slate-500"><code>{selectedNode.stage ?? selectedNode.id}</code><span>·</span><span>{selectedNode.phase || (selectedNode.kind ?? '阶段')}</span></div>
              </div>
              <button type="button" onClick={closeNode} className="rounded p-1 text-slate-500 hover:text-slate-200"><Icon name="x" size={12} /></button>
            </div>
            <p className="mt-1 text-[10px] leading-4 text-slate-500">{selectedNode.desc}</p>
            {hasModel ? (
              <div className="mt-2 rounded border border-slate-800 bg-slate-900/50 p-2">
                <div className="text-[10px] text-slate-500">{selectedIsRepair ? '模型路由（format_repair，跟随「模型路由」页）' : '模型路由（同步到「模型路由」页）'}</div>
              <div className="mt-1 flex gap-1">
                <select
                  value={profileId}
                  onChange={(event) => {
                    const nextProfile = profiles.find((item) => item.id === event.target.value)
                    setProfileId(nextProfile?.id ?? '')
                    // 与「模型路由」页一致：自动填第一个启用的模型（以前会填上已停用的第一个模型）
                    setModelId(firstEnabledModelId(nextProfile))
                  }}
                  className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] text-slate-300 outline-none"
                >
                  <option value="">跟随顶部</option>
                  {profiles.filter((item) => item.enabled !== false).map((item) => <option key={item.id} value={item.id}>{item.name || item.baseUrl}</option>)}
                </select>
                <select
                  value={modelId}
                  disabled={!selectedProfile}
                  onChange={(event) => setModelId(event.target.value)}
                  className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] text-slate-300 outline-none disabled:opacity-40"
                >
                  <option value="">跟随顶部</option>
                  {(selectedProfile?.models ?? []).filter((model) => model.enabled !== false).map((model) => <option key={model.id} value={model.id}>{model.label || model.id}</option>)}
                </select>
                <button type="button" onClick={saveModel} className="rounded border border-emerald-500/30 px-2 py-1 text-[10px] text-emerald-300 hover:bg-emerald-500/10">保存</button>
              </div>
                {modelMsg && <div className={'mt-1 text-[9px] ' + (modelMsg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{modelMsg}</div>}
                {selectedIsRepair && <div className="mt-1 text-[9px] leading-4 text-slate-600">修复调用沿用原阶段工具；Journal 仍记原阶段，模型按 format_repair 路由。</div>}
              </div>
            ) : (
              <div className="mt-2 rounded border border-sky-500/20 bg-sky-500/5 px-2 py-1.5 text-[10px] leading-4 text-sky-200/80">
                {selectedIsPlayer ? '程序 / 玩家阶段：不调用模型，也不经过格式修复。' : '这是公共校验 / 修复路径上的说明节点，不单独调用模型。'}
              </div>
            )}
            {selectedPrompt ? (
              <div className="mt-3 border-t border-slate-800 pt-2">
                <div className="text-[10px] text-slate-500">提示词：<span className="text-slate-200">{selectedPrompt.title}</span> <code className="text-[9px] text-slate-500">{selectedPrompt.id}</code><span className="text-emerald-300"> · {promptVersionId}</span></div>
                <div className="mt-1 flex items-center gap-1 text-[10px] text-slate-500">
                  切换版本
                  <select
                    value={promptVersionId}
                    onChange={(event) => { void changePromptVersion(event.target.value) }}
                    disabled={promptBusy}
                    className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] text-slate-300 outline-none disabled:opacity-50"
                  >
                    <option value="default">default（内置）</option>
                    {promptVersions.filter((version) => version.id !== 'default').map((version) => <option key={version.id} value={version.id}>{version.id}</option>)}
                  </select>
                </div>
                {promptVersions.length === 0 && (
                  <div className="mt-1 text-[9px] leading-4 text-slate-600">还没有文件版本；编辑后保存会创建「节点编辑版本」。</div>
                )}
                <textarea
                  value={promptDraft}
                  onChange={(event) => setPromptDraft(event.target.value)}
                  disabled={promptBusy}
                  placeholder={promptBusy ? '正在载入该节点的提示词…' : undefined}
                  spellCheck={false}
                  className="mt-1 h-[150px] w-full resize-y rounded border border-slate-700 bg-slate-900 p-2 font-mono text-[10px] leading-4 text-slate-300 outline-none focus:border-violet-500 disabled:opacity-50"
                />
                <div className="mt-1 text-[9px] text-slate-600">正文 {promptDraft.length} 字符</div>
                <button type="button" disabled={promptBusy} onClick={() => { void savePrompt() }} className="mt-1 rounded bg-violet-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-40">保存提示词</button>
                {promptMsg && <div className={'mt-1 text-[9px] ' + (promptMsg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{promptMsg}</div>}
              </div>
            ) : (
              <div className="mt-3 border-t border-slate-800 pt-2 text-[10px] text-slate-600">{selectedIsPlayer ? '程序 / 玩家阶段：不调用模型，没有提示词。' : '该节点不单独调用模型，没有独立提示词。'}</div>
            )}
            <div className="mt-3 border-t border-slate-800 pt-2">
              <div className="text-[10px] text-slate-500">工具契约</div>
              {selectedToolDefs.length > 0 ? selectedToolDefs.map((toolDef) => {
                const schema = toolDef.function.parameters as Record<string, unknown>
                const required = Array.isArray(schema.required) ? schema.required.map(String) : []
                return (
                  <details key={toolDef.function.name} open className="mt-1 rounded border border-slate-800 bg-slate-900/50">
                    <summary className="cursor-pointer px-2 py-1.5">
                      <code className="text-[10px] text-violet-200">{toolDef.function.name}</code>
                      {required.length > 0 && <span className="ml-1 text-[9px] text-amber-200">必填：{required.join(', ')}</span>}
                    </summary>
                    <div className="border-t border-slate-800 px-2 py-1.5">
                      <p className="text-[10px] leading-4 text-slate-500">{toolDef.function.description}</p>
                      <pre className="mt-1 max-h-48 overflow-auto rounded bg-slate-950 p-2 font-mono text-[9px] leading-4 text-slate-400">{JSON.stringify(schema, null, 2)}</pre>
                    </div>
                  </details>
                )
              }) : <div className="mt-1 text-[10px] text-slate-600">{selectedIsRepair ? '修复调用沿用原阶段工具（set_scene_options / save_case_outline / start_game / submit_turn / feedback_mind_palace / submit_verdict），不新增第七个工具。' : '该阶段 / 节点不调用工具。'}</div>}
            </div>
            {selectedContract && (
              <div className="mt-3 border-t border-slate-800 pt-2">
                <div className="text-[10px] text-slate-500">格式校验与修复</div>
                <dl className="mt-1 grid grid-cols-[62px_1fr] gap-x-2 gap-y-1 text-[10px] leading-4">
                  <dt className="text-slate-600">校验器</dt><dd className="text-cyan-200">{selectedContract.validator}</dd>
                  <dt className="text-slate-600">自动修复</dt><dd className="text-slate-300">{selectedContract.autoRepairLimit} 次，之后交给玩家</dd>
                  <dt className="text-slate-600">必须保留</dt><dd className="text-slate-300">{selectedContract.preserveFields.join('、')}</dd>
                  <dt className="text-slate-600">失败后</dt><dd className="text-slate-300">{selectedContract.failOpen ? 'fail-open：保留正文与中性选项' : '再修复 / ' + selectedContract.regenerateLabel + ' / ' + selectedContract.cancelLabel}</dd>
                </dl>
              </div>
            )}
            {selectedIsLane && (
              <div className="mt-3 rounded border border-slate-800 bg-slate-900/40 px-2 py-1.5 text-[10px] leading-4 text-slate-500">
                {selectedNode.kind === 'validator' && '所有带「校验」徽标的模型阶段共用这个入口；具体校验器由当前阶段决定。'}
                {selectedNode.kind === 'pass' && '通过后回到原阶段的后续：审查 / State-Sync / reducer / 锁定 / 下一阶段。'}
                {selectedNode.kind === 'choice' && '自动修复仅 1 次；再修复不限次数；同一时间只允许一个修复请求。'}
                {selectedNode.kind === 'outcome' && '重新生成按阶段语义执行；取消 / 返回不回滚已经提交的状态。'}
                {selectedNode.kind === 'note' && '它只说明路径，不执行任何动作；具体阶段仍看左侧主流程。'}
              </div>
            )}
            <div className="mt-2 text-[9px] leading-4 text-slate-600">出边：{outgoing.length > 0 ? outgoing.map((edge) => (nodeById(edge.to)?.label ?? edge.to) + (edge.label ? '（' + edge.label + '）' : '')).join('；') : '结束节点'}</div>
          </div>
        )}
      </div>
      <div className="mt-2 text-[10px] leading-5 text-slate-600">条件：<span className="text-slate-400">PASS</span> → 开局；<span className="text-slate-400">FAIL</span> → 修正；<span className="text-slate-400">risk 触顶</span> → 后日谈；行动中可随时发起推理 / 终局。</div>
      <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-[11px] leading-6 text-slate-500">
        <span className="font-semibold text-slate-300">阶段工具白名单是什么？</span>
        它不是剧情流程，而是程序硬边界：每个 stage 只允许指定工具，防止模型在错误阶段调用工具。例如 turn 只能 submit_turn，truth_review 不允许调用工具，epilogue 也不允许。完整表在「输出 Schema」页底部。
      </div>
    </div>
  )
}
