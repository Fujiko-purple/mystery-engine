import { useGameStore } from '../store'
import { ModalFrame } from '../../ui/ModalFrame'
import { Icon } from '../../ui/Icon'
import { renderAiText } from '../../ui/renderText'
import { branchStatusLabel } from './branch-display'

/**
 * 案件剧情回顾：一局走完后，从全局视角回看「这一局生成了什么、演了什么」。
 *
 * 只记录开案阶段生成的内容（场景候选、人物、地点、真相）+ 正文（开场/回合/后日谈）。
 * 不记录过程性状态：已发现证据、NPC 最终态度、Risk、疑点、笔记等。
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
  const ending = lastCheckpoint?.gameState.ending ?? null
  const transcript = branch.transcript
  const opening = transcript.find((entry) => entry.stepType === 'opening') ?? null
  const actions = transcript.filter((entry) => entry.stepType === 'action')
  const rebounds = transcript.filter((entry) => entry.stepType === 'failed_accusation')
  const epilogue = transcript.find((entry) => entry.stepType === 'epilogue') ?? null
  const protagonist = blueprint.premise.protagonist

  // 场景候选只存在于「选完场景之后」的最早状态里；当前分支可能从第 4 回合才分叉，
  // 所以要到整个案件的所有分支快照里找一份带候选的，而不是只看本分支第一个快照。
  const allCheckpoints = Object.values(instance.branches).flatMap((item) => item.checkpoints)
  const sceneOptions = allCheckpoints.map((checkpoint) => checkpoint.gameState.sceneOptions).find((list) => list.length > 0) ?? []
  const chosenScene = sceneOptions.find((item) => item.sceneName === blueprint.premise.sceneName)
    ?? sceneOptions.find((item) => item.caseName === blueprint.caseName)
    ?? sceneOptions[0]
    ?? null
  const difficulty = allCheckpoints.map((checkpoint) => checkpoint.gameState.difficulty).find((value) => !!value)
    ?? lastCheckpoint?.gameState.difficulty
    ?? null

  // 场景候选通常在选完场景后就被初始状态覆盖，落盘时只剩 journal 里的 scene_select 事件。
  // 新局记录 sceneDesc，旧局只有 sceneName/genreHint/playerHook；都没有时退回蓝图的场景描述。
  const sceneEvent = session.journal.events.find((event) => {
    if (event.kind !== 'scene_select') return false
    const detail = (event.detail ?? {}) as Record<string, unknown>
    return String(detail.sceneName ?? '') === blueprint.premise.sceneName
  }) ?? session.journal.events.find((event) => event.kind === 'scene_select')
  const sceneEventDetail = (sceneEvent?.detail ?? {}) as Record<string, unknown>
  const sceneDraft = chosenScene
    ? { genreHint: chosenScene.genreHint, sceneDesc: chosenScene.sceneDesc, playerHook: chosenScene.playerHook ?? '', fromDraft: true }
    : String(sceneEventDetail.sceneDesc ?? '').trim()
      ? {
          genreHint: String(sceneEventDetail.genreHint ?? ''),
          sceneDesc: String(sceneEventDetail.sceneDesc ?? ''),
          playerHook: String(sceneEventDetail.playerHook ?? ''),
          fromDraft: true,
        }
      : { genreHint: '', sceneDesc: blueprint.premise.sceneDesc, playerHook: blueprint.premise.openingHook, fromDraft: false }

  function exportMarkdown(): void {
    const lines: string[] = []
    lines.push('# ' + caseInstance.caseName)
    lines.push('')
    lines.push('- 分支：' + title)
    lines.push('- 结局：' + (ending ? branchStatusLabel(caseBranch.status) : '未结束'))
    lines.push('- 难度：' + (difficulty || '未记录'))
    lines.push('- 回合：' + actions.length)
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
    lines.push('')
    lines.push('### ' + (sceneDraft.fromDraft ? '选中的卷宗' : '开局场景（来自真相蓝图）'))
    lines.push('')
    if (sceneDraft.genreHint) lines.push('题材：' + sceneDraft.genreHint)
    lines.push('')
    lines.push(sceneDraft.sceneDesc)
    if (sceneDraft.playerHook) {
      lines.push('')
      lines.push('> ' + sceneDraft.playerHook)
    }
    if (protagonist) {
      lines.push('')
      lines.push('### 玩家身份设定')
      lines.push('')
      lines.push('- 关系：' + protagonist.connection)
      lines.push('- 动机：' + protagonist.stake)
      lines.push('- 权限：' + protagonist.access)
      lines.push('- 不知道：' + protagonist.limits)
    }
    if (blueprint.npcs.length > 0) {
      lines.push('')
      lines.push('## 人物')
      for (const npc of blueprint.npcs) {
        lines.push('')
        lines.push('### ' + npc.name)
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
    if (blueprint.locations.length > 0) {
      lines.push('')
      lines.push('## 地点')
      for (const location of blueprint.locations) {
        lines.push('')
        lines.push('### ' + location.name)
        lines.push('')
        lines.push(location.publicDesc)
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
            <span>{actions.length} 回合</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={exportMarkdown} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 transition hover:text-slate-200">导出 Markdown</button>
          <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:text-slate-200">关闭</button>
        </div>
      </div>
      <div className="cinema-story min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-8">
        <div className="mx-auto max-w-2xl">
          {ending && (
            <section className="mb-7">
              <div className="text-[10px] font-semibold tracking-[0.18em] text-amber-300/90">结案 · {branchStatusLabel(branch.status)}</div>
              <h2 className="mt-1 text-lg font-medium text-amber-100">{ending.title}</h2>
              <p className="mt-1.5 text-[12px] leading-6 text-slate-400">{ending.summary}</p>
            </section>
          )}

          <section className="border-t border-slate-800/80 pt-4">
            <h2 className="text-[11px] font-semibold tracking-[0.18em] text-slate-500">开局</h2>
            <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-[12px] leading-6">
              <div className="flex gap-1.5"><dt className="text-slate-500">难度</dt><dd className="text-slate-300">{difficulty || '未记录'}</dd></div>
              <div className="flex gap-1.5"><dt className="text-slate-500">题材</dt><dd className="text-slate-300">{blueprint.caseType}</dd></div>
              <div className="col-span-2 flex gap-1.5"><dt className="text-slate-500">场景</dt><dd className="text-slate-300">{blueprint.premise.sceneName}</dd></div>
              <div className="col-span-2 flex gap-1.5"><dt className="text-slate-500">身份</dt><dd className="text-slate-300">{protagonist?.role ?? '未记录'}</dd></div>
            </dl>

            <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/40 px-4 py-3">
              <div className="text-[10px] text-slate-500">
                {sceneDraft.fromDraft ? '你选中的卷宗' : '开局场景（来自真相蓝图）'}
                {sceneDraft.genreHint ? ' · ' + sceneDraft.genreHint : ''}
              </div>
              <p className="mt-1.5 text-[13px] leading-7 text-slate-300">{sceneDraft.sceneDesc}</p>
              {sceneDraft.playerHook && <p className="mt-2 text-[11px] leading-5 text-slate-500">入口：{sceneDraft.playerHook}</p>}
              {!sceneDraft.fromDraft && <p className="mt-1 text-[10px] text-slate-600">这一局没有留下卷宗原文，显示的是最终采用的场景描述。</p>}
            </div>

            {protagonist && (
              <details className="mt-2 text-[11px] text-slate-500">
                <summary className="cursor-pointer select-none">身份设定（关系 / 动机 / 权限 / 不知道）</summary>
                <ul className="mt-1.5 space-y-1 pl-4 text-[11px] leading-5 text-slate-500">
                  <li>关系：{protagonist.connection}</li>
                  <li>动机：{protagonist.stake}</li>
                  <li>权限：{protagonist.access}</li>
                  <li>不知道：{protagonist.limits}</li>
                </ul>
              </details>
            )}
          </section>

          {blueprint.npcs.length > 0 && (
            <section className="mt-7 border-t border-slate-800/80 pt-4">
              <h2 className="text-[11px] font-semibold tracking-[0.18em] text-slate-500">人物</h2>
              <div className="mt-2 space-y-3">
                {blueprint.npcs.map((npc) => (
                  <div key={npc.id}>
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="text-[13px] font-medium text-slate-200">{npc.name}</span>
                      <span className="text-[11px] text-slate-500">{npc.publicIdentity}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {npc.personality.traits.map((trait) => <span key={trait} className="rounded border border-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">{trait}</span>)}
                    </div>
                    <p className="mt-1.5 text-[11px] leading-5 text-slate-400">说话方式：{npc.personality.speechStyle}</p>
                    <p className="mt-0.5 text-[11px] leading-5 text-slate-400">看重 / 怕失去：{npc.personality.valuesAndFears}</p>
                    <details className="mt-1 text-[11px] text-slate-500">
                      <summary className="cursor-pointer select-none">底牌（剧透）</summary>
                      <ul className="mt-1 space-y-0.5 pl-4 leading-5">
                        <li>隐瞒：{npc.secret}</li>
                        <li>知情范围：{npc.knowledgeScope}</li>
                      </ul>
                    </details>
                  </div>
                ))}
              </div>
            </section>
          )}

          {blueprint.locations.length > 0 && (
            <section className="mt-7 border-t border-slate-800/80 pt-4">
              <h2 className="text-[11px] font-semibold tracking-[0.18em] text-slate-500">地点</h2>
              <ul className="mt-2 space-y-1.5 text-[12px] leading-6 text-slate-400">
                {blueprint.locations.map((location) => (
                  <li key={location.id}><span className="text-slate-300">{location.name}</span>：{location.publicDesc}</li>
                ))}
              </ul>
            </section>
          )}

          <section className="mt-7 border-t border-slate-800/80 pt-4">
            <details>
              <summary className="cursor-pointer select-none text-[11px] font-semibold tracking-[0.18em] text-slate-500">案件真相（剧透）</summary>
              <div className="mt-2 space-y-1.5 text-[13px] leading-7 text-slate-300">
                <p>{blueprint.worldTruth.summary}</p>
                <p className="text-[12px] leading-6 text-slate-500">机制：{blueprint.worldTruth.coreMechanism}</p>
                <p className="text-[12px] leading-6 text-slate-500">成因：{blueprint.worldTruth.motiveOrRootCause}</p>
              </div>
            </details>
          </section>

          <div className="mt-7 border-t border-slate-800/80 pt-4">
            <h2 className="text-[11px] font-semibold tracking-[0.18em] text-slate-500">正文</h2>
          </div>

          {opening && (
            <article className="mt-4">
              <div className="mb-2 text-[10px] text-amber-200/70">开场</div>
              <div className="prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(opening.narratorBody)}</div>
            </article>
          )}

          {actions.map((entry, index) => (
            <article key={entry.turnId} className="mt-6">
              <div className="mb-2 text-[10px] text-slate-500">第 {index + 1} 回合</div>
              <p className="mb-2 border-l-2 border-slate-800 pl-3 text-[12px] leading-6 text-slate-400">
                <span className="text-slate-600">你：</span>{entry.playerInput}
              </p>
              <div className="prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(entry.narratorBody)}</div>
            </article>
          ))}

          {rebounds.map((entry) => (
            <article key={entry.turnId} className="mt-6">
              <div className="mb-2 text-[10px] text-slate-500">指认被驳回 · 现场反应</div>
              <div className="prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(entry.narratorBody)}</div>
            </article>
          ))}

          {epilogue && (
            <article className="mt-8">
              <div className="mb-2 text-[10px] text-amber-200/70">后日谈</div>
              <div className="prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(epilogue.narratorBody)}</div>
            </article>
          )}

          {!epilogue && ending && (
            <p className="mt-6 text-[11px] text-slate-600">这一局还没有生成后日谈；结局摘要已在上方。</p>
          )}
        </div>
      </div>
    </ModalFrame>
  )
}