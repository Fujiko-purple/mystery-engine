import { useGameStore } from '../store'
import { ModalFrame } from '../../ui/ModalFrame'
import { Icon } from '../../ui/Icon'
import { renderAiText } from '../../ui/renderText'
import { branchStatusLabel } from './branch-display'

const ATTITUDE_LABEL: Record<string, string> = {
  cooperative: '配合',
  guarded: '戒备',
  hostile: '敌对',
  fled: '已离开',
}

const ATTITUDE_CLASS: Record<string, string> = {
  cooperative: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  guarded: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  hostile: 'border-red-500/30 bg-red-500/10 text-red-300',
  fled: 'border-slate-600 bg-slate-800/60 text-slate-400',
}

/**
 * 案件剧情回顾：把一局完整走完的干净内容按顺序摊开，供玩家回看。
 *
 * 内容分三层：
 * 1) 开局：难度、选中的场景候选、玩家身份；
 * 2) 舞台设定：人物档案（含底牌）与本案档案（地点、已发现证据）；
 * 3) 正文：开场、逐回合、指认回弹、后日谈。
 *
 * 只读：不调模型、不改状态、不暴露内部 ID / 调用记录。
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
  // 闭包（导出 Markdown）里也要用，先把非空值固定下来，避免 TS 认为可能为 null。
  const caseInstance = instance
  const caseBranch = branch
  const title = session.store.listBranches(caseId).find((item) => item.branchId === branchId)?.title || instance.caseName
  const lastCheckpoint = branch.checkpoints[branch.checkpoints.length - 1]
  const firstCheckpoint = branch.checkpoints[0]
  const ending = lastCheckpoint?.gameState.ending ?? null
  const finalState = lastCheckpoint?.gameState ?? null
  const baseState = firstCheckpoint?.gameState ?? null
  const difficulty = finalState?.difficulty ?? baseState?.difficulty ?? null
  const sceneOptions = baseState?.sceneOptions ?? []
  const chosenScene = sceneOptions.find((item) => item.sceneName === blueprint.premise.sceneName)
    ?? sceneOptions.find((item) => item.caseName === blueprint.caseName)
    ?? sceneOptions[0]
    ?? null
  const transcript = branch.transcript
  const opening = transcript.find((entry) => entry.stepType === 'opening') ?? null
  const actions = transcript.filter((entry) => entry.stepType === 'action')
  const rebounds = transcript.filter((entry) => entry.stepType === 'failed_accusation')
  const epilogue = transcript.find((entry) => entry.stepType === 'epilogue') ?? null
  const npcStates = finalState?.npcStates ?? {}
  const discovered = finalState ? Object.values(finalState.discoveredEvidence) : []
  const protagonist = blueprint.premise.protagonist

  function exportMarkdown(): void {
    const lines: string[] = []
    lines.push('# ' + caseInstance.caseName)
    lines.push('')
    lines.push('- 分支：' + title)
    lines.push('- 结局：' + (ending ? branchStatusLabel(caseBranch.status) : '未结束'))
    lines.push('- 难度：' + (difficulty || '未记录'))
    lines.push('- 回放回合：' + actions.length + ' · 已发现证据：' + discovered.length)
    if (ending) {
      lines.push('')
      lines.push('## 结案')
      lines.push('')
      lines.push('**' + ending.title + '**')
      lines.push('')
      lines.push(ending.summary)
    }
    lines.push('')
    lines.push('## 开局')
    lines.push('')
    lines.push('- 场景：' + blueprint.premise.sceneName)
    lines.push('- 题材：' + blueprint.caseType)
    lines.push('- 玩家身份：' + (protagonist?.role ?? '未记录'))
    if (chosenScene) {
      lines.push('')
      lines.push('### 当时选中的场景候选')
      lines.push('')
      if (chosenScene.genreHint) lines.push('题材：' + chosenScene.genreHint)
      lines.push('')
      lines.push(chosenScene.sceneDesc)
      if (chosenScene.playerHook) {
        lines.push('')
        lines.push('> ' + chosenScene.playerHook)
      }
    }
    if (blueprint.npcs.length > 0) {
      lines.push('')
      lines.push('## 人物档案')
      for (const npc of blueprint.npcs) {
        const attitude = npcStates[npc.id]?.attitude
        lines.push('')
        lines.push('### ' + npc.name + (attitude ? '（' + (ATTITUDE_LABEL[attitude] ?? attitude) + '）' : ''))
        lines.push('')
        lines.push(npc.publicIdentity)
        lines.push('')
        lines.push('- 性格：' + npc.personality.traits.join('、'))
        lines.push('- 说话方式：' + npc.personality.speechStyle)
        lines.push('- 看重/怕失去：' + npc.personality.valuesAndFears)
        lines.push('- 隐瞒的事：' + npc.secret)
        lines.push('- 知情范围：' + npc.knowledgeScope)
      }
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
            <span>{actions.length} 回合 · {discovered.length} 条证据</span>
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

        <section className="mb-5 rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-3">
          <div className="text-[10px] font-semibold tracking-[0.16em] text-slate-500">开局</div>
          <dl className="mt-2 grid gap-x-6 gap-y-1.5 text-[12px] leading-6 sm:grid-cols-2">
            <div className="flex gap-2"><dt className="text-slate-500">难度</dt><dd className="text-slate-300">{difficulty || '未记录'}</dd></div>
            <div className="flex gap-2"><dt className="text-slate-500">题材</dt><dd className="text-slate-300">{blueprint.caseType}</dd></div>
            <div className="flex gap-2"><dt className="text-slate-500">场景</dt><dd className="text-slate-300">{blueprint.premise.sceneName}</dd></div>
            <div className="flex gap-2"><dt className="text-slate-500">玩家身份</dt><dd className="text-slate-300">{protagonist?.role ?? '未记录'}</dd></div>
          </dl>
          {chosenScene && (
            <details className="mt-3 rounded-lg border border-slate-800/80 bg-slate-900/40 px-3 py-2">
              <summary className="cursor-pointer text-[10px] text-slate-500">当时选中的场景候选{chosenScene.genreHint ? ' · ' + chosenScene.genreHint : ''}</summary>
              <p className="mt-2 text-[12px] leading-6 text-slate-300">{chosenScene.sceneDesc}</p>
              {chosenScene.playerHook && <p className="mt-1 text-[11px] leading-5 text-slate-500">入口：{chosenScene.playerHook}</p>}
            </details>
          )}
        </section>

        {blueprint.npcs.length > 0 && (
          <section className="mb-5 space-y-2">
            <div className="text-[10px] font-semibold tracking-[0.16em] text-slate-500">人物档案</div>
            {blueprint.npcs.map((npc) => {
              const attitude = npcStates[npc.id]?.attitude
              return (
                <div key={npc.id} className="rounded-xl border border-slate-800 bg-slate-950/40 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-medium text-slate-200">{npc.name}</span>
                    {attitude && <span className={'rounded-full border px-1.5 py-0.5 text-[9px] ' + (ATTITUDE_CLASS[attitude] ?? ATTITUDE_CLASS.guarded)}>{ATTITUDE_LABEL[attitude] ?? attitude}</span>}
                  </div>
                  <p className="mt-1 text-[11px] leading-5 text-slate-500">{npc.publicIdentity}</p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {npc.personality.traits.map((trait) => <span key={trait} className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-400">{trait}</span>)}
                  </div>
                  <p className="mt-2 text-[11px] leading-5 text-slate-400">说话方式：{npc.personality.speechStyle}</p>
                  <p className="mt-0.5 text-[11px] leading-5 text-slate-400">看重 / 怕失去：{npc.personality.valuesAndFears}</p>
                  <details className="mt-2 rounded-lg border border-slate-800/70 bg-slate-900/30 px-2.5 py-1.5">
                    <summary className="cursor-pointer text-[10px] text-slate-500">底牌（剧透）</summary>
                    <p className="mt-1 text-[11px] leading-5 text-slate-400">隐瞒：{npc.secret}</p>
                    <p className="mt-1 text-[11px] leading-5 text-slate-500">知情范围：{npc.knowledgeScope}</p>
                  </details>
                </div>
              )
            })}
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

        <details className="mb-6 rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-3">
          <summary className="cursor-pointer text-[10px] font-semibold tracking-[0.16em] text-slate-500">本案档案（地点 · 已发现证据）</summary>
          <div className="mt-2 space-y-3">
            <div>
              <div className="text-[10px] text-slate-500">地点</div>
              <ul className="mt-1 space-y-1 text-[12px] leading-6 text-slate-400">
                {blueprint.locations.map((location) => <li key={location.id}>· {location.name}：{location.publicDesc}</li>)}
              </ul>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">已发现证据</div>
              {discovered.length === 0 ? <p className="mt-1 text-[11px] text-slate-600">这一局没有记录到证据。</p> : (
                <ul className="mt-1 space-y-1.5 text-[12px] leading-6 text-slate-400">
                  {discovered.map((item) => <li key={item.evidenceId}>· <span className="text-slate-300">{item.title}</span>：{item.factText}</li>)}
                </ul>
              )}
            </div>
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
