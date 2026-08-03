/**
 * 场景选择界面
 * 展示 AI 生成的三个场景卡片,玩家选一进入难度选择。
 */

import { useGameStore, selectState } from '../store'
import { Icon } from './Icon'
import { renderAiText } from './renderText'

/** 类别 → 边框/文字配色 */
const CATEGORY_STYLE: Record<string, string> = {
  日常: 'text-green-300 border-green-500/40 hover:border-green-400',
  悬疑: 'text-violet-300 border-violet-500/40 hover:border-violet-400',
  犯罪: 'text-red-300 border-red-500/40 hover:border-red-400',
}
/** 类别 → 顶部色条 */
const CATEGORY_BAR: Record<string, string> = {
  日常: 'from-green-500',
  悬疑: 'from-violet-500',
  犯罪: 'from-red-500',
}
/** 类别 → 中文数字印章样式(卷宗档案风) */
const SEAL_STYLE: Record<string, string> = {
  日常: 'border-green-500/50 bg-green-500/10 text-green-300',
  悬疑: 'border-violet-500/50 bg-violet-500/10 text-violet-300',
  犯罪: 'border-red-500/50 bg-red-500/10 text-red-300',
}
/** 中文数字编号(卷宗编号) */
const CN_NUM = ['壹', '贰', '叁']

export function SceneSelect() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const chooseScene = useGameStore((s) => s.chooseScene)
  const doSwitchScene = useGameStore((s) => s.doSwitchScene)

  return (
    <div className="space-y-6">
      {state.lastText && (
        <div className="paper-frame paper-texture rounded-xl border border-slate-800 bg-slate-900/60 p-5 backdrop-blur">
          {renderAiText(state.lastText)}
        </div>
      )}

      <div>
        {/* 标题:左右金线装饰 */}
        <div className="mb-4 flex items-center justify-center gap-3">
          <span className="h-px w-10 bg-gradient-to-r from-transparent to-slate-600" />
          <h2 className="text-center text-xl font-semibold tracking-wide text-slate-200">
            三个世界,等你踏入
          </h2>
          <span className="h-px w-10 bg-gradient-to-l from-transparent to-slate-600" />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {state.sceneOptions.map((s) => (
            <button
              key={s.index}
              disabled={busy}
              onClick={() => void chooseScene(s.index)}
              className={`group paper-frame paper-texture relative overflow-hidden rounded-xl border bg-slate-900/70 p-5 text-left transition-all duration-200 hover:-translate-y-1.5 hover:bg-slate-900 disabled:opacity-50 ${CATEGORY_STYLE[s.category] ?? 'border-slate-600'}`}
            >
              {/* 顶部类别色条 */}
              <div
                className={`absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r ${CATEGORY_BAR[s.category] ?? 'from-slate-500'} to-transparent opacity-70 transition-opacity group-hover:opacity-100`}
              />
              {/* 中文数字印章(右上角) */}
              <span
                className={`absolute right-3 top-3 rounded border px-1.5 py-0.5 font-bold tracking-widest ${SEAL_STYLE[s.category] ?? 'border-slate-600 text-slate-500'}`}
              >
                {CN_NUM[s.index - 1] ?? s.index}
              </span>
              <div className="mb-2 text-xs font-medium tracking-widest opacity-80">
                {s.category} · 场景 {s.index}
              </div>
              <div className="mb-2 text-lg font-bold text-slate-100">{s.name}</div>
              <div className="text-sm leading-relaxed text-slate-400">{s.desc}</div>
              <div className="mt-4 flex items-center gap-1 text-xs opacity-0 transition-opacity group-hover:opacity-100">
                进入此世界
                <Icon name="arrow-right" size={12} />
              </div>
            </button>
          ))}
        </div>

        {/* 换一批场景:三个都不满意时重新生成 */}
        <div className="mt-4 text-center">
          <button
            disabled={busy}
            onClick={() => void doSwitchScene()}
            className="rounded-lg border border-slate-700 bg-slate-900/60 px-6 py-2.5 text-sm text-slate-400 transition hover:border-violet-500 hover:text-slate-200 disabled:opacity-50"
          >
            {busy ? (
              '正在生成新场景...'
            ) : (
              <>
                <Icon name="refresh" size={13} className="mr-1.5 inline-block" />
                三个都不喜欢?换一批场景
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
