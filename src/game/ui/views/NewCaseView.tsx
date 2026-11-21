import { useMemo, useState } from 'react'
import { useGameStore } from '../../store'
import { useShellStore } from '../shell-store'
import { StartBriefingModal } from '../StartBriefingModal'
import { Icon, type IconName } from '../../../ui/Icon'
import { describeLlmStageRoute } from '../../../config'
import { PROMPT_IDS } from '../../prompts/ids'
import { loadActiveConstraintPackId } from '../../runtime/constraint-pack-settings'

/** 开局会调用模型的阶段（与核验面板一致）；只用来统计「有没有漏配模型」。 */
const STAGE_IDS = [
  'scene_generate', 'truth_generate', 'truth_review', 'truth_revise', 'opening',
  'turn', 'state_sync', 'reasoning', 'accuse', 'accusation_rebound', 'epilogue',
]

const STEPS: Array<{ icon: IconName; title: string; desc: string }> = [
  { icon: 'blueprint', title: '真相生成', desc: '模型提交完整蓝图（真相 / 人物 / 证据 / 判定）' },
  { icon: 'checklist', title: '独立审查', desc: '另一路按八条契约审一遍，零剧透、身份、可达性' },
  { icon: 'shield', title: '必要时修正', desc: '审查不过就带着意见重写，最多两次' },
  { icon: 'play', title: '写开场', desc: '蓝图锁定后生成第一幕，进入行动回合' },
]

/**
 * 新案件：两条路——随机抽三份卷宗 / 用自己写的一段场景开庭。
 * 自定义场景跳过 scene_generate，案件名、人物、手法由真相阶段设计（见设计稿 §7）。
 */
