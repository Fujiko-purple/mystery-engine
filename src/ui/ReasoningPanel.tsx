/**
 * 推理复盘区(内嵌,替代原思维殿堂弹窗)
 * 常驻主界面,玩家始终清楚自己在哪:
 * - 提交推理(0 AP)→ AI 验证反馈(guide/correct/complete)
 * - 逻辑完备或 AP 耗尽 → 开放终局判定(有凶手:指认凶手;无凶手:揭示真相)
 * - AP 耗尽时区域高亮,强制最终推理
 */

import { useMemo, useState } from 'react'
import { useGameStore, selectState } from '../store'
import { renderAiText } from './renderText'
import { Icon } from './Icon'
import type { CaseTruth } from '../engine/types'
import type { ClaimReview } from '../engine/claim'

/** 终局判定文案:按案件形态适配(凶案=指认凶手;日常/谜案无凶手=揭示真相) */
function verdictText(t: CaseTruth | null) {
  const hasMurderer = !!t?.murderer
  return hasMurderer
    ? {
        hint: '逻辑完备!真相已在掌握,可以指认凶手。',
        placeholder: '指认凶手 + 作案手法 + 决定性证据...',
        button: (apExhausted: boolean, busy: boolean) =>
          busy ? '判定中...' : apExhausted ? '指认凶手(最后机会,胜负在此一举)' : '指认凶手(终结调查,立即判定)',
        icon: 'scale' as const,
      }
    : {
        hint: '逻辑完备!谜底已揭开,可以给出最终结论。',
        placeholder: '你的结论(真相 / 关键依据)...',
        button: (apExhausted: boolean, busy: boolean) =>
          busy ? '判定中...' : apExhausted ? '揭示真相(最后机会,胜负在此一举)' : '揭示真相(终结调查,立即判定)',
        icon: 'target' as const,
      }
}

