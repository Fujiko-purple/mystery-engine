/**
 * 游戏主战场——三栏布局(对话式)
 * 左栏:档案侧栏(线索/疑点,滚动收纳)
 * 中栏:正文流(工具行 → 描述区 → 推理复盘 → 选项,正文衔接选项)
 * 右栏:线索关系图(展开时显示,收起时正文占满)
 * 底部:Minecraft 式状态条(AP/负面,贴近操作区)+ 自由行动输入框
 */

import { useEffect, useRef, useState } from 'react'
import { useSmoothScroll } from './useSmoothScroll'
import { useGameStore, selectState } from '../store'
import { Icon } from './Icon'
import { renderAiText } from './renderText'
import { StatusPanel } from './StatusPanel'
import { ClueGraphPanel } from './ClueGraphPanel'
import { ReasoningPanel } from './ReasoningPanel'
import { HistoryModal } from './HistoryModal'
import { SceneImage } from './SceneImage'

export function MainPlay() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const streamText = useGameStore((s) => s.streamText)
  const act = useGameStore((s) => s.act)
  const doSwitchScene = useGameStore((s) => s.doSwitchScene)
  const endingOpen = useGameStore((s) => s.endingOpen)
  const setEndingOpen = useGameStore((s) => s.setEndingOpen)
  const sceneImage = useGameStore((s) => s.sceneImage)
  const requestSceneImage = useGameStore((s) => s.requestSceneImage)
  const [freeInput, setFreeInput] = useState('')
  const [graphOpen, setGraphOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  /** 当前选中的行动(点选高亮,点发送才提交,防连点) */
  const [selected, setSelected] = useState<string | null>(null)
  /** 关系图抽屉滚动容器:新关系出现时自动滚到底部 */
  const graphScrollRef = useRef<HTMLDivElement>(null)
  const linkCount = state.clueLinks.length

  useEffect(() => {
    const lenis = graphLenis.current
    if (linkCount > 0) {
      if (lenis) lenis.scrollTo(graphScrollRef.current?.scrollHeight ?? 0)
      else graphScrollRef.current?.scrollTo({ top: graphScrollRef.current.scrollHeight })
    }
  }, [linkCount])

  /** 主内容区滚动容器(三栏整体,视口内滚动) */
  const scrollRef = useRef<HTMLDivElement>(null)
  /** 惯性滚动:正文区 + 关系图抽屉(滚轮带物理滑行)。
   *  正文 allowNestedScroll:滚轮在侧栏列表等嵌套可滚容器上时不抢滚动,让子容器自己的 lenis 处理 */
  const scrollLenis = useSmoothScroll(scrollRef, { allowNestedScroll: true })
  // 内容变化(新正文/推理反馈)后更新 lenis 滚动范围——否则 lenis 缓存旧上限,
  // 内容增高后滚轮停在旧位置,推理复盘区(中栏底部)滚不到,只能拖动滚动条
  useEffect(() => {
    scrollLenis.current?.resize()
  }, [state.lastText, state.lastReasoning])
  // 关系图抽屉是条件渲染:active 跟随 graphOpen,关闭销毁、重开重新初始化(否则 lenis 绑旧元素空转)
  const graphLenis = useSmoothScroll(graphScrollRef, { active: graphOpen })

  /** 游戏已结束:仅「切换场景」可用,其余行动/推理/自由输入全部禁用 */
  const ended = state.phase === 'ended'
  const apExhausted = state.ap <= 0

  /** 选项点击:行动选项先选中高亮;功能选项直接执行 */
  function handleOption(o: (typeof state.options)[number]) {
    if (busy) return
    if (o.kind === 'mind-palace') {
      // 聚焦推理复盘区(常驻在主界面,无需弹窗)
      setSelected(null)
      document.getElementById('reasoning-input')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      document.getElementById('reasoning-input')?.focus()
    } else if (o.kind === 'switch-scene') {
      // 防误触:切换场景会重置当前游戏(丢弃进度),需确认
      if (!window.confirm('确定切换场景吗?当前案件进度将被重置,无法恢复。')) return
      setSelected(null)
      void doSwitchScene()
    } else if (o.kind === 'free') {
      setSelected(null)
      // 自由行动:聚焦输入框,输入后点发送
      const input = document.getElementById('free-input') as HTMLInputElement | null
      input?.focus()
    } else {
      setSelected((cur) => (cur === o.text ? null : o.text)) // 再次点击取消选择
    }
  }

  /** 发送选中的行动 */
  function sendSelected() {
    if (busy || !selected) return
    const text = selected
    setSelected(null)
    void act(text)
  }

  /** 发送自由行动 */
  function sendFree() {
    if (busy) return
    const text = freeInput.trim()
    if (!text) return
    setFreeInput('')
    void act(`自由行动:${text}`)
  }

  return (
    /* 视口内自适应:整页固定高度,三栏内部滚动,底部输入区贴底——页面永不滚动
       (高度用内联 style,calc 带空格保证合法) */
    <div className="flex flex-col" style={{ height: 'calc(100vh - 8.5rem)' }}>
      {/* 三栏内容区(内部滚动);overflow-x-hidden 去掉左右滑动滑块;scrollBehavior:auto 防与 lenis 二次平滑冲突 */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={{ scrollBehavior: 'auto' }}>
        {/* 结局已结算且卡片已关闭:提供重新打开入口 */}
        {ended && !endingOpen && (
          <button
            onClick={() => setEndingOpen(true)}
            className="mb-4 w-full rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-300 transition hover:bg-amber-500/20"
          >
            <Icon name="scroll" size={18} className="mr-2 inline-block" />
            查看结局(本局已完结,仅可重开新局)
          </button>
        )}

      {/* 三栏布局:左档案 | 中正文流 | 右关系图(展开时) */}
      <div className="flex items-start gap-4">
        {/* 左栏:档案侧栏(线索/疑点,滚动收纳;sticky 固定在内容区左侧) */}
        <aside className="sticky top-4 hidden w-60 shrink-0 md:block">
          <div className="paper-frame rounded-xl border border-slate-800 surface p-3 backdrop-blur">
            <StatusPanel
              actions={
                <div className="flex items-center gap-1">
                  {/* 剧情回放:左抽屉,与档案框一体(再点一次关闭) */}
                  <button
                    onClick={() => setHistoryOpen((v) => !v)}
                    title="剧情回放"
                    className={`flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] transition ${
                      historyOpen
                        ? 'border-violet-500/60 bg-violet-500/15 text-violet-300'
                        : 'border-slate-700 bg-slate-900/70 text-slate-400 hover:border-violet-500/50 hover:text-slate-200'
                    }`}
                  >
                    <Icon name="scroll" size={11} />
                    回放
                  </button>
                  {/* 线索关系图:右抽屉(再点一次关闭) */}
                  <button
                    onClick={() => setGraphOpen((v) => !v)}
                    title="线索关系图"
                    className={`flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] transition ${
                      graphOpen
                        ? 'border-violet-500/60 bg-violet-500/15 text-violet-300'
                        : 'border-slate-700 bg-slate-900/70 text-slate-400 hover:border-violet-500/50 hover:text-slate-200'
                    }`}
                  >
                    <Icon name="network" size={11} />
                    关系图
                  </button>
                </div>
              }
            />
          </div>
        </aside>

        {/* 中栏:正文流(工具行 → 描述区 → 推理复盘 → 选项) */}
        <div className="min-w-0 flex-1 space-y-4">
          {/* 描述区:档案纸质感(纸纹+双线框+顶部金线+叙事首行缩进) */}
          <div className="paper-frame paper-texture relative overflow-hidden rounded-xl border border-slate-700/60 surface p-6 backdrop-blur">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/60 to-transparent" />
            {/* 剧情彩蛋:本轮有旧案人物客串时显示 🍀(纯图标,无文字说明避免出戏) */}
            {state.easterEggs.length > 0 && (
              <span className="absolute right-3 top-2 text-sm" aria-label="剧情彩蛋">
                🍀
              </span>
            )}
            {/* 场景配图:切换场景时生成的插图(开关默认关;loading/error 态不挡正文) */}
            <SceneImage img={sceneImage} onRetry={() => void requestSceneImage(sceneImage.scene, sceneImage.prompt, true)} />
            {/* 开局引言条:仅第 0 回合显示场景描述(氛围引子,琥珀色标注) */}
            {state.turnCount === 0 && state.sceneDesc && (
              <div className="mb-3 border-b border-amber-500/20 pb-3 text-xs italic leading-relaxed text-amber-200/90">
                <span className="mr-1.5 text-amber-400/70">◆</span>
                {state.sceneDesc}
              </div>
            )}
            {state.lastAction && (
              <div className="mb-3 border-l-2 border-slate-500 pl-3 text-xs text-slate-300">
                <span className="font-semibold text-amber-400">行动:</span> {state.lastAction}
              </div>
            )}
            {/* 生成期间显示流式正文(streamText),完成后切换为引擎处理后的最终正文 */}
            <div className="prose-indent min-h-24">{renderAiText(streamText || state.lastText)}</div>
            {/* 关键发现不再显示在正文区:内容已自动登记进状态栏线索(🔑 关键发现) */}
            {state.lastWarning && (
              <div className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
                {state.lastWarning}
              </div>
            )}
          </div>

          {/* 选项:正文衔接,点选高亮 → 点发送提交(结束后除切换场景外全部禁用) */}
          <div className="space-y-2">
            {state.options.map((o, i) => {
              const disabled = busy || o.cost > state.ap || (apExhausted && (o.kind === 'action' || o.kind === 'free')) || (ended && o.kind !== 'switch-scene')
              const isSelected = selected === o.text
              return (
                <button
                  key={o.id}
                  disabled={disabled}
                  onClick={() => handleOption(o)}
                  style={{ animationDelay: `${i * 70}ms` }}
                  className={`rise-in flex w-full items-center gap-3 rounded-lg border p-3.5 text-left text-sm transition-all duration-150 ${
                    disabled
                      ? 'cursor-not-allowed border-slate-800 text-slate-600'
                      : isSelected
                        ? 'translate-x-0.5 border-violet-400 bg-violet-500/15 shadow-[0_0_16px_rgba(139,92,246,0.25)]'
                        : o.kind === 'action'
                          ? 'border-slate-700 surface hover:translate-x-0.5 hover:border-violet-500 hover:bg-slate-900'
                          : o.kind === 'mind-palace'
                            ? 'border-violet-500/40 surface hover:translate-x-0.5 hover:bg-violet-500/10'
                            : 'border-slate-800 surface text-slate-400 hover:translate-x-0.5 hover:text-slate-200'
                  }`}
                >
                  {/* 圆形徽标:图标/编号(选中变实心) */}
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
                      disabled
                        ? 'border-slate-800 text-slate-700'
                        : isSelected
                          ? 'border-violet-400 bg-violet-500/25 text-violet-100'
                          : 'border-slate-700 text-violet-400'
                    }`}
                  >
                    {o.id === 'free' ? (
                      <Icon name="pencil" size={13} />
                    ) : o.id === 'mind-palace' ? (
                      <Icon name="brain" size={13} />
                    ) : o.id === 'switch-scene' ? (
                      <Icon name="refresh" size={13} />
                    ) : (
                      <span className="text-xs font-bold tabular-nums">{o.id}</span>
                    )}
                  </span>
                  <span className="flex-1">{o.text}</span>
                  {o.cost > 0 && (
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] ${
                        disabled ? 'bg-slate-800/60 text-slate-700' : 'bg-slate-800 text-slate-500'
                      }`}
                    >
                      <Icon name="clock" size={10} className="mr-0.5 inline-block" />
                      {o.cost} AP
                    </span>
                  )}
                  {isSelected && (
                    <span className="shrink-0 text-violet-300">
                      <Icon name="check" size={14} />
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {/* 推理复盘区(内嵌,替代原弹窗) */}
          <ReasoningPanel />
        </div>

      </div>
      </div>

      {/* 线索关系图抽屉:fixed 浮层覆盖页面右侧,不参与布局流(正文宽度不变) */}
      {graphOpen && (
        <div className="fixed bottom-24 right-4 top-20 z-30 w-80 max-w-[calc(100vw-2rem)]">
          <div className="paper-frame flex h-full flex-col rounded-xl border border-slate-700 surface-strong p-3 shadow-2xl backdrop-blur">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                <Icon name="network" size={13} />
                线索关系图
              </span>
              <button
                onClick={() => setGraphOpen(false)}
                className="rounded px-1.5 py-0.5 text-xs text-slate-500 transition hover:text-slate-300"
                title="收起"
              >
                收起 ✕
              </button>
            </div>
            <div ref={graphScrollRef} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pr-1">
              <ClueGraphPanel />
            </div>
          </div>
        </div>
      )}

      {/* 底部固定区:flex 底部贴底 + sticky bottom-0 双保险(高度计算偏差时仍贴视口),
          圆角浮动条与 HUD 风格统一 */}
      <div className="sticky bottom-0 mt-4 space-y-2 rounded-xl border border-slate-700/60 surface-strong px-4 py-2.5 shadow-lg backdrop-blur">
        {/* 状态条(Minecraft 式):无卡片包裹,直接悬浮 */}
        <div className="flex items-center justify-center gap-10">
          <div className="flex items-center gap-1.5" title="行动点">
            <Icon name="clock" size={13} className="mr-1 text-slate-500" />
            {Array.from({ length: state.maxAp }, (_, i) => (
              <div
                key={i}
                className={`h-3 w-5 rounded-sm ${
                  i < state.ap
                    ? state.ap <= 1
                      ? 'bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.6)]'
                      : 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.4)]'
                    : 'bg-slate-800'
                }`}
              />
            ))}
            <span className={`ml-1 text-xs tabular-nums ${state.ap <= 1 ? 'font-bold text-red-400' : 'text-slate-400'}`}>
              {state.ap}/{state.maxAp}
            </span>
          </div>
          <div className="flex items-center gap-1.5" title="负面影响">
            <Icon name="alert" size={13} className="mr-1 text-slate-500" />
            {Array.from({ length: state.maxNegativeImpacts }, (_, i) => (
              <div
                key={i}
                className={`h-3 w-3 rounded-full ${i < state.negativeImpacts ? 'bg-red-500' : 'bg-slate-800'}`}
              />
            ))}
          </div>
        </div>

        {/* 发送栏:已选行动 or 自由行动输入 */}
        <div className="rounded-lg border border-slate-800 surface p-2">
        {selected ? (
          <div className="flex items-center gap-2">
            <span className="flex-1 truncate text-sm text-violet-200">
              <Icon name="check" size={14} className="mr-1.5 inline-block" />
              已选择:{selected}
            </span>
            <button
              onClick={sendSelected}
              disabled={busy || ended}
              className="shrink-0 rounded-lg bg-violet-600 px-5 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              {busy ? '等待 AI...' : (
                <>
                  <Icon name="send" size={14} className="mr-1 inline-block" />
                  发送
                </>
              )}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <input
              id="free-input"
              value={freeInput}
              onChange={(e) => setFreeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') sendFree()
              }}
              disabled={busy || ended}
              placeholder="自由行动:描述你想做的事(如:仔细检查柜台下的污渍)"
              className="flex-1 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-sm text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-violet-500 disabled:opacity-50"
            />
            <button
              onClick={sendFree}
              disabled={busy || ended || apExhausted || !freeInput.trim()}
              className="shrink-0 rounded-lg bg-violet-600 px-5 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              {busy ? '等待 AI...' : (
                <>
                  <Icon name="send" size={14} className="mr-1 inline-block" />
                  发送
                </>
              )}
            </button>
          </div>
        )}
      </div>
      </div>

      {/* 剧情回放弹窗 */}
      {historyOpen && <HistoryModal onClose={() => setHistoryOpen(false)} />}
    </div>
  )
}
