/**
 * 真相 HumanGate 弹窗:仅在 session.pipelinePause 存在时出现。
 * 玩家确认后恢复 PipelineRuntime 并继续建案/开场;取消则清理暂停快照。
 */

import { useGameStore } from '../store'
import { ModalFrame } from './ModalFrame'
import { Icon } from './Icon'

export function TruthGateModal() {
  const pause = useGameStore((s) => s.session.pipelinePause)
  const busy = useGameStore((s) => s.busy)
  const error = useGameStore((s) => s.error)
  const resumeTruth = useGameStore((s) => s.resumeTruth)
  const cancelTruthPause = useGameStore((s) => s.cancelTruthPause)

  if (!pause) return null

  const options = pause.gate.options?.length
    ? pause.gate.options
    : [
        { id: 'accept', label: '确认并继续审查' },
        { id: 'cancel', label: '取消本次生成' },
      ]

  const choose = (optionId: string) => {
    if (optionId === 'cancel') {
      cancelTruthPause()
      return
    }
    void resumeTruth({ action: 'submit', input: optionId })
  }

  return (
    <ModalFrame
      open
      onClose={() => {}}
      zClass="z-[60]"
      cardClass="w-full max-w-lg rounded-2xl border border-amber-500/30 bg-slate-900/95 p-6 shadow-2xl backdrop-blur-md"
    >
      <div className="mb-4 flex items-start gap-3">
        <span className="mt-0.5 rounded-lg bg-amber-500/15 p-2 text-amber-300">
          <Icon name="shield" size={18} />
        </span>
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-slate-100">{pause.gate.title}</h3>
          <p className="mt-1 text-[11px] text-slate-500">真相流程已暂停，确认后继续生成案件开局。</p>
        </div>
      </div>

      {pause.gate.description && (
        <div className="mb-5 whitespace-pre-wrap rounded-xl border border-slate-700/80 bg-slate-950/60 px-4 py-3 text-sm leading-6 text-slate-300">
          {pause.gate.description}
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-5 text-red-300">
          {error}
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {options.map((option) => {
          const secondary = option.id === 'cancel'
          return (
            <button
              key={option.id}
              type="button"
              disabled={busy}
              onClick={() => choose(option.id)}
              className={
                secondary
                  ? 'rounded-lg border border-slate-700 bg-slate-900/70 px-4 py-2 text-sm text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50'
                  : 'rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50'
              }
            >
              {busy && !secondary ? '恢复中…' : option.label}
            </button>
          )
        })}
      </div>
    </ModalFrame>
  )
}
