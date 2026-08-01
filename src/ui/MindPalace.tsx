/**
 * 思维殿堂弹窗
 * 流程:进入(列出矛盾)→ 玩家提交假说 → AI 反馈(guide/correct/complete)
 * complete 或 AP 耗尽后出现「指认凶手」入口。
 */

import { useState } from 'react'
import { useGameStore, selectState } from '../store'
import { renderAiText } from './renderText'

export function MindPalace({ onClose }: { onClose: () => void }) {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const submitHypothesis = useGameStore((s) => s.submitHypothesis)
  const doAccuse = useGameStore((s) => s.doAccuse)
  const closePalace = useGameStore((s) => s.closePalace)
  const [hypothesis, setHypothesis] = useState('')
  const [accuseText, setAccuseText] = useState('')

  // 反馈模式对应的提示语
  const modeHint: Record<string, string> = {
    guide: '方向正确,但还缺少决定性证据。按指引继续调查。',
    correct: '你的推理存在漏洞,AI 指出了矛盾点。重新审视。',
    complete: '逻辑完备!真相已在掌握。',
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-2xl border border-violet-500/40 bg-slate-900 p-6 shadow-[0_0_60px_rgba(139,92,246,0.15)]">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-violet-200">🌌 思维殿堂</h3>
          <button
            onClick={() => {
              closePalace()
              onClose()
            }}
            className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300"
          >
            ✕ 离开殿堂
          </button>
        </div>

        {/* AI 内容:矛盾列举 / 反馈 */}
        <div className="mb-4 max-h-52 space-y-3 overflow-y-auto text-sm">
          <div className="text-slate-300">{renderAiText(state.lastText)}</div>
          {state.mindPalace.feedback && (
            <div className="rounded-lg border border-violet-500/30 bg-violet-500/10 p-4">
              {renderAiText(state.mindPalace.feedback)}
              {state.mindPalace.mode && (
                <div className="mt-2 text-xs text-violet-400/80">💡 {modeHint[state.mindPalace.mode]}</div>
              )}
            </div>
          )}
        </div>

        {state.mindPalace.accuseAvailable ? (
          /* 结案模式:指认凶手 */
          <div className="space-y-2">
            <p className="text-sm text-amber-300">⚖️ 真相已在掌握,指认凶手将消耗 1 点行动点并结束游戏:</p>
            <input
              value={accuseText}
              onChange={(e) => setAccuseText(e.target.value)}
              placeholder="指认凶手 + 作案手法 + 决定性证据..."
              className="w-full rounded-lg border border-amber-500/40 bg-slate-950 p-3 text-sm outline-none transition focus:border-amber-400"
            />
            <button
              disabled={busy || !accuseText.trim()}
              onClick={() => void doAccuse(accuseText.trim())}
              className="w-full rounded-lg bg-amber-600 p-3 font-semibold text-slate-950 transition hover:bg-amber-500 disabled:opacity-50"
            >
              {busy ? '判定中...' : '⚖️ 指认凶手'}
            </button>
          </div>
        ) : (
          /* 推理模式:提交假说 */
          <div className="space-y-2">
            <textarea
              value={hypothesis}
              onChange={(e) => setHypothesis(e.target.value)}
              placeholder="你的核心假说是?(凶手 / 手法 / 动机)"
              rows={3}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm outline-none transition focus:border-violet-500"
            />
            <button
              disabled={busy || !hypothesis.trim()}
              onClick={() => void submitHypothesis(hypothesis.trim())}
              className="w-full rounded-lg bg-violet-600 p-3 font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              {busy ? '评估中...' : '🧠 提交推理'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
