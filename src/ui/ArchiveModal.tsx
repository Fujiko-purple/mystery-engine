/**
 * 档案库弹窗:查看所有已归档结局(只含走到结局的故事)
 * 列表 → 点击展开详情(真相 + 完整剧情回放)
 * 每条可:导出全文(Markdown,可直接交给 AI/编辑器分析)、删除(本地文件同步删)
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useGameStore } from '../store'
import { Icon, type IconName } from './Icon'
import { renderAiText } from './renderText'
import { ModalFrame } from './ModalFrame'
import { useSmoothScroll } from './useSmoothScroll'
import type { ArchiveEntry } from '../archive'

/** 案件名:新档案用 caseName,旧档案回退 sceneName */
function caseTitle(a: ArchiveEntry): string {
  return a.caseName || a.sceneName || '未命名'
}

/** 重玩局(id 带 -2/-3 后缀)显示区分,否则原名——未来之信 vs 未来之信-2 */
function displayName(a: ArchiveEntry): string {
  const base = caseTitle(a)
  if (a.id && a.id.startsWith(base) && a.id.length > base.length) return a.id
  return base
}

/** 结局类型配色 */
const RESULT_STYLE: Record<string, { icon: IconName; color: string }> = {
  win: { icon: 'trophy', color: 'text-amber-300' },
  lose: { icon: 'moon', color: 'text-red-300' },
  'ap-exhausted': { icon: 'clock', color: 'text-slate-300' },
  'social-fail': { icon: 'door', color: 'text-slate-300' },
}

/** 档案 → Markdown 全文(含完整剧情回放,可直接交给 AI 分析) */
function entryToMarkdown(a: ArchiveEntry): string {
  const lines = [
    `# 《${caseTitle(a)}》 — ${a.title}`,
    '',
    `- 日期:${a.date}`,
    `- 难度:${a.difficulty}`,
    `- 回合数:${a.turns}`,
    `- 线索:${a.clues}(关键 ${a.keyClues})`,
    '',
    '## 结局摘要',
    '',
    a.summary,
    '',
    '## 剧情回放',
    '',
  ]
  for (const h of a.history) {
    lines.push(`### ${h.action ? `第 ${h.turn} 回合 · ${h.action}` : '开场'}`, '')
    lines.push(h.text, '')
    if (h.reward) lines.push(`> ${h.reward}`, '')
    if (h.warning) lines.push(`> ${h.warning}`, '')
    lines.push('')
  }
  return lines.join('\n')
}

/** 触发浏览器下载 */
function download(filename: string, content: string, type: string): void {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** 导出文件名:去除 Windows 非法字符 */
function safeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_')
}

/** 档案场景图集:按需从 /api/cases?action=image 拉取 base64 显示,点击放大(lightbox 走 portal) */
function ArchiveImages({ entry }: { entry: ArchiveEntry }) {
  const [imgs, setImgs] = useState<Record<string, string>>({})
  const [zoom, setZoom] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    for (const im of entry.images ?? []) {
      fetch(`/api/cases?action=image&case=${encodeURIComponent(entry.id)}&file=${encodeURIComponent(im.file)}`)
        .then((r) => r.json())
        .then((j) => {
          if (alive && j?.exists && j.data) setImgs((p) => ({ ...p, [im.file]: j.data }))
        })
        .catch(() => {})
    }
    return () => {
      alive = false
    }
  }, [entry])
  if ((entry.images ?? []).length === 0) return null
  return (
    <div className="mb-4">
      <div className="mb-2 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-400">
        <Icon name="picture" size={14} />
        场景图({(entry.images ?? []).length})
      </div>
      <div className="grid grid-cols-3 gap-2">
        {(entry.images ?? []).map((im) => (
          <button
            key={im.file}
            onClick={() => setZoom(im.file)}
            className="group overflow-hidden rounded-lg border border-slate-700 transition hover:border-amber-400/40"
            title="点击放大"
          >
            {imgs[im.file] ? (
              <img
                src={imgs[im.file]}
                alt={im.scene}
                className="aspect-video w-full object-cover transition-transform duration-500 group-hover:scale-105"
              />
            ) : (
              <div className="flex aspect-video w-full items-center justify-center text-[11px] text-slate-400">加载中…</div>
            )}
            <div className="truncate px-1.5 py-1 text-[10px] text-slate-500">{im.scene}</div>
          </button>
        ))}
      </div>
      {zoom &&
        createPortal(
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4" onClick={() => setZoom(null)}>
            <img src={imgs[zoom] ?? ''} alt="场景图" className="max-h-[85vh] max-w-full rounded-lg shadow-2xl" />
            <button
              className="absolute right-4 top-4 rounded-full border border-slate-600 bg-black/40 px-3 py-1 text-sm text-slate-300 transition hover:text-white"
              onClick={() => setZoom(null)}
            >
              ✕ 关闭
            </button>
          </div>,
          document.body,
        )}
    </div>
  )
}

