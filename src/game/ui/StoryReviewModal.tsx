import { useGameStore } from '../store'
import { ModalFrame } from '../../ui/ModalFrame'
import { Icon } from '../../ui/Icon'
import { renderAiText } from '../../ui/renderText'
import { branchStatusLabel } from './branch-display'

/**
 * 案件剧情回顾：把一局完整走完的干净正文按顺序摊开，供玩家回看。
 *
 * 只读：不调模型、不改状态、不暴露内部 ID / 调用记录。
 * 数据全部来自该分支的 transcript + 蓝图 + 最后一次 checkpoint 的 ending，
 * 所以只有「已经到达结局」的分支才会有内容可读。
 */
export function StoryReviewModal({ open, onClose, caseId, branchId }: {
  open: boolean
  onClose: () => void
  caseId: string | null
  branchId: string | null
}) {
  const session = useGameStore((s) => s.session)
  if (!open || !caseId || !branchId) return null
  const instance = session.store.getCase(caseId)
  const branch = instance?.branches[branchId]
  if (!instance || !branch) return null
  const blueprint = instance.blueprint
  const title = session.store.listBranches(caseId).find((item) => item.branchId === branchId)?.title || instance.caseName
  // 闭包（导出 Markdown）里也要用，先把非空值固定下来，避免 TS 认为可能为 null。
  const caseInstance = instance
  const caseBranch = branch
  const ending = branch.checkpoints[branch.checkpoints.length - 1]?.gameState.ending ?? null
  const transcript = branch.transcript
  const opening = transcript.find((entry) => entry.stepType === 'opening') ?? null
  const actions = transcript.filter((entry) => entry.stepType === 'action')
  const rebounds = transcript.filter((entry) => entry.stepType === 'failed_accusation')
  const epilogue = transcript.find((entry) => entry.stepType === 'epilogue') ?? null
  const discovered = branch.checkpoints[branch.checkpoints.length - 1]
    ? Object.keys(branch.checkpoints[branch.checkpoints.length - 1].gameState.discoveredEvidence).length
    : 0

  function exportMarkdown(): void {
    const lines: string[] = []
    lines.push('# ' + caseInstance.caseName)
    lines.push('')
    lines.push('- 分支：' + title)
    lines.push('- 结局：' + (ending ? branchStatusLabel(caseBranch.status) : '未结束'))
    lines.push('- 回放回合：' + actions.length + ' · 已发现证据：' + discovered)
    if (ending) {
      lines.push('')
      lines.push('## 结案')
      lines.push('')
      lines.push('**' + ending.title + '**')
      lines.push('')
      lines.push(ending.summary)
    }
    lines.push('')
    lines.push('## 案件真相')
    lines.push('')
    lines.push(caseInstance.blueprint.worldTruth.summary)
    lines.push('')
    lines.push('机制：' + caseInstance.blueprint.worldTruth.coreMechanism)
    lines.push('')
    lines.push('成因：' + caseInstance.blueprint.worldTruth.motiveOrRootCause)
    if (opening) {
      lines.push('')
      lines.push('## 开场')
      lines.push('')
      lines.push(opening.narratorBody)
    }
    actions.forEach((entry, index) => {
      lines.push('')
      lines.push('## 第 ' + (index + 1) + ' 回合')
      lines.push('')
      lines.push('> ' + entry.playerInput.replace(/\n/g, ' '))
      lines.push('')
      lines.push(entry.narratorBody)
    })
    rebounds.forEach((entry) => {
      lines.push('')
      lines.push('## 指认回弹')
      lines.push('')
      lines.push(entry.narratorBody)
    })
    if (epilogue) {
      lines.push('')
      lines.push('## 后日谈')
      lines.push('')
      lines.push(epilogue.narratorBody)
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = (caseInstance.caseName + '-' + title).replace(/[\\/:*?"<>|]/g, '_') + '.md'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900">
      <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-3">
        <div className="min-w-0">
          <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-200"><Icon name="book" size={16} />案件回顾</h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
            <span className="truncate text-slate-300">{instance.caseName}</span>
            <span className="text-slate-600">·</span>
            <span className="truncate">{title}</span>
            <span className="text-slate-600">·</span>
            <span>{ending ? branchStatusLabel(branch.status) : '未结束'}</span>
            <span className="text-slate-600">·</span>
            <span>{actions.length} 回合 · {discovered} 条证据</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={exportMarkdown} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 transition hover:text-slate-200">导出 Markdown</button>
          <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:text-slate-200">关闭</button>
        </div>
      </div>
      <div className="cinema-story min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-7">
        {ending && (
          <section className="mb-5 rounded-xl border border-amber-500/25 bg-amber-500/5 px-4 py-3">
            <div className="text-[10px] font-semibold tracking-[0.16em] text-amber-300">结案 · {branchStatusLabel(branch.status)}</div>
            <div className="mt-1 text-sm font-medium text-amber-100">{ending.title}</div>
            <p className="mt-1 text-[12px] leading-6 text-slate-400">{ending.summary}</p>
          </section>
        )}

        <details className="mb-5 rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-3">
          <summary className="cursor-pointer text-[10px] font-semibold tracking-[0.16em] text-slate-500">案件真相（剧透）</summary>
          <div className="mt-2 space-y-2 text-[13px] leading-7 text-slate-300">
            <p>{blueprint.worldTruth.summary}</p>
            <p className="text-[12px] leading-6 text-slate-500">机制：{blueprint.worldTruth.coreMechanism}</p>
            <p className="text-[12px] leading-6 text-slate-500">成因：{blueprint.worldTruth.motiveOrRootCause}</p>
          </div>
        </details>

        {opening && (
          <article className="mb-6">
            <div className="mb-2 text-[10px] font-semibold tracking-[0.16em] text-amber-200/80">开场</div>
            <div className="prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(opening.narratorBody)}</div>
          </article>
        )}

        {actions.map((entry, index) => (
          <article key={entry.turnId} className="mb-6">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
              <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-slate-300">第 {index + 1} 回合</span>
            </div>
            <p className="mb-2 rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-[12px] leading-6 text-slate-300">
              <span className="text-slate-500">你：</span>{entry.playerInput}
            </p>
            <div className="prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(entry.narratorBody)}</div>
          </article>
        ))}

        {rebounds.map((entry) => (
          <article key={entry.turnId} className="mb-6">
            <div className="mb-2 text-[10px] font-semibold tracking-[0.16em] text-slate-500">指认被驳回 · 现场反应</div>
            <div className="prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(entry.narratorBody)}</div>
          </article>
        ))}

        {epilogue && (
          <article className="mb-2">
            <div className="mb-2 text-[10px] font-semibold tracking-[0.16em] text-amber-200/80">后日谈</div>
            <div className="prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(epilogue.narratorBody)}</div>
          </article>
        )}

        {!epilogue && ending && (
          <p className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-[11px] text-slate-500">这一局还没有生成后日谈；结局摘要已在上方。</p>
        )}
      </div>
    </ModalFrame>
  )
}