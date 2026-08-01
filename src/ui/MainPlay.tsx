/**
 * 游戏主战场:描述区(玻璃拟态)+ 选项按钮 + 自由行动输入 + 状态栏
 */

import { useState } from 'react'
import { useGameStore, selectState } from '../store'
import { renderAiText } from './renderText'
import { StatusPanel } from './StatusPanel'
import { ClueGraph } from './ClueGraph'
import { MindPalace } from './MindPalace'
import { HistoryModal } from './HistoryModal'

export function MainPlay() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const thinkingStream = useGameStore((s) => s.thinkingStream)
  const act = useGameStore((s) => s.act)
  const openMindPalace = useGameStore((s) => s.openMindPalace)
  const doSwitchScene = useGameStore((s) => s.doSwitchScene)
  const [freeInput, setFreeInput] = useState('')
  const [palaceOpen, setPalaceOpen] = useState(false)
  const [graphOpen, setGraphOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [thinkingOpen, setThinkingOpen] = useState(false)
  /** 当前选中的行动(点选高亮,点发送才提交,防连点) */
  const [selected, setSelected] = useState<string | null>(null)

  // AP=0 时硬规则强制指控 → 自动打开思维殿堂
  const showPalace = palaceOpen || state.mindPalace.open

  /** 选项点击:行动选项先选中高亮;功能选项直接执行 */
  function handleOption(o: (typeof state.options)[number]) {
    if (busy) return
    if (o.kind === 'mind-palace') {
      setSelected(null)
      setPalaceOpen(true)
      void openMindPalace()
    } else if (o.kind === 'switch-scene') {
      setSelected(null)
      void doSwitchScene()
    } else if (o.kind === 'free') {
      setSelected(null)
      // 自由行动:聚焦输入框,输入后点发送
      const input = document.getElementById('free-input') as HTMLInputElement | null
      input?.focus()
    } else {
      setSelected((cur) => (cur === o.text ? null : o.text)) // 再次点击取消选择
    }
  }

  /** 发送选中的行动 */
  function sendSelected() {
    if (busy || !selected) return
    const text = selected
    setSelected(null)
    void act(text)
  }

  /** 发送自由行动 */
  function sendFree() {
    if (busy) return
    const text = freeInput.trim()
    if (!text) return
    setFreeInput('')
    void act(`自由行动:${text}`)
  }

  return (
    <div className="space-y-4">
      {/* AI 思考中:实时思维链(流式,不用等全部生成完) */}
      {busy && thinkingStream && (
        <div className="rounded-xl border border-violet-500/20 bg-violet-500/5 p-4">
          <div className="mb-1 flex items-center gap-2 text-xs text-violet-300">
            <span className="animate-pulse">💭 AI 思考中...</span>
            <span className="text-slate-500">(思维链实时显示,可判断 AI 是否正常工作中)</span>
          </div>
          <div className="max-h-40 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-slate-500">
            {thinkingStream}
          </div>
        </div>
      )}

      {/* 描述区 */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 backdrop-blur">
        {state.lastAction && <div className="mb-3 text-sm text-slate-500">✓ 您选择了:{state.lastAction}</div>}
        <div className="min-h-24">{renderAiText(state.lastText)}</div>
        {state.lastReward && (
          <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
            {state.lastReward}
          </div>
        )}
        {state.lastWarning && (
          <div className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {state.lastWarning}
          </div>
        )}

        {/* AI 思维链(默认折叠,展开可诊断:区分是 API 问题还是模型没输出) */}
        {state.lastReasoning && (
          <div className="mt-3">
            <button
              onClick={() => setThinkingOpen(!thinkingOpen)}
              className="text-xs text-slate-600 transition hover:text-slate-400"
            >
              💭 {thinkingOpen ? '收起思维链 ▴' : 'AI 思维链(诊断用)▾'}
            </button>
            {thinkingOpen && (
              <div className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap rounded border border-slate-800 bg-slate-950/80 p-3 text-xs leading-relaxed text-slate-500">
                {state.lastReasoning}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 状态栏 */}
      <StatusPanel />

      {/* 工具行:剧情回放 + 线索关系图 */}
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => setHistoryOpen(true)}
          className="rounded-lg border border-slate-800 bg-slate-900/50 p-2.5 text-sm text-slate-400 transition hover:text-slate-200"
        >
          📜 剧情回放
        </button>
        <button
          onClick={() => setGraphOpen(!graphOpen)}
          className="rounded-lg border border-slate-800 bg-slate-900/50 p-2.5 text-sm text-slate-400 transition hover:text-slate-200"
        >
          🕸️ 线索关系图 {graphOpen ? '▾ 收起' : '▸ 展开'}
        </button>
      </div>
      {graphOpen && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 backdrop-blur">
          <ClueGraph />
        </div>
      )}

      {/* 选项:点选高亮 → 点发送提交 */}
      <div className="space-y-2">
        {state.options.map((o) => {
          const disabled = busy || o.cost > state.ap
          const isSelected = selected === o.text
          return (
            <button
              key={o.id}
              disabled={disabled}
              onClick={() => handleOption(o)}
              className={`w-full rounded-lg border p-3.5 text-left text-sm transition-all duration-150 ${
                disabled
                  ? 'cursor-not-allowed border-slate-800 text-slate-600'
                  : isSelected
                    ? 'border-violet-400 bg-violet-500/15 shadow-[0_0_16px_rgba(139,92,246,0.25)]'
                    : o.kind === 'action'
                      ? 'border-slate-700 bg-slate-900/70 hover:border-violet-500 hover:bg-slate-900'
                      : o.kind === 'mind-palace'
                        ? 'border-violet-500/40 bg-violet-500/5 hover:bg-violet-500/10'
                        : 'border-slate-800 bg-slate-900/40 text-slate-400 hover:text-slate-200'
              }`}
            >
              <span className={`mr-2 font-bold ${disabled ? 'text-slate-700' : 'text-violet-400'}`}>
                {o.id === 'free' ? '✍️' : o.id === 'mind-palace' ? '🧠' : o.id === 'switch-scene' ? '🔄' : o.id}
              </span>
              {o.text}
              {o.cost > 0 && (
                <span className={`ml-2 text-xs ${disabled ? 'text-slate-700' : 'text-slate-500'}`}>
                  ⏱️ {o.cost}点
                </span>
              )}
              {isSelected && <span className="ml-2 text-violet-300">✓ 已选</span>}
            </button>
          )
        })}
      </div>

      {/* 发送栏:已选行动 or 自由行动输入 */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-2">
        {selected ? (
          <div className="flex items-center gap-2">
            <span className="flex-1 truncate text-sm text-violet-200">
              ✓ 已选择:{selected}
            </span>
            <button
              onClick={sendSelected}
              disabled={busy}
              className="shrink-0 rounded-lg bg-violet-600 px-5 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              {busy ? '等待 AI...' : '➤ 发送'}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <input
              id="free-input"
              value={freeInput}
              onChange={(e) => setFreeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') sendFree()
              }}
              disabled={busy}
              placeholder="✍️ 自由行动:描述你想做的事(如:仔细检查柜台下的污渍)"
              className="flex-1 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-sm text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-violet-500 disabled:opacity-50"
            />
            <button
              onClick={sendFree}
              disabled={busy || !freeInput.trim()}
              className="shrink-0 rounded-lg bg-violet-600 px-5 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              {busy ? '等待 AI...' : '➤ 发送'}
            </button>
          </div>
        )}
      </div>

      {/* 思维殿堂弹窗 */}
      {showPalace && <MindPalace onClose={() => setPalaceOpen(false)} />}

      {/* 剧情回放弹窗 */}
      {historyOpen && <HistoryModal onClose={() => setHistoryOpen(false)} />}
    </div>
  )
}