export function ReasoningPanel() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const submitHypothesis = useGameStore((s) => s.submitHypothesis)
  const prepareAccusation = useGameStore((s) => s.prepareAccusation)
  const doAccuseReview = useGameStore((s) => s.doAccuseReview)
  const [hypothesis, setHypothesis] = useState('')
  const [accuseText, setAccuseText] = useState('')
  const [claimDraft, setClaimDraft] = useState<ClaimReview | null>(null)
  const [accuseOpen, setAccuseOpen] = useState(false)
  const [selectedEvidence, setSelectedEvidence] = useState<string[]>([])
  const discoveredEvidence = useMemo(() => {
    const seen = new Set<string>()
    return state.clues.filter((c) => {
      if (!c.evidenceId || seen.has(c.evidenceId)) return false
      seen.add(c.evidenceId)
      return true
    })
  }, [state.clues])

  const apExhausted = state.ap <= 0
  const ended = state.phase === 'ended'
  // 玩家随时可以发起最终指控;mode=complete 只作为提示,不再是权限闸门
  const showAccuse = accuseOpen || apExhausted || state.mindPalace.mode === 'complete'
  const v = verdictText(state.caseTruth)

  /** 反馈模式提示 */
  const modeHint: Record<string, string> = {
    guide: '方向正确,但缺关键证据。按指引继续调查。',
    correct: '推理有漏洞,AI 指出了矛盾点。重新审视。',
    complete: v.hint,
  }

  return (
    <div
      className={`surface rounded-xl border p-4 transition ${
        apExhausted ? 'border-red-500/60 shadow-[0_0_20px_rgba(239,68,68,0.15)]' : 'border-violet-500/30'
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

      {showAccuse ? (
        /* 最终指控:输入 -> 解析 -> 单张确认卡 -> 判定 */
        <div className="space-y-2">
          {!claimDraft ? (
            <>
              <div className="rounded-lg border border-red-500/25 bg-red-500/5 p-2 text-[11px] text-red-200/80">
                提交裁决后本局即告结束。请确认你的推理与依据;系统只解析你的主张,不替你判断输赢。
              </div>
              {discoveredEvidence.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  <span className="text-[11px] text-slate-500">点击引用已发现证据:</span>
                  {discoveredEvidence.map((clue) => {
                    const id = clue.evidenceId as string
                    const on = selectedEvidence.includes(id)
                    return (
                      <button
                        key={id}
                        onClick={() => setSelectedEvidence((cur) => on ? cur.filter((x) => x !== id) : [...cur, id])}
                        className={on ? 'rounded-full border border-violet-400/60 bg-violet-500/20 px-2 py-0.5 text-[10px] text-violet-200' : 'rounded-full border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400'}
                      >
                        {clue.text.slice(0, 24)}
                      </button>
                    )
                  })}
                </div>
              )}
              <textarea
                value={accuseText}
                onChange={(e) => setAccuseText(e.target.value)}
                placeholder={v.placeholder}
                rows={3}
                className="w-full rounded-lg border border-red-500/30 bg-slate-950 p-3 text-sm outline-none transition focus:border-red-400"
              />
              <button
                disabled={busy || ended || !accuseText.trim()}
                onClick={async () => {
                  const review = await prepareAccusation(accuseText.trim(), selectedEvidence)
                  setClaimDraft(review)
                }}
                className="w-full rounded-lg bg-red-600 p-3 font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
              >
                <span className="inline-flex items-center justify-center gap-1.5">
                  <Icon name={v.icon} size={15} />
                  {busy ? '正在整理主张...' : '整理主张'}
                </span>
              </button>
              {!apExhausted && !state.mindPalace.accuseAvailable && (
                <button
                  onClick={() => { setAccuseOpen(false); setClaimDraft(null) }}
                  className="w-full text-center text-[11px] text-slate-500 hover:text-slate-300"
                >
                  返回推理复盘
                </button>
              )}
            </>
          ) : (
            <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="text-xs font-semibold text-amber-200">请确认系统理解的指控</div>
              <div className="space-y-1 text-sm text-slate-200">
                <div><span className="text-slate-500">指认:</span>{claimDraft.targetText || '未填写'}</div>
                <div><span className="text-slate-500">结论:</span>{claimDraft.conclusionText || '未填写'}</div>
                <div>
                  <span className="text-slate-500">引用证据:</span>
                  {claimDraft.citedEvidenceIds.length
                    ? claimDraft.citedEvidenceIds.map((id) => {
                        const clue = state.clues.find((c) => c.evidenceId === id)
                        return <span key={id} className="mr-1 rounded bg-slate-800 px-1.5 py-0.5 text-xs">{clue?.text ?? id}</span>
                      })
                    : '未引用已发现证据'}
                </div>
                {claimDraft.unmappedQuotes.length > 0 && (
                  <div className="text-xs text-amber-300/80">未完全识别:{claimDraft.unmappedQuotes.join(' / ')}</div>
                )}
                <div className={claimDraft.success ? 'text-xs text-emerald-300/80' : 'text-xs text-red-300/80'}>
                  <span className="text-slate-500">判定理由：</span>{claimDraft.reason}
                </div>
                {claimDraft.missingEvidenceIds?.length ? (
                  <div className="text-xs text-red-300/80">缺少：{claimDraft.missingEvidenceIds.join('、')}</div>
                ) : null}
              </div>
              <div className="flex gap-2">
                <button
                  disabled={busy}
                  onClick={() => setClaimDraft(null)}
                  className="flex-1 rounded-lg border border-slate-700 py-2 text-xs text-slate-300 hover:bg-slate-800"
                >
                  返回修改
                </button>
                <button
                  disabled={busy || (!claimDraft.targetText && !claimDraft.conclusionText)}
                  onClick={async () => {
                    const review = claimDraft
                    await doAccuseReview(review)
                    // 请求失败时保留输入与确认卡,避免玩家重写整段指控
                    if (useGameStore.getState().error) return
                    setClaimDraft(null)
                    setAccuseText('')
                    setSelectedEvidence([])
                  }}
                  className="flex-1 rounded-lg bg-red-600 py-2 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                >
                  {busy ? '判定中...' : '提交裁决'}
                </button>
              </div>
            </div>
          )}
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
          <button
            onClick={() => { setAccuseOpen(true); setClaimDraft(null) }}
            className="w-full text-center text-[11px] text-slate-500 hover:text-red-300"
          >
            我现在就要最终指控(随时可以)
          </button>
        </div>
      )}
    </div>
  )
}
