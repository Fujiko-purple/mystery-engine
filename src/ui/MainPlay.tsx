/**
 * 游戏主战场:描述区(玻璃拟态)+ 选项按钮 + 自由行动输入 + 状态栏
 */

import { useState } from 'react'
import { useGameStore, selectState } from '../store'
import { Icon } from './Icon'
import { renderAiText } from './renderText'
import { StatusPanel } from './StatusPanel'
import { ClueGraph } from './ClueGraph'
import { ReasoningPanel } from './ReasoningPanel'
import { HistoryModal } from './HistoryModal'

export function MainPlay() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const streamText = useGameStore((s) => s.streamText)
  const act = useGameStore((s) => s.act)
  const doSwitchScene = useGameStore((s) => s.doSwitchScene)
  const endingOpen = useGameStore((s) => s.endingOpen)
  const setEndingOpen = useGameStore((s) => s.setEndingOpen)
  const [freeInput, setFreeInput] = useState('')
  const [graphOpen, setGraphOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  /** 当前选中的行动(点选高亮,点发送才提交,防连点) */
  const [selected, setSelected] = useState<string | null>(null)

  /** 游戏已结束:仅「切换场景」可用,其余行动/推理/自由输入全部禁用 */
  const ended = state.phase === 'ended'

  /** 选项点击:行动选项先选中高亮;功能选项直接执行 */
  function handleOption(o: (typeof state.options)[number]) {
    if (busy) return
    if (o.kind === 'mind-palace') {
      // 聚焦推理复盘区(常驻在主界面,无需弹窗)
      setSelected(null)
      document.getElementById('reasoning-input')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      document.getElementById('reasoning-input')?.focus()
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
      {/* 结局已结算且卡片已关闭:提供重新打开入口 */}
      {ended && !endingOpen && (
        <button
          onClick={() => setEndingOpen(true)}
          className="w-full rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-300 transition hover:bg-amber-500/20"
        >
          <Icon name="scroll" size={18} className="mr-2 inline-block" />
          查看结局(本局已完结,仅可重开新局)
        </button>
      )}
      {/* 描述区:档案纸质感(纸纹+双线框+顶部金线+叙事首行缩进) */}
      <div className="paper-frame paper-texture relative overflow-hidden rounded-xl border border-slate-700/60 bg-slate-900/70 p-6 backdrop-blur">
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/60 to-transparent" />
        {/* 开局引言条:仅第 0 回合显示场景描述(氛围引子,不重复 HUD 的场景名/难度) */}
        {state.turnCount === 0 && state.sceneDesc && (
          <div className="mb-3 border-b border-slate-800 pb-3 text-xs italic leading-relaxed text-slate-500">
            <span className="mr-1.5 text-amber-400/60">◆</span>
            {state.sceneDesc}
          </div>
        )}
        {state.lastAction && (
          <div className="mb-3 border-l-2 border-slate-600 pl-3 text-xs text-slate-500">
            <span className="text-slate-600">行动:</span> {state.lastAction}
          </div>
        )}
        {/* 生成期间显示流式正文(streamText),完成后切换为引擎处理的最终正文 */}
        <div className="prose-indent min-h-24">{renderAiText(streamText || state.lastText)}</div>
        {/* 关键发现不再显示在正文区:内容已自动登记进状态栏线索(🔑 关键发现) */}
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
          className="flex items-center justify-center gap-2 rounded-lg border border-slate-800 bg-slate-900/50 p-2.5 text-sm text-slate-400 transition hover:border-slate-600 hover:text-slate-200"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800/80 text-slate-400">
            <Icon name="scroll" size={14} />
          </span>
          剧情回放
        </button>
        <button
          onClick={() => setGraphOpen(!graphOpen)}
          className="flex items-center justify-center gap-2 rounded-lg border border-slate-800 bg-slate-900/50 p-2.5 text-sm text-slate-400 transition hover:border-slate-600 hover:text-slate-200"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800/80 text-slate-400">
            <Icon name="network" size={14} />
          </span>
          线索关系图 {graphOpen ? '▾ 收起' : '▸ 展开'}
        </button>
      </div>
      {graphOpen && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 backdrop-blur">
          <ClueGraph />
        </div>
      )}

      {/* 推理复盘区(内嵌,替代原弹窗) */}
      <ReasoningPanel />

      {/* 选项:点选高亮 → 点发送提交(结束后除切换场景外全部禁用) */}
      <div className="space-y-2">
        {state.options.map((o, i) => {
          const disabled = busy || o.cost > state.ap || (ended && o.kind !== 'switch-scene')
          const isSelected = selected === o.text
          return (
            <button
              key={o.id}
              disabled={disabled}
              onClick={() => handleOption(o)}
              style={{ animationDelay: `${i * 70}ms` }}
              className={`rise-in flex w-full items-center gap-3 rounded-lg border p-3.5 text-left text-sm transition-all duration-150 ${
                disabled
                  ? 'cursor-not-allowed border-slate-800 text-slate-600'
                  : isSelected
                    ? 'translate-x-0.5 border-violet-400 bg-violet-500/15 shadow-[0_0_16px_rgba(139,92,246,0.25)]'
                    : o.kind === 'action'
                      ? 'border-slate-700 bg-slate-900/70 hover:translate-x-0.5 hover:border-violet-500 hover:bg-slate-900'
                      : o.kind === 'mind-palace'
                        ? 'border-violet-500/40 bg-violet-500/5 hover:translate-x-0.5 hover:bg-violet-500/10'
                        : 'border-slate-800 bg-slate-900/40 text-slate-400 hover:translate-x-0.5 hover:text-slate-200'
              }`}
            >
              {/* 圆形徽标:图标/编号(选中变实心) */}
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
                  disabled
                    ? 'border-slate-800 text-slate-700'
                    : isSelected
                      ? 'border-violet-400 bg-violet-500/25 text-violet-100'
                      : 'border-slate-700 text-violet-400'
                }`}
              >
                {o.id === 'free' ? (
                  <Icon name="pencil" size={13} />
                ) : o.id === 'mind-palace' ? (
                  <Icon name="brain" size={13} />
                ) : o.id === 'switch-scene' ? (
                  <Icon name="refresh" size={13} />
                ) : (
                  <span className="text-xs font-bold tabular-nums">{o.id}</span>
                )}
              </span>
              <span className="flex-1">{o.text}</span>
              {o.cost > 0 && (
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] ${
                    disabled ? 'bg-slate-800/60 text-slate-700' : 'bg-slate-800 text-slate-500'
                  }`}
                >
                  <Icon name="clock" size={10} className="mr-0.5 inline-block" />
                  {o.cost} AP
                </span>
              )}
              {isSelected && (
                <span className="shrink-0 text-violet-300">
                  <Icon name="check" size={14} />
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* 发送栏:已选行动 or 自由行动输入 */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-2">
        {selected ? (
          <div className="flex items-center gap-2">
            <span className="flex-1 truncate text-sm text-violet-200">
              <Icon name="check" size={14} className="mr-1.5 inline-block" />
              已选择:{selected}
            </span>
            <button
              onClick={sendSelected}
              disabled={busy || ended}
              className="shrink-0 rounded-lg bg-violet-600 px-5 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              {busy ? '等待 AI...' : (
                <>
                  <Icon name="send" size={14} className="mr-1 inline-block" />
                  发送
                </>
              )}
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
              disabled={busy || ended}
              placeholder="自由行动:描述你想做的事(如:仔细检查柜台下的污渍)"
              className="flex-1 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-sm text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-violet-500 disabled:opacity-50"
            />
            <button
              onClick={sendFree}
              disabled={busy || ended || !freeInput.trim()}
              className="shrink-0 rounded-lg bg-violet-600 px-5 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              {busy ? '等待 AI...' : (
                <>
                  <Icon name="send" size={14} className="mr-1 inline-block" />
                  发送
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* 剧情回放弹窗 */}
      {historyOpen && <HistoryModal onClose={() => setHistoryOpen(false)} />}
    </div>
  )
}
