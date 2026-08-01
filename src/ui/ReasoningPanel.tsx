/**
 * 推理复盘区(内嵌,替代原思维殿堂弹窗)
 * 常驻主界面,玩家始终清楚自己在哪:
 * - 提交推理(0 AP)→ AI 验证反馈(guide/correct/complete)
 * - 逻辑完备或 AP 耗尽 → 开放「指认凶手」
 * - AP 耗尽时区域高亮,强制最终推理
 */

import { useState } from 'react'
import { useGameStore, selectState } from '../store'
import { renderAiText } from './renderText'

export function ReasoningPanel() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const submitHypothesis = useGameStore((s) => s.submitHypothesis)
  const doAccuse = useGameStore((s) => s.doAccuse)
  const [hypothesis, setHypothesis] = useState('')
  const [accuseText, setAccuseText] = useState('')

  const apExhausted = state.ap <= 0
  const canAccuse = state.mindPalace.accuseAvailable || apExhausted

  /** 反馈模式提示 */
  const modeHint: Record<string, string> = {
    guide: '💡 方向正确,但缺关键证据。按指引继续调查。',
    correct: '💡 推理有漏洞,AI 指出了矛盾点。重新审视。',
    complete: '💡 逻辑完备!真相已在掌握,可以指认凶手。',
  }

  return (
    <div
      className={`rounded-xl border p-4 transition ${
        apExhausted ? 'border-red-500/60 bg-red-500/5 shadow-[0_0_20px_rgba(239,68,68,0.15)]' : 'border-violet-500/30 bg-violet-500/5'
      }`}
    >
      {/* 标题行 */}
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-semibold text-violet-200">🧠 推理复盘区</span>
        {apExhausted && (
          <span className="animate-pulse text-xs font-bold text-red-400">⚠️ 行动点耗尽:必须给出最终推理!</span>
        )}
      </div>
      <p className="mb-2 text-xs text-slate-500">提交你的推理,AI 会验证并指引方向(不耗 AP)</p>

      {/* AI 反馈 */}
      {state.mindPalace.feedback && (
        <div className="mb-3 rounded-lg border border-violet-500/30 bg-slate-950/60 p-3 text-sm text-slate-300">
          {renderAiText(state.mindPalace.feedback)}
          {state.mindPalace.mode && modeHint[state.mindPalace.mode] && (
            <div className="mt-1 text-xs text-violet-400/80">{modeHint[state.mindPalace.mode]}</div>
          )}
        </div>
      )}

      {canAccuse ? (
        /* 指控模式 */
        <div className="space-y-2">
          <textarea
            value={accuseText}
            onChange={(e) => setAccuseText(e.target.value)}
            placeholder="指认凶手 + 作案手法 + 决定性证据..."
            rows={2}
            className="w-full rounded-lg border border-red-500/30 bg-slate-950 p-3 text-sm outline-none transition focus:border-red-400"
          />
          <button
            disabled={busy || !accuseText.trim()}
            onClick={() => {
              const text = accuseText.trim()
              setAccuseText('')
              void doAccuse(text)
            }}
            className="w-full rounded-lg bg-red-600 p-3 font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
          >
            {busy ? '判定中...' : apExhausted ? '⚖️ 指认凶手(最后机会,胜负在此一举)' : '⚖️ 指认凶手(消耗 1 AP,结束游戏)'}
          </button>
        </div>
      ) : (
        /* 推理模式 */
        <div className="space-y-2">
          <textarea
            id="reasoning-input"
            value={hypothesis}
            onChange={(e) => setHypothesis(e.target.value)}
            placeholder="你的核心假说是?(凶手 / 手法 / 动机)"
            rows={2}
            className="w-full rounded-lg border border-violet-500/30 bg-slate-950 p-3 text-sm outline-none transition focus:border-violet-400"
          />
          <button
            disabled={busy || !hypothesis.trim()}
            onClick={() => {
              const text = hypothesis.trim()
              setHypothesis('')
              void submitHypothesis(text)
            }}
            className="w-full rounded-lg bg-violet-600 p-3 font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
          >
            {busy ? '评估中...' : '🧠 提交推理(0 AP)'}
          </button>
        </div>
      )}
    </div>
  )
}
