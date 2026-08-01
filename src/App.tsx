/**
 * 推理游戏引擎 —— 最小可玩闭环(任务 #4)
 * 完整的链路:选场景 → 选难度 → 调查回合 → 思维殿堂 → 指认 → 结局
 * 界面为极简版,任务 #5 会重做视觉。
 */

import { useEffect, useRef, useState } from 'react'
import { useGameStore, selectState } from './store'
import { renderAiText } from './ui/renderText'
import type { Difficulty } from './engine/types'
import { CLUE_ICONS } from './engine/types'

export default function App() {
  const state = useGameStore(selectState)
  const { busy, error, init } = useGameStore()
  const inited = useRef(false)

  // 启动即请求场景选项(StrictMode 双调用保护)
  useEffect(() => {
    if (inited.current) return
    inited.current = true
    void init()
  }, [init])

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-3xl p-6">
        <header className="mb-6 flex items-center justify-between">
          <h1 className="text-xl font-bold tracking-widest">🔍 推理游戏引擎</h1>
          {busy && <span className="animate-pulse text-sm text-slate-400">AI 思考中...</span>}
        </header>

        {error && (
          <div className="mb-4 rounded border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">
            ⚠️ {error}
            <button onClick={useGameStore.getState().clearError} className="ml-2 underline">
              关闭
            </button>
          </div>
        )}

        {state.phase === 'scene-select' && <SceneSelect />}
        {state.phase === 'difficulty-select' && <DifficultySelect />}
        {state.phase === 'playing' && <MainPlay />}
        {state.phase === 'ended' && <Ending />}
      </div>
    </div>
  )
}

/** 场景选择 */
function SceneSelect() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const chooseScene = useGameStore((s) => s.chooseScene)
  return (
    <div className="space-y-4">
      {state.lastText && <div className="rounded-lg bg-slate-900 p-4">{renderAiText(state.lastText)}</div>}
      <h2 className="text-lg font-semibold">选择你的第一个案子</h2>
      <div className="grid gap-3">
        {state.sceneOptions.map((s) => (
          <button
            key={s.index}
            disabled={busy}
            onClick={() => void chooseScene(s.index)}
            className="rounded-lg border border-slate-700 bg-slate-900 p-4 text-left transition hover:border-violet-500 disabled:opacity-50"
          >
            <div className="mb-1 text-sm text-violet-400">
              {s.category} · 场景 {s.index}
            </div>
            <div className="font-semibold">{s.name}</div>
            <div className="mt-1 text-sm text-slate-400">{s.desc}</div>
          </button>
        ))}
      </div>
    </div>
  )
}

/** 难度选择 */
function DifficultySelect() {
  const { busy, chooseDifficulty } = useGameStore()
  const options: Array<{ d: Difficulty; desc: string; color: string }> = [
    { d: '简单', desc: '线索明显,逻辑链短,NPC 合作,提示主动', color: 'border-green-500/50 hover:border-green-400' },
    { d: '标准', desc: '线索需探寻联系,NPC 有所保留,提示偶尔', color: 'border-yellow-500/50 hover:border-yellow-400' },
    { d: '困难', desc: '线索隐蔽,包含误导,NPC 警惕,极少提示', color: 'border-red-500/50 hover:border-red-400' },
  ]
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">选择难度</h2>
      <div className="grid gap-3">
        {options.map((o) => (
          <button
            key={o.d}
            disabled={busy}
            onClick={() => void chooseDifficulty(o.d)}
            className={`rounded-lg border bg-slate-900 p-4 text-left transition disabled:opacity-50 ${o.color}`}
          >
            <div className="font-semibold">{o.d}</div>
            <div className="mt-1 text-sm text-slate-400">{o.desc}</div>
          </button>
        ))}
      </div>
    </div>
  )
}

/** 游戏主界面 */
function MainPlay() {
  const state = useGameStore(selectState)
  const act = useGameStore((s) => s.act)
  const [freeInput, setFreeInput] = useState('')
  const [palaceOpen, setPalaceOpen] = useState(false)

  // AP=0 时硬规则强制指控 → 自动打开思维殿堂
  const showPalace = palaceOpen || state.mindPalace.open

  return (
    <div className="space-y-4">
      {/* 顶部信息 */}
      <div className="flex items-center justify-between text-sm text-slate-400">
        <span>
          📍 {state.sceneName} <span className="mx-2">|</span> ⚙️ {state.difficulty}
          <span className="mx-2">|</span> 回合 {state.turnCount}
        </span>
        <div className="flex gap-4">
          <span className={state.ap <= 1 ? 'text-red-400' : ''}>⏳ AP {state.ap}/{state.maxAp}</span>
          <span className={state.negativeImpacts > 0 ? 'text-red-400' : ''}>
            ⚠️ 负面影响 {state.negativeImpacts}/{state.maxNegativeImpacts}
          </span>
        </div>
      </div>

      {/* 描述区 */}
      <div className="rounded-lg border border-slate-800 bg-slate-900 p-5">
        {state.lastAction && <div className="mb-3 text-sm text-slate-500">✓ 您选择了:{state.lastAction}</div>}
        {renderAiText(state.lastText)}
        {state.lastReward && <div className="mt-3 text-amber-400">{state.lastReward}</div>}
        {state.lastWarning && <div className="mt-2 text-red-400">{state.lastWarning}</div>}
      </div>

      {/* 状态栏:线索与疑点 */}
      <CluePanel />

      {/* 选项 */}
      <div className="space-y-2">
        {state.options.map((o) => (
          <button
            key={o.id}
            disabled={o.cost > state.ap}
            onClick={() => {
              if (o.kind === 'mind-palace') {
                setPalaceOpen(true)
                void useGameStore.getState().openMindPalace()
              } else if (o.kind === 'switch-scene') {
                void useGameStore.getState().doSwitchScene()
              } else if (o.kind === 'free') {
                const text = freeInput.trim()
                if (text) {
                  setFreeInput('')
                  void act(`自由行动:${text}`)
                }
              } else {
                void act(o.text)
              }
            }}
            className={`w-full rounded border p-3 text-left text-sm transition ${
              o.cost > state.ap
                ? 'border-slate-800 text-slate-600'
                : 'border-slate-700 bg-slate-900 hover:border-violet-500'
            }`}
          >
            <span className="mr-2 font-bold text-violet-400">{o.id}</span>
            {o.text}
            {o.cost > 0 && <span className="ml-2 text-xs text-slate-500">⏱️ {o.cost}点</span>}
          </button>
        ))}
      </div>

      {/* 自由行动输入 */}
      <div className="flex gap-2">
        <input
          value={freeInput}
          onChange={(e) => setFreeInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && freeInput.trim()) {
              setFreeInput('')
              void act(`自由行动:${freeInput.trim()}`)
            }
          }}
          placeholder="✍️ 自由行动:描述你想做的事(如:仔细检查柜台下的污渍)"
          className="flex-1 rounded border border-slate-700 bg-slate-900 p-3 text-sm outline-none focus:border-violet-500"
        />
      </div>

      {/* 思维殿堂弹窗 */}
      {showPalace && <MindPalace onClose={() => setPalaceOpen(false)} />}
    </div>
  )
}

