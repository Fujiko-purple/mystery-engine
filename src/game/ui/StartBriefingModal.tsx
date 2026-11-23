/**
 * 立案核验（Pre-flight Check）。
 *
 * 只读面板：打开不改任何配置、不调用模型；确认后由调用方 requestScenes()。
 * 三块：场景约束包 → 模型路由（11 阶段）→ 提示词版本（14 份）。
 * 数据来自 localStorage 与启动缓存（提示词生效版本名）；只有约束包需要读 content 文件。
 */
import { caseTypeLabel } from './case-meta'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Icon } from '../../ui/Icon'
import { ModalFrame } from '../../ui/ModalFrame'
import { cx } from '../../ui/cx'
import { describeLlmStageRoute, type LlmRouteSource, type LlmStageRoute } from '../../config'
import { PROMPT_IDS, type PromptId } from '../prompts/ids'
import { getPrompt } from '../prompts/index'
import { getContentPromptDefault, getPromptContentMeta, isPromptContentAvailable } from '../runtime/prompt-content'
import { listContentFiles, readContentFile } from '../runtime/content-client'
import { loadActiveConstraintPackId } from '../runtime/constraint-pack-settings'
import { loadConstraintPack } from '../runtime/constraint-pack-store'
import { normalizeConstraintPack, type SceneConstraintPack } from '../domain/constraint-pack'
import { loadHistoryLimit } from '../runtime/history-settings'
import { endingTitleOfCase, historyLineFor, listFinishedCases } from '../runtime/history'
import type { CaseInstance } from '../domain/checkpoint'
import { useGameStore } from '../store'
import { useShellStore, type ShellSettingsTab } from './shell-store'
import { isComposingKey, topModalLayerId } from '../../ui/interaction'

/** 核验面板在 data-modal-layer 上的标识：键盘处理只在它是最上层弹窗时生效。 */
const BRIEFING_LAYER = 'start-briefing'

interface StageDef {
  stage: string
  label: string
  group: 'prep' | 'play'
  /** 按需触发：不是每局都会跑。 */
  conditional?: boolean
}

/** 实际会调用模型的 11 个阶段（5 + 6）；顺序即面板顺序。 */
const STAGES: StageDef[] = [
  { stage: 'scene_generate', label: '场景候选', group: 'prep' },
  { stage: 'truth_generate', label: '真相蓝图', group: 'prep' },
  { stage: 'truth_review', label: '蓝图审查', group: 'prep' },
  { stage: 'truth_revise', label: '蓝图修正', group: 'prep', conditional: true },
  { stage: 'opening', label: '原子开场', group: 'prep' },
  { stage: 'turn', label: '行动回合', group: 'play' },
  { stage: 'state_sync', label: '状态补全', group: 'play', conditional: true },
  { stage: 'reasoning', label: '推理复盘', group: 'play' },
  { stage: 'accuse', label: '终局裁决', group: 'play' },
  { stage: 'accusation_rebound', label: '指认回弹', group: 'play', conditional: true },
  { stage: 'epilogue', label: '结局后日谈', group: 'play' },
]

const SOURCE_LABEL: Record<LlmRouteSource, string> = {
  stage: '阶段',
  role: '角色',
  selection: '全局',
  none: '未配置',
}

/** 面板里的中文短名；顺序与 PROMPT_IDS 一致（3 × 5 网格）。 */
const PROMPT_LABELS: Record<PromptId, string> = {
  'engine-skeleton': '核心法则',
  'gm-rules': '偏好文风',
  'scene-protocol': '场景协议',
  'truth-protocol': '真相蓝图',
  'truth-review': '蓝图审查',
  'truth-revise': '蓝图修正',
  'start-game-prompt': '原子开场',
  'action-protocol': '行动回合',
  'state-sync': '状态补全',
  'reasoning-prompt': '推理复盘',
  'verdict-judge-prompt': '终局裁决',
  'accusation-rebound-prompt': '回弹协议',
  'epilogue-prompt': '后日谈',
  'format-repair': '共享修复',
}

interface PackState {
  pack: SceneConstraintPack
  /** content/constraint-packs 的文件 id；本地回退时为空。 */
  id: string
  fromContent: boolean
}

interface PromptRow {
  id: PromptId
  label: string
  version: string
  custom: boolean
  hasContent: boolean
}

