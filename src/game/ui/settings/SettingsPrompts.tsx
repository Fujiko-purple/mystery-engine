/**
 * 设置 · 提示词（版本文件的新建 / 启用 / 重命名 / 删除 / 导入导出）。从 SettingsPanels.tsx 原样拆出。
 */

import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../../ui/Icon'
import { STAGE_META } from '../../domain/stage-meta'
import { PROMPT_DEFS } from '../../prompts'
import {
  deletePromptVersion,
  getLastContentError,
  listPromptVersions,
  readPromptActive,
  readPromptVersion,
  writePromptActive,
  writePromptVersion,
} from '../../runtime/content-client'
import {
  getContentPromptDefault,
  notePromptActiveVersion,
  setContentPromptDefault,
} from '../../runtime/prompt-content'
import { ConfirmDialog } from '../ConfirmDialog'
import { isValidContentId, toContentId, uniqueContentId } from '../content-id'
import { isComposingKey } from '../../../ui/interaction'
import { unsavedLeaveMessage, useUnsavedChange } from '../../../ui/unsaved-changes'

/** 版本文件名规则：与服务端 validContentId 保持一致（中文/字母/数字/空格/_/-，≤80，不能是 CON/NUL 等保留名）。 */
const VERSION_NAME_HINT = '版本名只能用中文/字母/数字/空格/_/-（≤80 字），不能带 emoji 或标点，也不能叫 CON / NUL 这类系统保留名'
const PROMPT_STAGE_LABELS: Record<string, string> = {
  system: '系统提示',
  ...Object.fromEntries(Object.entries(STAGE_META).map(([stage, meta]) => [stage, meta.short])),
}