export function ArchivePanel({ onClose }: { onClose?: () => void }) {
  const archive = useGameStore((s) => s.archive)
  const removeArchiveEntry = useGameStore((s) => s.removeArchiveEntry)
  const replayArchive = useGameStore((s) => s.replayArchive)
  const [selected, setSelected] = useState<ArchiveEntry | null>(null)
  // 详情/列表两个滚动区:各自挂 lenis 惯性滚动(active 必须含 open——
  // 弹窗关闭时滚动区不在 DOM,open 变化才触发 effect 重跑,否则首次打开列表 lenis 未初始化)
  const detailRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  useSmoothScroll(detailRef, { allowNestedScroll: true, active: !!selected })
  useSmoothScroll(listRef, { allowNestedScroll: true, active: !selected })
  /** 详情滑下去后浮现返回图标(顶部操作行已滚走,需快捷返回) */
  const [showBack, setShowBack] = useState(false)
  const onDetailScroll = () => {
    setShowBack((detailRef.current?.scrollTop ?? 0) > 80)
  }

  /** 导出 Markdown 全文 */
  function exportEntry(a: ArchiveEntry): void {
    download(`${safeFilename(caseTitle(a))}-${a.date.replace(/[/:]/g, '-')}.md`, entryToMarkdown(a), 'text/markdown;charset=utf-8')
  }

  /** 删除(需确认;本地文件删除成功后列表才刷新) */
  function deleteEntry(a: ArchiveEntry): void {
    if (!window.confirm(`确定删除《${caseTitle(a)}》的档案吗?删除后无法恢复。`)) return
    removeArchiveEntry(a.id)
    if (selected?.id === a.id) setSelected(null)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
        {/* 头部 */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <h3 className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
            <Icon name="book" size={16} />
            档案库({archive.length} 个完结案件)
          </h3>
          {onClose && (
            <button onClick={onClose} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
              <Icon name="x" size={14} className="mr-1 inline-block" />
              关闭
            </button>
          )}
        </div>

        {selected ? (
          /* 详情视图 */
          <div className="relative flex-1 overflow-hidden">
            {/* 滑下去时浮现的返回图标:absolute 固定在卡片层,不参与滚动流
                (占流会让出现/消失瞬间滚动高度变化→lenis 抽搐) */}
            {showBack && (
              <button
                onClick={() => setSelected(null)}
                className="absolute left-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-slate-600 bg-slate-900/95 text-lg text-slate-200 shadow-lg backdrop-blur transition hover:border-violet-400 hover:text-white"
                title="返回档案库"
              >
                ←
              </button>
            )}
            <div ref={detailRef} onScroll={onDetailScroll} className="h-full overflow-y-auto px-5 py-4">
            {/* 顶部操作行(随内容滚动离开;滑下去后有上方返回图标兜底) */}
            <div className="mb-3 flex items-center justify-between">
              <button onClick={() => setSelected(null)} className="text-xs text-violet-400 hover:underline">
                ← 返回列表
              </button>
              <div className="flex gap-2">
                <button
                  onClick={() => exportEntry(selected)}
                  className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:border-violet-500/60 hover:text-violet-300"
                >
                  <Icon name="download" size={12} className="mr-1 inline-block" />
                  导出全文
                </button>
                <button
                  onClick={() => deleteEntry(selected)}
                  className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-400 transition hover:border-red-500/60 hover:text-red-400"
                >
                  <Icon name="trash" size={12} className="mr-1 inline-block" />
                  删除
                </button>
              </div>
            </div>
            <div className="mb-2 flex items-center gap-3">
              <span className={RESULT_STYLE[selected.result]?.color ?? 'text-slate-400'}>
                <Icon name={RESULT_STYLE[selected.result]?.icon ?? 'scroll'} size={30} />
              </span>
              <div>
                <div className="text-lg font-bold text-slate-100">《{caseTitle(selected)}》</div>
                <div className="text-xs text-slate-500">
                  {selected.date} · {selected.difficulty} · {selected.turns} 回合 · 线索 {selected.clues}(关键 {selected.keyClues})
                </div>
              </div>
            </div>
            <div className="mb-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-300">
              <div className={`mb-2 inline-flex items-center gap-1.5 font-semibold ${RESULT_STYLE[selected.result]?.color ?? ''}`}>
                <Icon name={RESULT_STYLE[selected.result]?.icon ?? 'scroll'} size={14} />
                {selected.title}
              </div>
              {renderAiText(selected.summary)}
            </div>
            {/* 本局场景图(随案存于 <案件>/images/) */}
            <ArchiveImages entry={selected} />
            {/* 案件真相大纲(玩完后对照复盘:真相 vs 你发现的) */}
            {selected.truth && (
              <div className="mb-4 rounded-xl border border-violet-500/20 bg-violet-500/5 p-4 text-sm text-slate-300">
                <div className="mb-1 inline-flex items-center gap-1.5 font-semibold text-violet-300">
                  <Icon name="search" size={13} />
                  案件真相(本局权威设定)
                </div>
                <div className="space-y-1 text-xs leading-relaxed text-slate-400">
                  <div>
                    形态:{selected.truth.caseType === 'murder' ? '凶案' : selected.truth.caseType === 'mystery' ? '悬疑谜案' : '日常轻推理'}
                  </div>
                  <div>核心谜题:{selected.truth.premise}</div>
                  <div>真相:{selected.truth.truth}</div>
                  {selected.truth.murderer && (
                    <div>
                      凶手:{selected.truth.murderer.identity}(动机:{selected.truth.murderer.motive})
                    </div>
                  )}
                  {selected.truth.method?.trick && <div>手法:{selected.truth.method.trick}</div>}
                  <div>
                    关键证据:{selected.truth.keyEvidence.map((e) => `${e.evidence} → ${e.pointsTo}`).join('; ')}
                  </div>
                </div>
              </div>
            )}
            <div className="mb-2 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-400">
              <Icon name="scroll" size={14} />
              剧情回放
            </div>
            <div className="space-y-3">
              {selected.history.map((h, i) => (
                <div key={i} className={`rounded-lg border p-3 ${h.action ? 'border-slate-800 bg-slate-950/40' : 'border-violet-500/20 bg-violet-500/5'}`}>
                  <div className="mb-1 text-xs text-slate-500">
                    {h.action ? `第 ${h.turn} 回合 · ${h.action.slice(0, 40)}` : '开场'}
                  </div>
                  <div className="text-sm leading-relaxed text-slate-300">{renderAiText(h.text)}</div>
                  {h.reward && <div className="mt-1 text-xs text-amber-400">{h.reward}</div>}
                  {h.warning && <div className="mt-1 text-xs text-red-400">{h.warning}</div>}
                </div>
              ))}
            </div>
            </div>
          </div>
        ) : (
          /* 列表视图 */
          <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto px-5 py-4">
            <p className="pb-1 text-xs text-slate-400">档案存于本地文件 <code className="rounded bg-slate-800 px-1">saves/cases/</code>(一局一个文件:摘要+完整回放+真相),可直接打开交给 AI 分析;也可在下方导出全文。</p>
            {archive.length === 0 && (
              <p className="py-10 text-center text-sm text-slate-400">
                还没有完结的案件。去玩一局,走到结局后故事会自动归档到这里。
              </p>
            )}
            {archive.map((a) => (
              <div key={a.id} className="rounded-xl border border-slate-800 bg-slate-950/50 p-4 transition hover:border-violet-500/50">
                <div className="flex items-stretch gap-2">
                  <button onClick={() => setSelected(a)} className="min-w-0 flex-1 text-left">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                        <span className={RESULT_STYLE[a.result]?.color}>
                          <Icon name={RESULT_STYLE[a.result]?.icon ?? 'scroll'} size={13} />
                        </span>
                        <span className="truncate">《{displayName(a)}》</span>
                      </div>
                      <span className="shrink-0 text-xs text-slate-500">{a.date}</span>
                    </div>
                    <div className="mt-1 flex gap-4 text-xs text-slate-500">
                      <span>{a.difficulty}</span>
                      <span className={RESULT_STYLE[a.result]?.color}>{a.title}</span>
                      <span>{a.turns} 回合</span>
                      <span>线索 {a.clues}</span>
                    </div>
                    <div className="mt-2 line-clamp-2 text-xs text-slate-500">{a.summary}</div>
                  </button>
                  <div className="flex shrink-0 flex-col justify-center gap-1.5">
                    <button
                      onClick={() => {
                        if (window.confirm(`确定重玩《${caseTitle(a)}》吗?将复用该案真相重新开局,原档案保留。`)) void replayArchive(a)
                      }}
                      disabled={!a.truth}
                      title={a.truth ? '同案重玩:复用真相,重新演绎这桩案子' : '此档案无真相,无法重玩'}
                      className="rounded-lg border border-slate-700 px-2 py-1 text-xs text-slate-300 transition hover:border-green-500/60 hover:text-green-300 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Icon name="refresh" size={12} className="mr-1 inline-block" />
                      重玩
                    </button>
                    <button
                      onClick={() => exportEntry(a)}
                      title="导出全文(Markdown)"
                      className="rounded-lg border border-slate-700 px-2 py-1 text-xs text-slate-300 transition hover:border-violet-500/60 hover:text-violet-300"
                    >
                      <Icon name="download" size={12} className="mr-1 inline-block" />
                      导出
                    </button>
                    <button
                      onClick={() => deleteEntry(a)}
                      title="删除此档案"
                      className="rounded-lg border border-slate-700 px-2 py-1 text-xs text-slate-400 transition hover:border-red-500/60 hover:text-red-400"
                    >
                      <Icon name="trash" size={12} className="mr-1 inline-block" />
                      删除
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
    </div>
  )
}

export function ArchiveModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      cardClass="flex h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-700 bg-slate-900/60 shadow-2xl backdrop-blur-md"
    >
      <ArchivePanel onClose={onClose} />
    </ModalFrame>
  )
}
