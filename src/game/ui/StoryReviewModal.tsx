import { useRef } from 'react'
import { useGameStore } from '../store'
import { ModalFrame } from '../../ui/ModalFrame'
import { Icon } from '../../ui/Icon'
import { renderAiText } from '../../ui/renderText'
import { branchStatusLabel } from './branch-display'
import { downloadText } from './download'
import { cx } from '../../ui/cx'
import { loadGameJournal } from '../runtime/journal-store'
import { pickSceneSelectEvent } from './story-helpers'

const NAV = [
  { id: 'ending', label: '结案' },
  { id: 'setup', label: '开局' },
  { id: 'people', label: '人物' },
  { id: 'places', label: '地点' },
  { id: 'truth', label: '真相' },
  { id: 'story', label: '正文' },
] as const

/**
 * 案件剧情回顾：一局走完后，从全局视角回看「这一局生成了什么、演了什么」。
 *
 * 只记录开案阶段生成的内容（场景候选、人物、地点、真相）+ 正文（开场/回合/后日谈）。
 * 不记录过程性状态：已发现证据、NPC 最终态度、Risk、疑点、笔记等。
 *
 * 版式：左侧目录 + 右侧阅读栏。长局（几十回合）靠目录跳转，章节之间有明确分隔。
 */
export function StoryReviewModal({ open, onClose, caseId, branchId, backLabel, onBack, embedded = false }: {
  open: boolean
  onClose: () => void
  caseId: string | null
  branchId: string | null
  /** 从哪里打开的：档案 / 结局卡。用来提供「返回档案」这类回到上一步的出口。 */
  backLabel?: string
  onBack?: () => void
  /** 内嵌到设置的总档案里：不带遮罩与弹窗边框，占满父容器。 */
  embedded?: boolean
}) {
  const session = useGameStore((s) => s.session)
  const scrollRef = useRef<HTMLDivElement>(null)
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({})
  if ((!open && !embedded) || !caseId || !branchId) return null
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

  // 场景候选通常在选完场景后就被初始状态覆盖；新局记录在 scene_select 事件里，旧局退回蓝图场景描述。
  const allCheckpoints = Object.values(instance.branches).flatMap((item) => item.checkpoints)
  const sceneOptions = allCheckpoints.map((checkpoint) => checkpoint.gameState.sceneOptions).find((list) => list.length > 0) ?? []
  const chosenScene = sceneOptions.find((item) => item.sceneName === blueprint.premise.sceneName)
    ?? sceneOptions.find((item) => item.caseName === blueprint.caseName)
    ?? sceneOptions[0]
    ?? null
  const difficulty = allCheckpoints.map((checkpoint) => checkpoint.gameState.difficulty).find((value) => !!value)
    ?? lastCheckpoint?.gameState.difficulty
    ?? null
  // 「你选中的卷宗」只在被回顾的这个案件自己的运行记录里找（先看这条分支，再看同案件的其它分支）；
  // 以前从「当前正在玩的那局」的记录里找，找不到还无条件取第一条，显示、导出的都是另一个案件的卷宗。
  const caseEvents = [
    ...(session.caseInstanceId === caseId && session.branchId === branchId ? session.journal.events : []),
    ...(loadGameJournal(caseId, branch.runId)?.events ?? []),
  ]
  const sceneEvent = pickSceneSelectEvent(caseEvents, blueprint.premise.sceneName)
    ?? pickSceneSelectEvent(
      Object.values(instance.branches)
        .filter((item) => item.branchId !== branchId)
        .flatMap((item) => loadGameJournal(caseId, item.runId)?.events ?? []),
      blueprint.premise.sceneName,
    )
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

  function jump(id: string): void {
    const target = sectionRefs.current[id]
    if (!target) return
    target.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function exportMarkdown(): void {
    const lines: string[] = []
    lines.push('# ' + caseInstance.caseName)
    lines.push('')
    lines.push('- 分支：' + title)
    lines.push('- 结局：' + (ending ? branchStatusLabel(caseBranch.status, ending.outcome) : '未结束'))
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
    downloadText(caseInstance.caseName + '-' + title + '.md', lines.join('\n'), 'text/markdown;charset=utf-8')
  }

  const body = (
    <>
      <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-3">
        <div className="min-w-0">
          <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-200"><Icon name="book" size={16} />案件回顾</h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
            <span className="truncate text-slate-300">{instance.caseName}</span>
            <span className="text-slate-600">·</span>
            <span className="truncate">{title}</span>
            <span className="text-slate-600">·</span>
            <span>{ending ? branchStatusLabel(branch.status, ending.outcome) : '未结束'}</span>
            <span className="text-slate-600">·</span>
            <span>{actions.length} 回合</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onBack && <button type="button" onClick={onBack} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-300 transition hover:border-slate-500 hover:text-slate-100">{backLabel || '返回'}</button>}
          <button type="button" onClick={exportMarkdown} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 transition hover:text-slate-200">导出 Markdown</button>
          {!embedded && <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:text-slate-200">关闭</button>}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          {/* 目录改成「吸顶的横向锚点条」：不再单占一列挤正文，滚到任何位置都还看得见。
              宽度对齐正文的 max-w-2xl，长局靠它跳章节（原来一竖栏在最左边，滚下去就跟着走了）。 */}
          <div className="sticky top-0 z-10 border-b border-slate-800 bg-slate-950/95 px-5 py-2 backdrop-blur sm:px-8">
            <nav className="mx-auto flex max-w-2xl flex-wrap items-center gap-1">
              {NAV.map((item) => {
                const enabled = item.id !== 'ending' || !!ending
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!enabled}
                    onClick={() => jump(item.id)}
                    className="rounded-md px-2 py-1 text-[11px] text-slate-400 transition hover:bg-slate-800/60 hover:text-slate-200 disabled:cursor-default disabled:opacity-30"
                  >
                    {item.label}
                  </button>
                )
              })}
              <span className="ml-auto hidden text-[9px] text-slate-700 lg:inline">只含开案设定与正文，不含证据/态度等过程数据。</span>
            </nav>
          </div>
          <div className="cinema-story mx-auto max-w-2xl px-5 py-6 sm:px-8">
            {ending && (
              <section
                ref={(node) => { sectionRefs.current.ending = node }}
                className="scroll-mt-14 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-4 py-3.5"
              >
                <div className="text-[10px] font-semibold tracking-[0.18em] text-amber-300/90">结案 · {branchStatusLabel(branch.status, ending?.outcome)}</div>
                <h2 className="mt-1 text-lg font-medium text-amber-100">{ending.title}</h2>
                <p className="mt-1.5 text-[12px] leading-6 text-slate-400">{ending.summary}</p>
              </section>
            )}

            <section ref={(node) => { sectionRefs.current.setup = node }} className="mt-8 scroll-mt-14">
              <SectionTitle index="01" label="开局" accent="sky" />
              <div className={cx('mt-3 rounded-xl border border-slate-800 bg-slate-950/40 px-4 py-3.5', SECTION_ACCENT.sky.card)}>
                <dl className="grid grid-cols-2 gap-2">
                  {[
                    { label: '难度', value: difficulty || '未记录' },
                    { label: '题材', value: blueprint.caseType },
                    { label: '场景', value: blueprint.premise.sceneName },
                    { label: '玩家身份', value: protagonist?.role ?? '未记录' },
                  ].map((item) => (
                    <div key={item.label} className="rounded-lg border border-slate-800/80 bg-slate-900/40 px-3 py-2">
                      <dt className="text-[10px] text-slate-500">{item.label}</dt>
                      <dd className="mt-0.5 text-[12px] leading-5 text-slate-200">{item.value}</dd>
                    </div>
                  ))}
                </dl>

                <div className="mt-3 rounded-lg border border-slate-800/80 bg-slate-900/40 px-3.5 py-3">
                  <div className="text-[10px] text-slate-500">
                    {sceneDraft.fromDraft ? '你选中的卷宗' : '开局场景（来自真相蓝图）'}
                    {sceneDraft.genreHint ? ' · ' + sceneDraft.genreHint : ''}
                  </div>
                  <p className="mt-1.5 text-[13px] leading-7 text-slate-300">{sceneDraft.sceneDesc}</p>
                  {sceneDraft.playerHook && <p className="mt-1.5 text-[11px] leading-5 text-slate-500">入口：{sceneDraft.playerHook}</p>}
                  {!sceneDraft.fromDraft && <p className="mt-1 text-[10px] text-slate-600">这一局没有留下卷宗原文，显示的是最终采用的场景描述。</p>}
                </div>

                {protagonist && (
                  <details className="mt-3 rounded-lg border border-slate-800/70 bg-slate-900/30 px-3 py-2">
                    <summary className="cursor-pointer text-[10px] text-slate-500">玩家身份设定（关系 / 动机 / 权限 / 不知道）</summary>
                    <ul className="mt-1.5 space-y-1 text-[11px] leading-5 text-slate-400">
                      <li>关系：{protagonist.connection}</li>
                      <li>动机：{protagonist.stake}</li>
                      <li>权限：{protagonist.access}</li>
                      <li>不知道：{protagonist.limits}</li>
                    </ul>
                  </details>
                )}
              </div>
            </section>

            {blueprint.npcs.length > 0 && (
              <section ref={(node) => { sectionRefs.current.people = node }} className="mt-8 scroll-mt-14">
                <SectionTitle index="02" label="人物" hint={String(blueprint.npcs.length)} accent="violet" />
                <div className="mt-3 space-y-3">
                  {blueprint.npcs.map((npc) => (
                    <div key={npc.id} className={cx('rounded-xl border border-slate-800 bg-slate-950/40 px-4 py-3.5', SECTION_ACCENT.violet.card)}>
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-sm font-medium text-slate-100">{npc.name}</span>
                        <span className="text-[11px] text-slate-500">{npc.publicIdentity}</span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {npc.personality.traits.map((trait) => <span key={trait} className="rounded border border-slate-700/80 bg-slate-800/40 px-1.5 py-0.5 text-[10px] text-slate-300">{trait}</span>)}
                      </div>
                      <dl className="mt-2.5 space-y-1 text-[11px] leading-5">
                        <div className="flex gap-2"><dt className="w-16 shrink-0 text-slate-500">说话方式</dt><dd className="text-slate-300">{npc.personality.speechStyle}</dd></div>
                        <div className="flex gap-2"><dt className="w-16 shrink-0 text-slate-500">看重 / 怕失去</dt><dd className="text-slate-300">{npc.personality.valuesAndFears}</dd></div>
                      </dl>
                      <details className="mt-2.5 rounded-lg border border-slate-800/70 bg-slate-900/40 px-3 py-2">
                        <summary className="cursor-pointer text-[10px] text-slate-500">底牌（剧透）</summary>
                        <ul className="mt-1.5 space-y-1 text-[11px] leading-5 text-slate-400">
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
              <section ref={(node) => { sectionRefs.current.places = node }} className="mt-8 scroll-mt-14">
                <SectionTitle index="03" label="地点" hint={String(blueprint.locations.length)} accent="emerald" />
                <ul className={cx('mt-3 divide-y divide-slate-800 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/40', SECTION_ACCENT.emerald.card)}>
                  {blueprint.locations.map((location) => (
                    <li key={location.id} className="px-4 py-3">
                      <div className="text-[12px] font-medium text-slate-200">{location.name}</div>
                      <p className="mt-1 text-[11px] leading-5 text-slate-400">{location.publicDesc}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section ref={(node) => { sectionRefs.current.truth = node }} className="mt-8 scroll-mt-14">
              <SectionTitle index="04" label="案件真相" spoiler accent="rose" />
              <details className={cx('mt-3 rounded-xl border border-slate-800 bg-slate-950/40 px-4 py-3', SECTION_ACCENT.rose.card)}>
                <summary className="cursor-pointer text-[10px] text-slate-500">展开（剧透）</summary>
                <div className="mt-2 space-y-2 text-[13px] leading-7 text-slate-300">
                  <p>{blueprint.worldTruth.summary}</p>
                  <p className="text-[12px] leading-6 text-slate-500">机制：{blueprint.worldTruth.coreMechanism}</p>
                  <p className="text-[12px] leading-6 text-slate-500">成因：{blueprint.worldTruth.motiveOrRootCause}</p>
                </div>
              </details>
            </section>

            <section ref={(node) => { sectionRefs.current.story = node }} className="mt-8 scroll-mt-14">
              <SectionTitle index="05" label="正文" hint={actions.length + ' 回合'} accent="amber" />
              <div className="mt-3">

                {opening && (
                  <article className="mt-2">
                    <div className="mb-2 text-[10px] text-amber-200/70">开场</div>
                    <div className="prose-indent story-body leading-8 text-slate-200">{renderAiText(opening.narratorBody)}</div>
                  </article>
                )}

                {actions.map((entry, index) => (
                  <article key={entry.turnId} className="mt-8">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-amber-400/10 px-2 py-0.5 text-[10px] text-amber-200/80">第 {index + 1} 回合</span>
                      <span className="h-px flex-1 bg-slate-800" aria-hidden="true" />
                    </div>
                    <blockquote className="mt-3 border-l-2 border-slate-700 pl-3 text-[12px] leading-6 text-slate-400">
                      <span className="text-slate-600">你：</span>{entry.playerInput}
                    </blockquote>
                    <div className="prose-indent mt-3 story-body leading-8 text-slate-200">{renderAiText(entry.narratorBody)}</div>
                  </article>
                ))}

                {rebounds.map((entry) => (
                  <article key={entry.turnId} className="mt-8">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-slate-800/80 px-2 py-0.5 text-[10px] text-slate-300">指认被驳回 · 现场反应</span>
                      <span className="h-px flex-1 bg-slate-800" aria-hidden="true" />
                    </div>
                    <div className="prose-indent mt-3 story-body leading-8 text-slate-200">{renderAiText(entry.narratorBody)}</div>
                  </article>
                ))}

                {epilogue && (
                  <article className="mt-8 rounded-xl border border-amber-500/20 bg-amber-500/[0.04] px-4 py-3.5">
                    <div className="text-[10px] font-semibold tracking-[0.18em] text-amber-200/80">后日谈</div>
                    <div className="prose-indent mt-2 story-body leading-8 text-slate-200">{renderAiText(epilogue.narratorBody)}</div>
                  </article>
                )}

                {!epilogue && ending && (
                  <p className="mt-6 text-[11px] text-slate-600">这一局还没有生成后日谈；结局摘要已在上方。</p>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>
    </>
  )
  if (embedded) {
    return <div className="flex h-full min-h-0 w-full flex-col overflow-hidden border-l border-[var(--line)]">{body}</div>
  }
  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900">
      {body}
    </ModalFrame>
  )
}

const SECTION_ACCENT = {
  sky: { bar: 'bg-sky-400/70', title: 'text-sky-100', line: 'border-sky-500/20', card: 'border-l-2 border-l-sky-400/40' },
  violet: { bar: 'bg-violet-400/70', title: 'text-violet-100', line: 'border-violet-500/20', card: 'border-l-2 border-l-violet-400/40' },
  emerald: { bar: 'bg-emerald-400/70', title: 'text-emerald-100', line: 'border-emerald-500/20', card: 'border-l-2 border-l-emerald-400/40' },
  rose: { bar: 'bg-rose-400/70', title: 'text-rose-100', line: 'border-rose-500/20', card: 'border-l-2 border-l-rose-400/40' },
  amber: { bar: 'bg-amber-400/70', title: 'text-amber-100', line: 'border-amber-500/20', card: 'border-l-2 border-l-amber-400/40' },
} as const

type SectionAccent = keyof typeof SECTION_ACCENT

/** 章节标题：色条 + 编号 + 名称，和内容之间留一条同色系分隔线，保证板块边界与颜色都能区分。 */
function SectionTitle({ index, label, hint, spoiler, accent }: { index: string; label: string; hint?: string; spoiler?: boolean; accent: SectionAccent }) {
  const tone = SECTION_ACCENT[accent]
  return (
    <div className={cx('flex items-baseline gap-2 border-b pb-1.5', tone.line)}>
      <span className={cx('h-3 w-[3px] self-center rounded-full', tone.bar)} aria-hidden="true" />
      <span className="text-[10px] tabular-nums text-slate-600">{index}</span>
      <h2 className={cx('text-[13px] font-semibold', tone.title)}>{label}</h2>
      {hint && <span className="text-[10px] text-slate-600">{hint}</span>}
      {spoiler && <span className="rounded border border-rose-500/30 px-1 text-[9px] text-rose-300/80">剧透</span>}
    </div>
  )
}