export function NewCaseView() {
  const requestScenes = useGameStore((s) => s.requestScenes)
  const startCustomCase = useGameStore((s) => s.startCustomCase)
  const busy = useGameStore((s) => s.busy)
  const setView = useShellStore((s) => s.setView)
  const [premise, setPremise] = useState('')
  const [briefingOpen, setBriefingOpen] = useState(false)
  const trimmed = premise.trim()
  const canCustom = trimmed.length >= 10 && !busy

  const checklist = useMemo(() => {
    let missingStages = 0
    try {
      for (const stage of STAGE_IDS) {
        if (describeLlmStageRoute(stage).source === 'none') missingStages += 1
      }
    } catch {
      missingStages = 0
    }
    return {
      packId: loadActiveConstraintPackId() || 'default',
      missingStages,
      stageCount: STAGE_IDS.length,
      promptCount: PROMPT_IDS.length,
    }
  }, [])

  return (
    <div className="mx-auto w-full max-w-[880px] px-2 py-8">
      <p className="text-[10px] tracking-[0.24em] text-[var(--text-3)]">新案件</p>
      <h1 className="mt-1 text-[24px] font-semibold leading-snug text-[var(--text)]">你想玩什么样的案子？</h1>
      <p className="mt-2 max-w-[64ch] text-[13px] leading-7 text-[var(--text-2)]">
        留空就让程序随机抽三份卷宗；写一段场景，就直接用这段开庭——跳过候选，案件名、人物、手法全部由真相阶段设计。
      </p>

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
        {/* 左：写场景 / 直接开庭 */}
        <section className="self-start rounded-2xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-hover)_55%,transparent)] p-4">
          <div className="flex items-center justify-between">
            <h2 className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text)]"><Icon name="pencil" size={13} className="text-[var(--text-3)]" />写一段场景（可留空）</h2>
            <span className="text-[10.5px] tabular-nums text-[var(--text-3)]">{trimmed.length} 字{trimmed.length > 0 && trimmed.length < 10 ? ' · 至少 10 字' : ''}</span>
          </div>
          <textarea
            value={premise}
            onChange={(event) => setPremise(event.target.value)}
            placeholder="例如：深秋夜里的老式机关档案室，铁皮文件柜一路排到墙尾，台灯只照亮桌角一小圈；有人说昨夜听见柜子自己滑开，也有人说只是楼下的暖气声。"
            className="mt-2.5 min-h-[128px] w-full resize-y rounded-lg border border-[var(--line-strong)] bg-[color-mix(in_srgb,var(--bg-hover)_70%,transparent)] px-3 py-2.5 text-[13px] leading-7 text-[var(--text)] outline-none placeholder:text-[var(--text-3)] focus:border-[var(--accent)]"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {['深秋的机关档案室', '跨省夜班房车', '老印刷铺的雨夜'].map((item) => (
              <button key={item} type="button" onClick={() => setPremise(item + '：')} className="rounded-full border border-[var(--line)] px-2.5 py-1 text-[11.5px] text-[var(--text-2)] transition hover:border-[var(--line-strong)] hover:text-[var(--text)]">
                {item}
              </button>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => { void requestScenes() }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
            >
              <Icon name="sparkles" size={14} />随机抽三份
            </button>
            <button
              type="button"
              disabled={!canCustom}
              onClick={() => startCustomCase(premise)}
              title={canCustom ? '用这段场景直接进入真相阶段' : '至少写 10 个字'}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--line-strong)] px-3.5 text-[12.5px] text-[var(--text-2)] transition hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Icon name="play" size={13} />用这段场景开庭
            </button>
            <button type="button" onClick={() => setView('lobby')} className="ml-auto text-[11.5px] text-[var(--text-3)] underline-offset-2 hover:text-[var(--text)] hover:underline">
              返回大厅
            </button>
          </div>
          <p className="mt-2.5 text-[11px] leading-5 text-[var(--text-3)]">
            自己写场景时跳过「生成场景候选」，直接进难度；玩家写的只当作场景，不当作真相。
          </p>
        </section>

        {/* 右：这一局会怎么跑 + 核验入口 */}
        <aside className="space-y-3">
          <section className="rounded-2xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-hover)_45%,transparent)] p-3.5">
            <h2 className="text-[11px] tracking-[0.08em] text-[var(--text-3)]">生成顺序</h2>
            <ol className="mt-2.5 space-y-2.5">
              {STEPS.map((step, index) => (
                <li key={step.title} className="flex gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--line-strong)] text-[9.5px] tabular-nums text-[var(--text-3)]">{index + 1}</span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text)]"><Icon name={step.icon} size={12} className="text-[var(--text-3)]" />{step.title}</span>
                    <span className="mt-0.5 block text-[10.5px] leading-4 text-[var(--text-3)]">{step.desc}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <section className="rounded-2xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-hover)_45%,transparent)] p-3.5">
            <h2 className="text-[11px] tracking-[0.08em] text-[var(--text-3)]">开局核验</h2>
            <dl className="mt-2 space-y-1.5 text-[11.5px]">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-[var(--text-3)]">约束包</dt>
                <dd className="min-w-0 truncate text-[var(--text-2)]">{checklist.packId === 'default' ? '默认场景约束包' : checklist.packId}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-[var(--text-3)]">模型路由</dt>
                <dd className={checklist.missingStages > 0 ? 'text-amber-200/80' : 'text-[var(--text-2)]'}>
                  {checklist.missingStages > 0 ? checklist.missingStages + ' / ' + checklist.stageCount + ' 个阶段未配置' : checklist.stageCount + ' 个阶段就绪'}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-[var(--text-3)]">提示词</dt>
                <dd className="text-[var(--text-2)]">{checklist.promptCount} 份</dd>
              </div>
            </dl>
            <button
              type="button"
              onClick={() => setBriefingOpen(true)}
              className="mt-2.5 inline-flex w-full items-center justify-center gap-1 rounded-md border border-[var(--line-strong)] py-1.5 text-[11px] text-[var(--text-2)] transition hover:text-[var(--text)]"
            >
              查看核验面板<Icon name="chevron" size={11} className="opacity-60" />
            </button>
          </section>
        </aside>
      </div>

      <StartBriefingModal
        open={briefingOpen}
        onClose={() => setBriefingOpen(false)}
        onConfirm={() => { setBriefingOpen(false); void requestScenes() }}
      />
    </div>
  )
}