/** 提示词：每个阶段一个文件夹，文件夹内是版本文件；active.txt 指向当前版本。 */
export function SettingsPrompts() {
  const [selected, setSelected] = useState(PROMPT_DEFS[0]?.id ?? '')
  const [versions, setVersions] = useState<Array<{ id: string }>>([])
  const [activeVersion, setActiveVersion] = useState('default')
  const [draft, setDraft] = useState('')
  const [savedDraft, setSavedDraft] = useState('')
  const [versionName, setVersionName] = useState('')
  const [msg, setMsg] = useState('')
  const [activeMap, setActiveMap] = useState<Record<string, string>>({})
  const [pendingDelete, setPendingDelete] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  const [savedFlash, setSavedFlash] = useState(false)
  // 「放弃未保存修改？」确认框：切提示词 / 切版本 / 导入 / 改名 / 删除前，编辑区有改动就先问一句
  const [pendingDiscard, setPendingDiscard] = useState<{ action: string; run: () => void } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  // 加载请求序号：快速连点两个提示词时，先发出的请求晚回来也不能把 A 的正文写进 B 的编辑区
  // （loadPrompt 里有三次串行请求，以前谁后回来谁赢，接着点「保存」就写进了错的文件）
  const loadSeq = useRef(0)
  /** 同步的当前选中 id：异步操作在任何 await 后都要核对，旧提示词的结果绝不能写进新提示词的编辑区。 */
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const def = PROMPT_DEFS.find((item) => item.id === selected) ?? PROMPT_DEFS[0]
  // 「内置默认」= 打包进程序的那份（PROMPT_TEXTS），不是 content 里的文件副本；
  // 两者不一样时，面板上就能看出来（以前两处都读副本，永远显示相等）。
  const builtinDefault = def ? def.defaultText : ''
  const dirty = draft !== savedDraft
  const hasDefaultFile = versions.some((version) => version.id === 'default')
  useUnsavedChange('settings-prompts', dirty, '提示词「' + (def?.title ?? '') + '」')

  /** 编辑区有未保存修改时先确认，再执行会覆盖编辑区的操作。 */
  function guardDirty(action: string, run: () => void): void {
    if (!dirty) { run(); return }
    setPendingDiscard({ action, run })
  }

  async function refreshActiveMap(): Promise<void> {
    const entries = await Promise.all(PROMPT_DEFS.map(async (prompt) => {
      const active = await readPromptActive(prompt.id)
      return [prompt.id, active || 'default'] as const
    }))
    setActiveMap(Object.fromEntries(entries))
  }

  async function loadPrompt(promptId: string): Promise<void> {
    const prompt = PROMPT_DEFS.find((item) => item.id === promptId)
    if (!prompt) return
    const seq = ++loadSeq.current
    const stale = (): boolean => seq !== loadSeq.current || selectedRef.current !== promptId
    const files = await listPromptVersions(promptId)
    if (stale()) return
    setVersions(files)
    const active = (await readPromptActive(promptId)) || 'default'
    if (stale()) return
    setActiveVersion(active)
    // 侧栏徽标与当前版本必须同步：改名 / 删除当前版本后不能等刷新才更新。
    setActiveMap((previous) => ({ ...previous, [promptId]: active }))
    const text = await readPromptVersion(promptId, active)
    if (stale()) return
    const fallback = getContentPromptDefault(promptId) ?? prompt.defaultText
    setDraft(text ?? fallback)
    setSavedDraft(text ?? fallback)
    setVersionName('')
    setMsg('')
    setPendingDelete('')
    setRenaming(false)
    setRenameDraft('')
  }

  useEffect(() => {
    if (!def) return
    void loadPrompt(def.id).catch((error) => setMsg('✗ ' + (error instanceof Error ? error.message : String(error))))
  }, [def?.id])

  useEffect(() => {
    void refreshActiveMap().catch(() => {})
  }, [])

  // 保存成功的高亮只闪 2.5 秒；之后状态由「未保存修改 / 已保存」胶囊长期表达
  useEffect(() => {
    if (!savedFlash) return
    const timer = setTimeout(() => setSavedFlash(false), 2500)
    return () => clearTimeout(timer)
  }, [savedFlash])

  if (!def) return null

  async function activateVersion(version: string): Promise<void> {
    if (!def) return
    const promptId = def.id
    // 与 loadPrompt 共用请求序号：玩家已经切到别的提示词时，这次的结果不再写进编辑区
    const seq = ++loadSeq.current
    const current = (): boolean => seq === loadSeq.current && selectedRef.current === promptId
    const text = await readPromptVersion(promptId, version)
    if (selectedRef.current !== promptId) return
    if (text === null) { if (current()) setMsg('✗ 版本文件不存在'); return }
    const ok = await writePromptActive(promptId, version)
    if (!ok) { if (current()) setMsg('✗ 写入 active.txt 失败'); return }
    // 文件指针已经改了：运行时缓存与侧栏徽标无论如何都要同步
    setContentPromptDefault(promptId, text)
    notePromptActiveVersion(promptId, version)
    setActiveMap((previous) => ({ ...previous, [promptId]: version }))
    if (!current()) return
    setActiveVersion(version)
    setDraft(text)
    setSavedDraft(text)
    setMsg('✓ 已切换到文件版本「' + version + '」')
  }

  async function createVersion(): Promise<void> {
    if (!def) return
    const promptId = def.id
    const current = (): boolean => selectedRef.current === promptId
    const name = versionName.trim()
    if (!name) { setMsg('✗ 请先输入版本文件名'); return }
    if (!isValidContentId(name)) { setMsg('✗ ' + VERSION_NAME_HINT); return }
    if (versions.some((version) => version.id === name)) { setMsg('✗ 版本名「' + name + '」已存在'); return }
    // 新建 = 把当前编辑区正文写成一份新版本（内容一样，之后在新版本里微调）
    const ok = await writePromptVersion(promptId, name, draft)
    if (!ok) { if (current()) setMsg('✗ 新建版本文件失败：' + (getLastContentError() || '未知原因')); return }
    if (!current()) return // 已切到别的提示词：版本已写进 A，不要拿 A 的激活/加载结果去覆盖 B 的编辑区
    await activateVersion(name)
    if (!current()) return
    await loadPrompt(promptId)
    if (!current()) return
    setVersionName('')
    setMsg('✓ 已新建并切换到「' + name + '」（内容是你刚才编辑的那份）')
  }

  async function renameCurrentVersion(): Promise<void> {
    if (!def) return
    const promptId = def.id
    const previousVersion = activeVersion
    const current = (): boolean => selectedRef.current === promptId
    const target = renameDraft.trim()
    if (!target) { setMsg('✗ 请输入新的版本文件名'); return }
    if (target === previousVersion) { setRenaming(false); return }
    if (!isValidContentId(target)) { setMsg('✗ ' + VERSION_NAME_HINT); return }
    if (versions.some((version) => version.id === target)) { setMsg('✗ 版本文件名已存在'); return }
    const text = await readPromptVersion(promptId, previousVersion)
    if (text === null) { if (current()) setMsg('✗ 当前版本文件不存在'); return }
    const ok = await writePromptVersion(promptId, target, text)
    if (!ok) { if (current()) setMsg('✗ 重命名版本失败：' + (getLastContentError() || '未知原因')); return }
    const activeOk = await writePromptActive(promptId, target)
    if (!activeOk) { if (current()) setMsg('✗ 新版本文件已写，但切换 active.txt 失败；旧版本保留未删'); return }
    notePromptActiveVersion(promptId, target)
    setContentPromptDefault(promptId, text)
    await deletePromptVersion(promptId, previousVersion)
    if (!current()) return
    await loadPrompt(promptId)
    if (!current()) return
    setMsg('✓ 已重命名为「' + target + '」')
  }

  async function saveVersion(): Promise<void> {
    if (!def) return
    const promptId = def.id
    const version = activeVersion
    const text = draft
    const ok = await writePromptVersion(promptId, version, text)
    if (!ok) { if (selectedRef.current === promptId) setMsg('✗ 保存版本文件失败：' + (getLastContentError() || '未知原因')); return }
    // 落盘成功属于被保存的 A：全局缓存按 A 更新；共享编辑区状态只在仍查看 A 时更新。
    setContentPromptDefault(promptId, text)
    if (selectedRef.current !== promptId) return
    setSavedDraft(text)
    setSavedFlash(true)
    setMsg('✓ 已保存到 content/prompts/' + promptId + '/' + version + '.md')
  }

  async function importVersion(file: File): Promise<void> {
    if (!def) return
    const promptId = def.id
    const current = (): boolean => selectedRef.current === promptId
    // 文件名按服务端规则清洗（浏览器重复下载得到的「turn-protocol (1).md」、带中文标点的名字以前直接导入失败）；
    // 已有同名版本时另存为「名字-2」，不再静默覆盖已有版本（导入 default.md 会把 default 整个换掉）
    const rawName = file.name.replace(/\.md$/i, '')
    const cleaned = toContentId(rawName, '导入版本', 72)
    const name = uniqueContentId(cleaned, versions.map((version) => version.id))
    const text = await file.text()
    const ok = await writePromptVersion(promptId, name, text)
    if (!ok) { if (current()) setMsg('✗ 导入文件失败：' + (getLastContentError() || '未知原因')); return }
    if (!current()) return
    await activateVersion(name)
    if (!current()) return
    await loadPrompt(promptId)
    if (!current()) return
    const notes: string[] = []
    if (cleaned !== rawName) notes.push('文件名里有不能用的字符，已改成「' + cleaned + '」')
    if (name !== cleaned) notes.push('已有同名版本「' + cleaned + '」，原版本未改动，另存为「' + name + '」')
    setMsg('✓ 已导入并切换到「' + name + '」' + (notes.length ? '（' + notes.join('；') + '）' : ''))
  }

  async function deleteVersion(version: string): Promise<void> {
    if (!def) return
    const promptId = def.id
    const wasActive = version === activeVersion
    const hadDefaultFile = versions.some((item) => item.id === 'default')
    const current = (): boolean => selectedRef.current === promptId
    const ok = await deletePromptVersion(promptId, version)
    if (!ok) { if (current()) { setPendingDelete(''); setMsg('✗ 删除版本失败') } return }
    if (wasActive) {
      // 生效版本被删掉：指针回到 default；如果 default 文件也没了，运行时自动用内置默认
      const resetOk = await writePromptActive(promptId, 'default')
      if (resetOk) {
        notePromptActiveVersion(promptId, 'default')
        setContentPromptDefault(promptId, '')
      }
      if (!resetOk) {
        if (current()) { setPendingDelete(''); setMsg('✗ 版本已删除，但重置 active.txt 失败；请重新选择生效版本') }
        return
      }
    }
    if (!current()) return
    setPendingDelete('')
    await loadPrompt(promptId)
    if (!current()) return
    setMsg('✓ 已删除版本「' + version + '」' + (wasActive && !hadDefaultFile ? '；现在使用内置默认（只读，想改就新建一个版本）' : ''))
  }

  function resetDraft(): void {
    setDraft(savedDraft)
    setMsg('✓ 已重置到上次加载/保存的内容')
  }

  return (
    <div className="flex h-full min-h-0 gap-4">
      <div className="w-56 shrink-0 space-y-1 overflow-y-auto pr-1">
        {[
          { label: '全局 System', items: PROMPT_DEFS.filter((prompt) => prompt.stage === 'system') },
          { label: '阶段协议 · 按运行顺序', items: PROMPT_DEFS.filter((prompt) => prompt.stage !== 'system' && prompt.stage !== 'format_repair') },
          { label: '共享修复', items: PROMPT_DEFS.filter((prompt) => prompt.stage === 'format_repair') },
        ].map((group) => (
          <div key={group.label} className="pb-1">
            <div className="px-2 pb-1 pt-2 text-[9px] font-semibold tracking-[0.14em] text-slate-600">{group.label}</div>
            {group.items.map((prompt) => (
              <button
                key={prompt.id}
                type="button"
                onClick={() => { if (prompt.id !== selected) guardDirty('切换到「' + prompt.title + '」', () => setSelected(prompt.id)) }}
                className={'w-full rounded-lg px-2 py-1.5 text-left text-xs transition ' + (selected === prompt.id ? 'bg-violet-500/15 text-violet-200' : 'text-slate-400 hover:bg-slate-800/60')}
              >
                <div className="flex items-center gap-2">
                  <Icon name="note" size={13} className="shrink-0 text-violet-300/80" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{prompt.title}</div>
                    <div className="truncate text-[10px] text-slate-600">{PROMPT_STAGE_LABELS[prompt.stage] ?? prompt.stage} · {prompt.id}</div>
                  </div>
                  <span className="max-w-[72px] shrink-0 truncate rounded bg-slate-800 px-1 py-0.5 text-[9px] text-slate-400" title={activeMap[prompt.id] || 'default'}>{activeMap[prompt.id] || 'default'}</span>
                </div>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-2 flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-200"><Icon name="note" size={14} className="text-violet-300" />{def.title}</div>
            <div className="mt-0.5 text-xs text-slate-500">{def.description}</div>
            {def.id === 'state-sync' && (
              <div className="mt-1.5 rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-1.5 text-[10px] leading-4 text-amber-200/80">
                State-Sync 是「语义字段补全」，不是格式修复：它要读玩家原文与正文，判断证据门控、NPC 态度与 Risk。它的补丁 JSON 不合法时才会调用共享的 format-repair 做结构修复；修复失败仍 fail-open。
              </div>
            )}
            {def.id === 'format-repair' && (
              <div className="mt-1.5 rounded-lg border border-violet-500/20 bg-violet-500/5 px-2.5 py-1.5 text-[10px] leading-4 text-violet-200/80">
                所有阶段的「格式修复」调用共用这一份 system。正常叙事、真相生成与 State-Sync 语义补全都不会加载它；它只在格式校验失败后的修复调用里出现。
              </div>
            )}
          </div>
          <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">当前：{activeVersion}</span>
        </div>
        <section className="mb-2 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-300">当前版本</span>
            <code className="text-[9px] text-slate-600">content/prompts/{def.id}/{activeVersion}.md</code>
          </div>
          <p className="mt-1.5 text-[10px] leading-4 text-slate-500">
            default 只是仓库里的一个普通版本文件，可以重命名、删除；删掉后引擎回退到「内置默认」（只读，不可编辑），想改就「新建」一份版本。
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select
              value={activeVersion}
              onChange={(event) => { const version = event.target.value; guardDirty('切换到版本「' + version + '」', () => { void activateVersion(version) }) }}
              className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
            >
              <option value="default">{hasDefaultFile ? 'default（文件）' : 'default（内置默认，无文件）'}</option>
              {versions.filter((version) => version.id !== 'default').map((version) => <option key={version.id} value={version.id}>{version.id}</option>)}
            </select>
            <button type="button" onClick={() => guardDirty('重命名当前版本（按已保存的内容改名）', () => { setRenaming(true); setRenameDraft(activeVersion === 'default' ? '默认副本' : activeVersion) })} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-400 hover:text-slate-200">重命名</button>
            <button type="button" onClick={() => setPendingDelete(activeVersion)} className="rounded-lg border border-red-500/20 px-2.5 py-1.5 text-[11px] text-red-300 hover:bg-red-500/10">删除当前版本</button>
          </div>
          {renaming && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                autoFocus
                value={renameDraft}
                onChange={(event) => setRenameDraft(event.target.value)}
                onKeyDown={(event) => { if (isComposingKey(event)) return; if (event.key === 'Enter') void renameCurrentVersion(); if (event.key === 'Escape') setRenaming(false) }}
                className="min-w-[180px] flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-200 outline-none"
                placeholder="新的版本文件名"
              />
              <button type="button" onClick={() => { void renameCurrentVersion() }} className="rounded bg-violet-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-violet-500">保存新文件名</button>
              <button type="button" onClick={() => setRenaming(false)} className="rounded border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-400">取消</button>
            </div>
          )}
        </section>
        <ConfirmDialog
          open={Boolean(pendingDelete)}
          title="删除提示词版本"
          message={'确认删除「' + (pendingDelete || '') + '」？文件会从 content/prompts 中移除。' + (pendingDelete === 'default' ? '删除后指针仍在 default 时使用程序内置默认（只读），需要编辑就新建一份版本。' : '') + (dirty ? '编辑区里没保存的修改也会一起丢掉。' : '')}
          onConfirm={() => { void deleteVersion(pendingDelete) }}
          onCancel={() => setPendingDelete('')}
        />
        <ConfirmDialog
          open={!!pendingDiscard}
          title="放弃未保存的修改？"
          message={unsavedLeaveMessage(['提示词「' + def.title + '」'], pendingDiscard?.action ?? '这个操作')}
          confirmLabel="放弃修改"
          onConfirm={() => {
            const next = pendingDiscard
            setPendingDiscard(null)
            next?.run()
          }}
          onCancel={() => setPendingDiscard(null)}
        />
        <section className="mb-2 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-300">新建 / 导入</span>
            <input
              value={versionName}
              onChange={(event) => setVersionName(event.target.value)}
              placeholder="新版本文件名（必填，不含 .md）"
              className="min-w-[180px] flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-200 outline-none"
            />
            <button type="button" onClick={() => { void createVersion() }} className="rounded-lg border border-violet-500/30 px-2.5 py-1.5 text-[11px] text-violet-200 hover:bg-violet-500/10">新建并启用</button>
            <button type="button" onClick={() => guardDirty('导入新版本（导入后编辑区换成导入的内容）', () => fileRef.current?.click())} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-400 hover:text-slate-200">导入 .md</button>
            <input ref={fileRef} type="file" accept=".md,text/markdown" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importVersion(file) }} />
          </div>
        </section>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          spellCheck={false}
          className="min-h-[280px] flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-300 outline-none focus:border-violet-500"
        />
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <button type="button" onClick={() => { void saveVersion() }} className="rounded-lg bg-violet-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-violet-500">保存当前版本</button>
          <button type="button" onClick={resetDraft} className="rounded-lg border border-slate-700 px-3 py-1.5 text-[11px] text-slate-400 hover:text-slate-200">重置未保存修改</button>
          {dirty ? (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">● 未保存修改</span>
          ) : (
            <span className={'rounded px-1.5 py-0.5 text-[10px] ' + (savedFlash ? 'bg-emerald-500/25 text-emerald-100' : 'bg-slate-800/70 text-slate-500')}>
              {savedFlash ? '✓ 已保存' : '已保存'}
            </span>
          )}
          {msg && <span className={'text-[11px] ' + (msg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{msg}</span>}
          <span className="ml-auto text-[10px] text-slate-600">当前正文 {draft.length} 字符 · 内置默认 {builtinDefault.length} 字符</span>
        </div>
      </div>
    </div>
  )
}
