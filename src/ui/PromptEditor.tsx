/**
 * 游戏规则编辑器(角色卡/世界书式体验)
 * 前端编辑 config/system-prompt.md 内容,保存即写入本地文件,
 * 下一回合 AI 即按新规则行动(无需刷新页面、不丢游戏进度)。
 */

import { useEffect, useRef, useState } from 'react'
import { loadPromptFile, savePromptFile } from '../config'
import { Icon } from './Icon'
import { ModalFrame } from './ModalFrame'
import { useSmoothScroll } from './useSmoothScroll'

export function PromptEditor() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-400 transition hover:text-slate-200"
        title="编辑游戏规则(角色卡式,保存到本地文件)"
      >
        <Icon name="note" size={13} className="mr-1.5 inline-block" />
        规则
      </button>
      <PromptEditorModal open={open} onClose={() => setOpen(false)} />
    </>
  )
}

function PromptEditorModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [content, setContent] = useState('')
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState<{ ok?: boolean; text: string }>({ text: '' })
  // 编辑区 textarea 挂 lenis 惯性滚动(active 跟随弹窗开合;allowNestedScroll 必须 false——
  // textarea 本身是可滚容器,true 会让 lenis 放行原生滚动导致平滑不生效)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  useSmoothScroll(textareaRef, { allowNestedScroll: false, active: open })

  // 打开时加载当前规则文件(依赖 open:弹窗关闭期间外部可能改过 config,重开要看到最新内容,
  // 否则用旧快照保存会静默覆盖磁盘新编辑)
  useEffect(() => {
    if (!open) return
    setLoading(true)
    loadPromptFile()
      .then((text) => {
        setContent(text)
        setLoading(false)
      })
      .catch((e) => {
        setMsg({ ok: false, text: `读取失败:${e.message}` })
        setLoading(false)
      })
  }, [open])

  /** 保存到本地文件(下一回合生效,不丢当前进度) */
  async function save() {
    setMsg({ text: '保存中...' })
    try {
      await savePromptFile(content)
      setMsg({ ok: true, text: '✓ 已保存到本地文件 config/system-prompt.md,下一回合即生效' })
    } catch (e) {
      setMsg({ ok: false, text: `✗ ${e instanceof Error ? e.message : String(e)}` })
    }
  }

  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-700 bg-slate-900/70 shadow-2xl backdrop-blur-md">
        {/* 头部 */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <div>
            <h3 className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
              <Icon name="note" size={15} />
              游戏规则编辑(角色卡)
            </h3>
            <p className="text-xs text-slate-500">
              修改会保存到项目内 <code className="text-violet-400">config/system-prompt.md</code>,下一回合 AI 即按新规则行动
            </p>
          </div>
          <button onClick={onClose} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
            <Icon name="x" size={14} />
          </button>
        </div>

        {/* 编辑器 */}
        <div className="flex-1 overflow-hidden p-4">
          {loading ? (
            <p className="py-10 text-center text-sm text-slate-400">加载中...</p>
          ) : (
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              spellCheck={false}
              className="h-full w-full resize-none rounded-lg border border-slate-800 bg-slate-950/80 p-4 text-sm leading-relaxed text-slate-300 outline-none focus:border-violet-500"
            />
          )}
        </div>

        {/* 底部:状态 + 保存 */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-800 px-5 py-3">
          <span className={`flex-1 text-xs ${msg.ok ? 'text-green-400' : msg.ok === false ? 'text-red-400' : 'text-slate-500'}`}>
            {msg.text || '提示:上方部分是引擎契约说明,下方可自由增删游戏规则'}
          </span>
          <button
            onClick={() => void save()}
            disabled={loading}
            className="rounded-lg bg-violet-600 px-6 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
          >
            <Icon name="save" size={14} className="mr-1.5 inline-block" />
            保存到本地
          </button>
        </div>
    </ModalFrame>
  )
}
