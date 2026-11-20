import { useState } from 'react'
import { useGameStore } from '../../store'
import { useShellStore } from '../shell-store'
import { StartBriefingModal } from '../StartBriefingModal'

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
  const canCustom = premise.trim().length >= 10 && !busy

  return (
    <div className="mx-auto w-full max-w-[700px] px-2 py-7">
      <p className="text-[10.5px] tracking-[0.2em] text-[var(--text-3)]">新案件</p>
      <h1 className="mt-2 text-[23px] font-semibold leading-snug text-[var(--text)]">你想玩什么样的案子？</h1>
      <p className="mt-2 text-[13px] leading-7 text-[var(--text-2)]">
        留空就让程序随机抽三份卷宗；写一段场景，就直接用这段开庭——跳过候选，案件名、人物、手法全部由真相阶段设计。
      </p>

      <textarea
        value={premise}
        onChange={(event) => setPremise(event.target.value)}
        placeholder="例如：深秋夜里的老式机关档案室，铁皮文件柜一路排到墙尾，台灯只照亮桌角一小圈；有人说昨夜听见柜子自己滑开，也有人说只是楼下的暖气声。"
        className="mt-5 min-h-[104px] w-full resize-y rounded-lg border border-[var(--line-strong)] bg-[color-mix(in_srgb,var(--bg-hover)_70%,transparent)] px-3 py-2.5 text-[13px] leading-7 text-[var(--text)] outline-none placeholder:text-[var(--text-3)] focus:border-[var(--accent)]"
      />
      <div className="mt-2 flex flex-wrap gap-1.5">
        {['深秋的机关档案室', '跨省夜班房车', '老印刷铺的雨夜'].map((item) => (
          <button key={item} type="button" onClick={() => setPremise(item + '：')} className="rounded-full border border-[var(--line)] px-2.5 py-1 text-[11.5px] text-[var(--text-2)] transition hover:border-[var(--line-strong)] hover:text-[var(--text)]">
            {item}
          </button>
        ))}
      </div>

      <h2 className="mt-7 text-[10.5px] tracking-[0.1em] text-[var(--text-3)]">开局核验</h2>
      <div className="mt-1 border-t border-[var(--line)]">
        <button type="button" onClick={() => setBriefingOpen(true)} className="flex w-full items-center gap-2 border-b border-[var(--line)] py-2.5 text-left text-[12px] text-[var(--text-2)] transition hover:text-[var(--text)]">
          <span className="w-[84px] text-[var(--text-3)]">核验面板</span>
          <span className="flex-1">约束包 / 模型路由 / 提示词版本</span>
          <span className="text-[11px] text-[var(--accent)]">查看 →</span>
        </button>
        <div className="flex items-center gap-2 border-b border-[var(--line)] py-2.5 text-[12px] text-[var(--text-2)]">
          <span className="w-[84px] text-[var(--text-3)]">生成顺序</span>
          <span className="flex-1">真相生成 → 独立审查 → 必要时修正 → 写开场</span>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => { void requestScenes() }}
          className="h-8 rounded-md bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-white transition disabled:opacity-50"
        >
          随机抽三份
        </button>
        <button
          type="button"
          disabled={!canCustom}
          onClick={() => startCustomCase(premise)}
          className="h-8 rounded-md border border-[var(--line-strong)] px-4 text-[12.5px] text-[var(--text-2)] transition hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          用这段场景开庭
        </button>
        <button type="button" onClick={() => setView('lobby')} className="text-[11.5px] text-[var(--text-3)] underline-offset-2 hover:text-[var(--text)] hover:underline">
          返回大厅
        </button>
      </div>
      <p className="mt-3 text-[11px] leading-5 text-[var(--text-3)]">
        自己写场景时跳过「生成场景候选」，直接进难度；玩家写的只当作场景，不当作真相。
      </p>

      <StartBriefingModal
        open={briefingOpen}
        onClose={() => setBriefingOpen(false)}
        onConfirm={() => { setBriefingOpen(false); void requestScenes() }}
      />
    </div>
  )
}
