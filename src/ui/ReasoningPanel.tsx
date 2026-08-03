/**
 * 推理复盘区(内嵌,替代原思维殿堂弹窗)
 * 常驻主界面,玩家始终清楚自己在哪:
 * - 提交推理(0 AP)→ AI 验证反馈(guide/correct/complete)
 * - 逻辑完备或 AP 耗尽 → 开放终局判定(有凶手:指认凶手;无凶手:揭示真相)
 * - AP 耗尽时区域高亮,强制最终推理
 */

import { useState } from 'react'
import { useGameStore, selectState } from '../store'
import { renderAiText } from './renderText'
import { Icon } from './Icon'
import type { CaseTruth } from '../engine/types'

/** 终局判定文案:按案件形态适配(凶案=指认凶手;日常/谜案无凶手=揭示真相) */
function verdictText(t: CaseTruth | null) {
  const hasMurderer = !!t?.murderer
  return hasMurderer
    ? {
        hint: '逻辑完备!真相已在掌握,可以指认凶手。',
        placeholder: '指认凶手 + 作案手法 + 决定性证据...',
        button: (apExhausted: boolean, busy: boolean) =>
          busy ? '判定中...' : apExhausted ? '指认凶手(最后机会,胜负在此一举)' : '指认凶手(消耗 1 AP,结束游戏)',
        icon: 'scale' as const,
      }
    : {
        hint: '逻辑完备!谜底已揭开,可以给出最终结论。',
        placeholder: '你的结论(真相 / 关键依据)...',
        button: (apExhausted: boolean, busy: boolean) =>
          busy ? '判定中...' : apExhausted ? '揭示真相(最后机会,胜负在此一举)' : '揭示真相(消耗 1 AP,结束游戏)',
        icon: 'target' as const,
      }
}

export function ReasoningPanel() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const submitHypothesis = useGameStore((s) => s.submitHypothesis)
  const doAccuse = useGameStore((s) => s.doAccuse)
  const [hypothesis, setHypothesis] = useState('')
  const [accuseText, setAccuseText] = useState('')

  const apExhausted = state.ap <= 0
  const ended = state.phase === 'ended'
  const canAccuse = state.mindPalace.accuseAvailable || apExhausted
  const v = verdictText(state.caseTruth)

  /** 反馈模式提示 */
  const modeHint: Record<string, string> = {
    guide: '方向正确,但缺关键证据。按指引继续调查。',
    correct: '推理有漏洞,AI 指出了矛盾点。重新审视。',
    complete: v.hint,
  }

  return (
    <div
      className={`rounded-xl border p-4 transition ${
        apExhausted ? 'border-red-500/60 bg-red-500/5 shadow-[0_0_20px_rgba(239,68,68,0.15)]' : 'border-violet-500/30 bg-violet-500/5'
      }`}
    >
      {/* 标题行 */}
      <div className="mb-2 flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-violet-200">
          <Icon name="brain" size={15} />
          推理复盘区
        </span>
        {apExhausted && (
          <span className="inline-flex animate-pulse items-center gap-1 text-xs font-bold text-red-400">
            <Icon name="alert" size={12} />
            行动点耗尽:必须给出最终推理!
          </span>
        )}
      </div>
      <p className="mb-2 text-xs text-slate-500">提交你的推理,AI 会验证并指引方向(不耗 AP)</p>

      {/* AI 反馈 */}
      {state.mindPalace.feedback && (
        <div className="mb-3 rounded-lg border border-violet-500/30 bg-slate-950/60 p-3 text-sm text-slate-300">
          {renderAiText(state.mindPalace.feedback)}
          {state.mindPalace.mode && modeHint[state.mindPalace.mode] && (
            <div className="mt-1 inline-flex items-center gap-1 text-xs text-violet-400/80">
              <Icon name="lightbulb" size={12} />
              {modeHint[state.mindPalace.mode]}
            </div>
          )}
        </div>
      )}

      {canAccuse ? (
        /* 指控模式 */
        <div className="space-y-2">
          <textarea
            value={accuseText}
            onChange={(e) => setAccuseText(e.target.value)}
            placeholder={v.placeholder}
            rows={2}
            className="w-full rounded-lg border border-red-500/30 bg-slate-950 p-3 text-sm outline-none transition focus:border-red-400"
          />
          <button
            disabled={busy || ended || !accuseText.trim()}
            onClick={() => {
              const text = accuseText.trim()
              setAccuseText('')
              void doAccuse(text)
            }}
            className="w-full rounded-lg bg-red-600 p-3 font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
          >
            <span className="inline-flex items-center justify-center gap-1.5">
              <Icon name={v.icon} size={15} />
              {v.button(apExhausted, busy)}
            </span>
          </button>
        </div>
      ) : (
        /* 推理模式 */
        <div className="space-y-2">
          <textarea
            id="reasoning-input"
            value={hypothesis}
            onChange={(e) => setHypothesis(e.target.value)}
            placeholder={state.caseTruth?.murderer ? '你的核心假说是?(凶手 / 手法 / 动机)' : '你的核心假说是?(真相 / 机制 / 依据)'}
            rows={2}
            className="w-full rounded-lg border border-violet-500/30 bg-slate-950 p-3 text-sm outline-none transition focus:border-violet-400"
          />
          <button
            disabled={busy || ended || !hypothesis.trim()}
            onClick={async () => {
              const text = hypothesis.trim()
              setHypothesis('')
              await submitHypothesis(text)
              // 逻辑完备(complete):自动把推理内容预填进指控输入框,
              // 玩家只需确认即可发起终局判定,免重复输入同一份真相
              if (useGameStore.getState().session.state.mindPalace.mode === 'complete') {
                setAccuseText(text)
              }
            }}
            className="w-full rounded-lg bg-violet-600 p-3 font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
          >
            {busy ? (
              '评估中...'
            ) : (
              <span className="inline-flex items-center justify-center gap-1.5">
                <Icon name="brain" size={15} />
                提交推理(0 AP)
              </span>
            )}
          </button>
        </div>
      )}
    </div>
  )
}
