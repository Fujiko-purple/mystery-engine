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
  const act = useGameStore((s) => s.act)
  const openMindPalace = useGameStore((s) => s.openMindPalace)
  const doSwitchScene = useGameStore((s) => s.doSwitchScene)
  const [freeInput, setFreeInput] = useState('')
  const [palaceOpen, setPalaceOpen] = useState(false)
  const [graphOpen, setGraphOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  // AP=0 时硬规则强制指控 → 自动打开思维殿堂
  const showPalace = palaceOpen || state.mindPalace.open

  /** 选项点击分发 */
  function handleOption(o: (typeof state.options)[number]) {
    if (o.kind === 'mind-palace') {
      setPalaceOpen(true)
      void openMindPalace()
    } else if (o.kind === 'switch-scene') {
      void doSwitchScene()
    } else if (o.kind === 'free') {
      const text = freeInput.trim()
      if (text) {
        setFreeInput('')
        void act(`自由行动:${text}`)
      }
    } else {
      void act(o.text)
    }
  }

  return (
    <div className="space-y-4">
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

      {/* 选项 */}
      <div className="space-y-2">
        {state.options.map((o) => {
          const disabled = o.cost > state.ap
          return (
            <button
              key={o.id}
              disabled={disabled}
              onClick={() => handleOption(o)}
              className={`w-full rounded-lg border p-3.5 text-left text-sm transition-all duration-150 ${
                disabled
                  ? 'cursor-not-allowed border-slate-800 text-slate-600'
                  : o.kind === 'action'
                    ? 'border-slate-700 bg-slate-900/70 hover:border-violet-500 hover:bg-slate-900 hover:shadow-[0_0_16px_rgba(139,92,246,0.12)]'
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
            </button>
          )
        })}
      </div>

      {/* 自由行动输入 */}
      <div className="flex gap-2">
        <input
          value={freeInput}
          onChange={(e) => setFreeInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && freeInput.trim()) {
              const text = freeInput.trim()
              setFreeInput('')
              void act(`自由行动:${text}`)
            }
          }}
          placeholder="✍️ 自由行动:描述你想做的事(如:仔细检查柜台下的污渍)"
          className="flex-1 rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-sm text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-violet-500"
        />
      </div>

      {/* 思维殿堂弹窗 */}
      {showPalace && <MindPalace onClose={() => setPalaceOpen(false)} />}

      {/* 剧情回放弹窗 */}
      {historyOpen && <HistoryModal onClose={() => setHistoryOpen(false)} />}
    </div>
  )
}