interface WarningRow {
  /** info = 只是说明（例如用内置默认），不算待办；amber = 建议处理；red = 阻塞开局。 */
  tone: 'info' | 'amber' | 'red'
  text: string
  action?: string
  tab?: ShellSettingsTab
}

function readRoutes(): LlmStageRoute[] {
  return STAGES.map((item) => describeLlmStageRoute(item.stage))
}

async function readActivePack(): Promise<PackState> {
  try {
    const files = await listContentFiles('constraint-packs')
    const wanted = loadActiveConstraintPackId()
    const preferred = files.find((file) => file.id === wanted)
      ?? files.find((file) => file.id === 'default')
      ?? files[0]
    if (preferred) {
      const raw = await readContentFile('constraint-packs', preferred.id)
      if (raw) {
        const pack = normalizeConstraintPack(JSON.parse(raw) as unknown)
        // 与 loadConstraintPackFromContent 保持一致：文件包一律按启用处理。
        return { pack: { ...pack, enabled: true }, id: preferred.id, fromContent: true }
      }
    }
  } catch {
    /* content 接口不可用：退回本地包 */
  }
  return { pack: loadConstraintPack(), id: '', fromContent: false }
}

function StatusPill({ tone, children }: { tone: 'green' | 'amber' | 'red' | 'slate'; children: ReactNode }) {
  const cls = tone === 'green'
    ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
    : tone === 'amber'
      ? 'border-amber-400/30 bg-amber-400/10 text-amber-200'
      : tone === 'red'
        ? 'border-red-400/30 bg-red-400/10 text-red-300'
        : 'border-slate-700 bg-slate-800/60 text-slate-400'
  return <span className={cx('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]', cls)}>{children}</span>
}

function SectionTitle({ index, title, hint, action, tab }: {
  index: string
  title: string
  hint?: string
  action?: string
  tab?: ShellSettingsTab
}) {
  const openSettings = useShellStore((s) => s.openSettings)
  return (
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="text-[11px] text-amber-300/70">{index}</span>
        <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
        {hint && <span className="hidden min-w-0 truncate text-[10px] text-slate-500 sm:inline">{hint}</span>}
      </div>
      {action && tab && (
        <button
          type="button"
          onClick={() => openSettings(tab)}
          className="shrink-0 text-[11px] text-violet-300/80 transition hover:text-amber-200"
        >
          {action} <Icon name="arrow-right" size={10} className="inline-block" />
        </button>
      )}
    </div>
  )
}

function StageLine({ def, route }: { def: StageDef; route: LlmStageRoute }) {
  const dot = route.source === 'none' ? 'bg-red-400' : route.source === 'stage' ? 'bg-emerald-400' : 'bg-amber-300'
  return (
    <div className="flex items-center gap-2 border-t border-slate-800/60 py-1 first:border-t-0 first:pt-0">
      <span className="w-[62px] shrink-0 text-[11px] text-slate-300">{def.label}</span>
      <span
        className={cx('min-w-0 flex-1 truncate text-[11px]', route.model ? 'text-slate-200' : 'text-red-300')}
        title={route.model ? (route.profileName ? route.profileName + ' · ' + route.model : route.model) : '这个阶段解析不到可用模型'}
      >
        {route.model ?? '无可用模型'}
      </span>
      {def.conditional && (
        <span className="shrink-0 rounded border border-amber-400/25 px-1 py-0.5 text-[9px] leading-none text-amber-300/80">按需</span>
      )}
      <span className={cx('w-8 shrink-0 text-right text-[9px]', route.source === 'none' ? 'text-slate-600' : 'text-slate-500')}>
        {SOURCE_LABEL[route.source]}
      </span>
      <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', dot)} />
    </div>
  )
}

function ModelColumns({ routes }: { routes: LlmStageRoute[] }) {
  const byStage = new Map(routes.map((route) => [route.stage, route]))
  const renderColumn = (group: 'prep' | 'play', title: string) => (
    <div>
      <div className="mb-1 text-[10px] tracking-[0.18em] text-slate-500">{title}</div>
      {STAGES.filter((item) => item.group === group).map((def) => {
        const route = byStage.get(def.stage)
        return route ? <StageLine key={def.stage} def={def} route={route} /> : null
      })}
    </div>
  )
  return (
    <div className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
      {renderColumn('prep', '筹备与开局（5）')}
      <div className="sm:border-l sm:border-slate-800/60 sm:pl-5">
        {renderColumn('play', '游玩与结算（6）')}
      </div>
    </div>
  )
}