/** 线索/疑点面板(精简) */
function CluePanel() {
  const state = useGameStore(selectState)
  return (
    <div className="grid gap-4 rounded-lg border border-slate-800 bg-slate-900 p-4 text-sm sm:grid-cols-2">
      <div>
        <div className="mb-2 font-semibold text-slate-300">🔑 线索 {state.clues.length}</div>
        <ul className="space-y-1">
          {state.clues.map((c) => (
            <li key={c.id} className="text-slate-400">
              {CLUE_ICONS[c.category]} {c.text}
              {c.isNew && <span className="ml-1 text-amber-400">🔔</span>}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <div className="mb-2 font-semibold text-slate-300">❓ 疑点</div>
        <ul className="space-y-1">
          {state.suspicions.map((s) => (
            <li key={s.id} className={s.resolved ? 'text-slate-600 line-through' : 'text-slate-400'}>
              {s.text}
              {s.resolved && <span className="ml-1 text-green-400">✔️</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** 思维殿堂 */
function MindPalace({ onClose }: { onClose: () => void }) {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const submitHypothesis = useGameStore((s) => s.submitHypothesis)
  const doAccuse = useGameStore((s) => s.doAccuse)
  const [hypothesis, setHypothesis] = useState('')
  const [accuseText, setAccuseText] = useState('')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-xl rounded-xl border border-violet-500/40 bg-slate-900 p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold">🌌 思维殿堂</h3>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-300">
            ✕ 关闭
          </button>
        </div>

        <div className="mb-4 max-h-48 space-y-2 overflow-y-auto text-sm">
          {renderAiText(state.lastText)}
          {state.mindPalace.feedback && (
            <div className="rounded border border-violet-500/30 bg-violet-500/10 p-3">
              {state.mindPalace.feedback}
            </div>
          )}
        </div>

        {state.mindPalace.accuseAvailable ? (
          <div className="space-y-2">
            <p className="text-sm text-amber-300">⚖️ 真相已在掌握,可以指认凶手了(消耗 1 AP):</p>
            <input
              value={accuseText}
              onChange={(e) => setAccuseText(e.target.value)}
              placeholder="指认凶手 + 手法 + 决定性证据..."
              className="w-full rounded border border-amber-500/40 bg-slate-950 p-3 text-sm outline-none focus:border-amber-400"
            />
            <button
              disabled={busy || !accuseText.trim()}
              onClick={() => void doAccuse(accuseText.trim())}
              className="w-full rounded bg-amber-600 p-3 font-semibold text-slate-950 transition hover:bg-amber-500 disabled:opacity-50"
            >
              指认凶手
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <textarea
              value={hypothesis}
              onChange={(e) => setHypothesis(e.target.value)}
              placeholder="你的核心假说是?(凶手 / 手法 / 动机)"
              rows={3}
              className="w-full rounded border border-slate-700 bg-slate-950 p-3 text-sm outline-none focus:border-violet-500"
            />
            <button
              disabled={busy || !hypothesis.trim()}
              onClick={() => void submitHypothesis(hypothesis.trim())}
              className="w-full rounded bg-violet-600 p-3 font-semibold transition hover:bg-violet-500 disabled:opacity-50"
            >
              {busy ? '评估中...' : '提交推理'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** 结局 */
function Ending() {
  const state = useGameStore(selectState)
  const init = useGameStore((s) => s.init)
  const e = state.ending
  if (!e) return null
  return (
    <div className="rounded-xl border border-slate-700 bg-slate-900 p-6 text-center">
      <div className="mb-2 text-4xl">{e.result === 'win' ? '🏆' : '💀'}</div>
      <h2 className="mb-2 text-xl font-bold">{e.title}</h2>
      <p className="mb-4 text-slate-400">{e.summary}</p>
      <div className="mb-6 flex justify-center gap-6 text-sm text-slate-500">
        <span>回合数 {e.stats.turnCount}</span>
        <span>线索 {e.stats.cluesFound}</span>
        <span>关键线索 {e.stats.keyCluesFound}</span>
      </div>
      <button
        onClick={() => void init()}
        className="rounded bg-violet-600 px-6 py-2 font-semibold transition hover:bg-violet-500"
      >
        再来一局
      </button>
    </div>
  )
}