function PromptGrid({ rows }: { rows: PromptRow[] }) {
  return (
    <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
      {rows.map((row) => (
        <div
          key={row.id}
          title={row.id + ' · ' + row.version + (row.hasContent ? '' : '（无 content 正文，使用内置默认）')}
          className={cx(
            'flex min-w-0 items-center justify-between gap-1.5 rounded-lg border px-2 py-0.5',
            row.custom ? 'border-amber-400/40 bg-amber-400/5' : 'border-slate-800 bg-slate-950/60',
          )}
        >
          <span className="shrink-0 text-[10px] text-slate-500">{row.label}</span>
          <span className={cx('min-w-0 truncate text-[11px] font-medium', row.custom ? 'text-amber-200' : 'text-slate-300')}>{row.version}</span>
        </div>
      ))}
    </div>
  )
}

export function StartBriefingModal({
  open,
  onClose,
  onConfirm,
  confirmLabel = '确认，抽取三份卷宗',
  note = '只读核验，不发请求；确认后开始抽取三份卷宗。',
}: {
  open: boolean
  onClose: () => void
  onConfirm: () => void
  /** 主按钮文案（自定义场景时改成「确认，用这段场景开庭」）。 */
  confirmLabel?: string
  /** 底部说明文案。 */
  note?: string
}) {
  const openSettings = useShellStore((s) => s.openSettings)
  const [routes, setRoutes] = useState<LlmStageRoute[]>(() => readRoutes())
  const [pack, setPack] = useState<PackState | null>(null)
  const [tick, setTick] = useState(0)

  const promptRows = useMemo<PromptRow[]>(() => {
    void tick
    return PROMPT_IDS.map((id) => {
      const meta = getPromptContentMeta(id)
      return {
        id,
        label: PROMPT_LABELS[id],
        version: meta ? meta.active : '内置默认',
        custom: !!meta && meta.active !== 'default',
        hasContent: !!getContentPromptDefault(id),
      }
    })
  }, [tick])

  // 只统计「玩到结局」的案件：未结束的局不参与历史避重，每个案件只算一条。
  const finishedCases = useMemo<CaseInstance[]>(() => {
    if (!open) return []
    try {
      const store = useGameStore.getState().session.store
      const all = store.listCases()
        .map((item) => store.getCase(item.caseInstanceId))
        .filter((item): item is CaseInstance => !!item)
      return listFinishedCases(all)
    } catch {
      return []
    }
  }, [open, tick])

  const historyLimit = useMemo(() => loadHistoryLimit(), [open])
  const recentHistory = historyLimit > 0 ? finishedCases.slice(0, historyLimit) : finishedCases
  const archived = finishedCases.length
  const historyText = archived === 0
    ? '还没有玩到结局的案件'
    : historyLimit > 0
      ? '最近 ' + Math.min(historyLimit, archived) + ' 案（已玩到结局 ' + archived + ' 案）'
      : '全部已玩到结局的案件（' + archived + ' 案）'

  const missingModels = routes.filter((route) => !route.model)
  const modelCount = new Set(routes.filter((route) => route.profileId).map((route) => route.profileId + '::' + route.model)).size
  const stageBoundCount = routes.filter((route) => route.source === 'stage').length
  const emptyKeyProfiles = [...new Map(
    routes
      .filter((route) => route.apiKeyMissing && route.profileId)
      .map((route) => [route.profileId as string, route.profileName || (route.profileId as string)]),
  ).values()]
  const customCount = promptRows.filter((row) => row.custom).length
  const missingContent = promptRows.filter((row) => !row.hasContent)
  // 没有 content 版本 ≠ 缺失：只要内置里有正文，运行时就用内置默认（这正是 default 的语义）。
  // 只有「content 没有 + 内置也没有」才是真缺。
  const missingBuiltin = missingContent.filter((row) => !(getPrompt(row.id)?.defaultText ?? '').trim())
  const packEmpty = !pack || pack.pack.buckets.every((bucket) => bucket.entries.length === 0)
  const ready = !!pack && missingModels.length === 0

  const warnings: WarningRow[] = []
  if (missingModels.length > 0) {
    warnings.push({
      tone: 'red',
      text: missingModels.length + ' 个阶段解析不到可用模型：' + missingModels.map((route) => STAGES.find((item) => item.stage === route.stage)?.label ?? route.stage).join('、') + '。',
      action: '去配模型路由',
      tab: 'routing',
    })
  }
  if (emptyKeyProfiles.length > 0) {
    warnings.push({
      tone: 'amber',
      text: '「' + emptyKeyProfiles.join('」「') + '」的 Key 为空；本地端点或环境变量回退时正常，否则会 401。',
      action: '去检查 Key',
      tab: 'providers',
    })
  }
  if (!isPromptContentAvailable()) {
    warnings.push({ tone: 'info', text: '没有读到 content/prompts：14 份提示词都用程序内置默认，不影响开局。' })
  } else if (missingBuiltin.length > 0) {
    warnings.push({
      tone: 'red',
      text: missingBuiltin.length + ' 份提示词既没有 content 版本也没有内置正文：' + missingBuiltin.map((row) => row.label).join('、') + '。',
      action: '去提示词',
      tab: 'prompts',
    })
  } else if (missingContent.length > 0) {
    warnings.push({
      tone: 'info',
      text: missingContent.length + ' 份提示词使用程序内置默认（content 里没有覆盖版本）。',
      action: '去提示词',
      tab: 'prompts',
    })
  }
  if (packEmpty) {
    warnings.push({ tone: 'amber', text: '约束包没有词条，本次抽取不会带场景约束。', action: '去编辑约束包', tab: 'constraints' })
  }
  const blockers = warnings.filter((warning) => warning.tone === 'red').length
  const notices = warnings.filter((warning) => warning.tone === 'amber').length
  const statusTone: 'green' | 'amber' | 'red' = missingModels.length > 0 || blockers > 0 ? 'red' : notices > 0 ? 'amber' : 'green'
  const statusText = missingModels.length > 0
    ? '缺 ' + missingModels.length + ' 项配置'
    : blockers > 0
      ? '有阻塞项'
      : notices > 0
        ? '有提醒'
        : '就绪'

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const applyPack = () => {
      void readActivePack()
        .then((next) => { if (!cancelled) setPack(next) })
        .catch(() => { if (!cancelled) setPack({ pack: loadConstraintPack(), id: '', fromContent: false }) })
    }
    setRoutes(readRoutes())
    setPack(null)
    applyPack()
    // 在设置里切包/保存包后，面板要立刻看到新包，而不是等下次打开。
    window.addEventListener('constraint-pack-changed', applyPack)
    return () => {
      cancelled = true
      window.removeEventListener('constraint-pack-changed', applyPack)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const refresh = () => {
      setRoutes(readRoutes())
      setTick((value) => value + 1)
    }
    window.addEventListener('llm-profiles-changed', refresh)
    window.addEventListener('llm-routing-changed', refresh)
    window.addEventListener('prompt-content-changed', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('llm-profiles-changed', refresh)
      window.removeEventListener('llm-routing-changed', refresh)
      window.removeEventListener('prompt-content-changed', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      // 只有核验面板自己在最上层时才响应：以前在它上面打开「完整设置」后点一下空白处再按 Enter，
      // 会直接开始抽卷宗；按 Esc 也会把底下的核验面板一起关掉。输入法组字时的 Enter 也不算。
      if (topModalLayerId() !== BRIEFING_LAYER) return
      if (isComposingKey(event)) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== 'Enter' || !ready) return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
      event.preventDefault()
      onConfirm()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, ready, onClose, onConfirm])

  const bucketSummary = pack
    ? pack.pack.buckets.map((bucket) => bucket.label + '(' + bucket.entries.length + ')').join(' · ')
    : ''
  const excludeCount = pack ? pack.pack.exclusions.length : 0

  const modelContent = (
    <>
      <ModelColumns routes={routes} />
      <p className="mt-1.5 text-[10px] text-slate-600">格式修复跟随「全局」选择；可在模型路由页单独指定。按需阶段不是每局都会跑。</p>
    </>
  )

  const promptContent = <PromptGrid rows={promptRows} />

  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      layerId={BRIEFING_LAYER}
      zClass="z-[52]"
      cardClass="flex max-h-[92vh] w-[min(900px,96vw)] flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900"
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-800 px-5 pb-3 pt-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[9px] uppercase tracking-[0.32em] text-amber-300/70">Pre-flight check</span>
            <StatusPill tone={statusTone}>● {statusText}</StatusPill>
          </div>
          <h2 className="mt-1 text-lg font-semibold text-slate-100">立案核验</h2>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">开局前核验本局的创作边界、各阶段模型与提示词版本。</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => openSettings('overview')}
            className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-400 transition hover:text-slate-200"
          >
            去完整设置
          </button>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-500 transition hover:text-slate-300" title="关闭">
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <section>
          <SectionTitle index="①" title="场景约束包" hint="决定这局的创作边界" action="去编辑约束包" tab="constraints" />
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
            {!pack ? (
              <div className="space-y-1.5">
                <div className="h-3 w-40 animate-pulse rounded bg-slate-800" />
                <div className="h-2.5 w-64 animate-pulse rounded bg-slate-800/70" />
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="text-sm font-medium text-slate-200"
                    title={pack.fromContent ? 'content/constraint-packs/' + pack.id + '.json' : '本地副本：content 里没有可用包'}
                  >
                    {pack.pack.name || '未命名约束包'}
                  </span>
                  <StatusPill tone={pack.pack.enabled ? 'green' : 'amber'}>{pack.pack.enabled ? '已启用' : '未启用'}</StatusPill>
                  {!pack.fromContent && <span className="text-[10px] text-slate-600">本地副本</span>}
                </div>
                <div className="mt-1 text-[11px] text-slate-400">{bucketSummary || '包内没有桶'}</div>
                {pack.pack.buckets.length > 0 ? (
                  <details className="mt-1">
                    <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      <span>排除项 {excludeCount} 项 · 历史避重：{historyText}</span>
                      <span className="text-violet-300/80">词条预览</span>
                    </summary>
                    <div className="mt-1.5 space-y-1">
                      {pack.pack.buckets.map((bucket) => (
                        <div key={bucket.id} className="text-[10px] leading-5 text-slate-400">
                          <span className="text-slate-500">{bucket.label}：</span>
                          {bucket.entries.length > 0 ? bucket.entries.slice(0, 6).join('、') + (bucket.entries.length > 6 ? ' 等 ' + bucket.entries.length + ' 项' : '') : '空桶（不参与采样）'}
                        </div>
                      ))}
                      {excludeCount > 0 && (
                        <div className="text-[10px] leading-5 text-slate-400">
                          <span className="text-slate-500">排除：</span>{pack.pack.exclusions.slice(0, 8).join('、')}{excludeCount > 8 ? ' 等 ' + excludeCount + ' 项' : ''}
                        </div>
                      )}
                    </div>
                  </details>
                ) : (
                  <div className="mt-1 text-[11px] text-slate-500">排除项 {excludeCount} 项 · 历史避重：{historyText}</div>
                )}
              </>
            )}
          </div>
        </section>

        <section className="mt-3">
          <SectionTitle index="②" title="模型路由" hint={modelCount + ' 个模型 · ' + stageBoundCount + ' 个阶段指定 · ' + (11 - missingModels.length) + '/11 就绪'} action="去配模型路由" tab="routing" />
          <div className="hidden rounded-xl border border-slate-800 bg-slate-950/60 p-3 md:block">{modelContent}</div>
          <details className="rounded-xl border border-slate-800 bg-slate-950/60 md:hidden">
            <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[11px] text-slate-300">
              <span>模型 {11 - missingModels.length}/11 就绪 · {stageBoundCount} 项阶段指定</span>
              <span className="text-slate-500">展开</span>
            </summary>
            <div className="border-t border-slate-800 p-3">{modelContent}</div>
          </details>
        </section>

        <section className="mt-3">
          <SectionTitle index="③" title="提示词版本" hint={'14 份 · ' + customCount + ' 份自定义 · 琥珀金 = 自定义'} action="管理提示词版本" tab="prompts" />
          <div className="hidden rounded-xl border border-slate-800 bg-slate-950/60 p-3 md:block">{promptContent}</div>
          <details className="rounded-xl border border-slate-800 bg-slate-950/60 md:hidden">
            <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[11px] text-slate-300">
              <span>提示词 14 份 · {customCount} 项自定义</span>
              <span className="text-slate-500">展开</span>
            </summary>
            <div className="border-t border-slate-800 p-3">{promptContent}</div>
          </details>
        </section>

        <section className="mt-3">
          <SectionTitle index="④" title="历史避重" hint={'已玩到结局 ' + archived + ' 案 · 每案一条'} />
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            {recentHistory.length === 0 ? (
              <p className="text-[11px] leading-5 text-slate-500">还没有玩到结局的案件。本局不会带历史避重；玩完一局后，这里会列出使用过的套路。</p>
            ) : (
              <>
                <div className="space-y-1.5">
                  {recentHistory.map((item) => (
                    <details key={item.caseInstanceId} className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2">
                      <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-slate-300">
                        <span className="font-medium text-slate-200">{item.caseName}</span>
                        <span className="text-slate-600">·</span>
                        <span className="text-slate-400">{endingTitleOfCase(item) || '已结束'}</span>
                        <span className="ml-auto text-[10px] text-slate-600">查看发给模型的原文</span>
                      </summary>
                      <div className="mt-2 space-y-3 border-t border-slate-800 pt-2 text-[10.5px] leading-5">
                        <div>
                          <div className="text-slate-600">场景阶段收到（scene_generate）</div>
                          <div className="mt-1 grid grid-cols-[44px_1fr] gap-x-3 gap-y-0.5">
                            <span className="text-slate-600">类型</span><span className="text-slate-300">{caseTypeLabel(item.caseType)}</span>
                            <span className="text-slate-600">设定</span><span className="text-slate-300">{item.blueprint.tropeFingerprint?.settingTag || '—'}</span>
                            <span className="text-slate-600">场景</span><span className="text-slate-300">{item.blueprint.premise?.sceneName || '—'}</span>
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-600">真相阶段收到（truth_generate）</div>
                          <div className="mt-1 grid grid-cols-[44px_1fr] gap-x-3 gap-y-0.5">
                            <span className="text-slate-600">类型</span><span className="text-slate-300">{item.caseType}</span>
                            <span className="text-slate-600">设定</span><span className="text-slate-300">{item.blueprint.tropeFingerprint?.settingTag || '—'}</span>
                            <span className="text-slate-600">机制</span><span className="text-slate-300">{item.blueprint.tropeFingerprint?.mechanismTag || '—'}</span>
                            <span className="text-slate-600">反转</span><span className="text-slate-300">{item.blueprint.tropeFingerprint?.twistTag || '—'}</span>
                            <span className="text-slate-600">手法</span><span className="text-slate-300">{item.blueprint.worldTruth?.coreMechanism || '—'}</span>
                          </div>
                        </div>
                        <details>
                          <summary className="cursor-pointer text-slate-600">原文（各一行，实际注入格式）</summary>
                          <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-slate-950/80 p-2 text-[10px] leading-4 text-slate-400">{historyLineFor(item, true)}</pre>
                          <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-slate-950/80 p-2 text-[10px] leading-4 text-slate-400">{historyLineFor(item, false, true)}</pre>
                        </details>
                      </div>
                    </details>
                  ))}
                </div>
                <p className="mt-2 text-[10px] leading-4 text-slate-600">展开可以看到这一局真正注入 prompt 的两行原文；未玩到结局的案件不计入。</p>
              </>
            )}
          </div>
        </section>
      </div>

      <div className="shrink-0 border-t border-slate-800 bg-slate-900/95 px-5 py-2.5">
        {warnings.length > 0 && (
          <ul className="mb-2.5 space-y-1">
            {warnings.map((warning) => (
              <li
                key={warning.text}
                className={cx(
                  'flex flex-wrap items-start gap-1.5 text-[11px] leading-5',
                  warning.tone === 'red' ? 'text-red-300' : warning.tone === 'amber' ? 'text-amber-200' : 'text-slate-500',
                )}
              >
                {warning.tone !== 'info' && <Icon name="alert" size={11} className="mt-1 shrink-0" />}
                <span className="min-w-0">{warning.text}</span>
                {warning.action && warning.tab && (
                  <button type="button" onClick={() => openSettings(warning.tab as ShellSettingsTab)} className="shrink-0 underline decoration-dotted hover:text-white">
                    {warning.action}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[10px] leading-4 text-slate-600">{note}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 transition hover:bg-slate-800 sm:flex-none"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!ready}
              onClick={onConfirm}
              className="flex-1 rounded-lg bg-gradient-to-r from-rose-300 to-pink-400 px-4 py-2 text-xs font-bold tracking-wide text-rose-950 transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </ModalFrame>
  )
}
