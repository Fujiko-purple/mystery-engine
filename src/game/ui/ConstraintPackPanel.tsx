import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../ui/Icon'
import { createEmptyConstraintPack, type SceneConstraintPack } from '../domain/constraint-pack'
import { importConstraintPack, loadConstraintPack, loadConstraintPackFromContent, saveConstraintPack, saveConstraintPackToContent } from '../runtime/constraint-pack-store'
import { listContentFiles } from '../runtime/content-client'
import { loadActiveConstraintPackId, saveActiveConstraintPackId } from '../runtime/constraint-pack-settings'

function downloadJson(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** 场景约束包：独立词条桶，程序采样三组后注入场景生成。 */
export function ConstraintPackPanel() {
  const [pack, setPack] = useState<SceneConstraintPack>(() => loadConstraintPack())
  const [savedPack, setSavedPack] = useState<SceneConstraintPack>(() => loadConstraintPack())
  const [exclusionsDraft, setExclusionsDraft] = useState(() => loadConstraintPack().exclusions.join('\n'))
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  const [activePackId, setActivePackId] = useState(() => loadActiveConstraintPackId())
  const [packFiles, setPackFiles] = useState<Array<{ id: string; updatedAt?: string }>>([])
  const [newPackName, setNewPackName] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  async function refreshFiles(preferredId?: string): Promise<void> {
    const files = await listContentFiles('constraint-packs')
    setPackFiles(files)
    if (files.length === 0) {
      const empty = createEmptyConstraintPack('')
      setActivePackId('')
      setPack(empty)
      setSavedPack(empty)
      setExclusionsDraft('')
      return
    }
    const chosen = preferredId && files.some((file) => file.id === preferredId)
      ? preferredId
      : files.some((file) => file.id === activePackId)
        ? activePackId
        : files.find((file) => file.id === 'default')?.id ?? files[0]?.id ?? 'default'
    setActivePackId(chosen)
    saveActiveConstraintPackId(chosen)
    const contentPack = { ...(await loadConstraintPackFromContent(chosen)), enabled: true }
    setPack(contentPack)
    setSavedPack(contentPack)
    setExclusionsDraft(contentPack.exclusions.join('\n'))
  }

  useEffect(() => {
    let cancelled = false
    void refreshFiles().catch(() => { if (!cancelled) setMessage('✗ 约束包列表读取失败') })
    return () => { cancelled = true }
  }, [])

  function updateBucket(bucketId: string, entries: string[]): void {
    setPack((previous) => ({
      ...previous,
      buckets: previous.buckets.map((bucket) => bucket.id === bucketId ? { ...bucket, entries } : bucket),
    }))
  }

  function addEntry(bucketId: string): void {
    const value = (drafts[bucketId] ?? '').trim()
    if (!value) return
    const bucket = pack.buckets.find((item) => item.id === bucketId)
    if (!bucket || bucket.entries.includes(value)) return
    updateBucket(bucketId, [...bucket.entries, value])
    setDrafts((previous) => ({ ...previous, [bucketId]: '' }))
  }

  function removeEntry(bucketId: string, entry: string): void {
    const bucket = pack.buckets.find((item) => item.id === bucketId)
    if (!bucket) return
    updateBucket(bucketId, bucket.entries.filter((item) => item !== entry))
  }

  function save(): void {
    if (!activePackId) { setMessage('✗ 还没有约束包，请先导入或新建'); return }
    const exclusions = exclusionsDraft.split('\n').map((line) => line.trim()).filter(Boolean)
    const next = saveConstraintPack({ ...pack, exclusions, enabled: true })
    setPack(next)
    setSavedPack(next)
    setExclusionsDraft(next.exclusions.join('\n'))
    void saveConstraintPackToContent(next, activePackId)
    setMessage('✓ 已保存到 content/constraint-packs/' + activePackId + '.json；下一次场景生成生效')
  }

  function reset(): void {
    setPack(savedPack)
    setExclusionsDraft(savedPack.exclusions.join('\n'))
    setMessage('✓ 已重置到上次保存的内容')
  }

  function exportPack(): void {
    downloadJson('scene-constraint-pack.json', JSON.stringify(pack, null, 2))
    setMessage('✓ 已导出 JSON')
  }

  async function importFile(file: File): Promise<void> {
    try {
      const next = importConstraintPack(JSON.parse(await file.text()) as unknown)
      setPack(next)
      setExclusionsDraft(next.exclusions.join('\n'))
      const importedId = 'imported-' + Date.now().toString(36)
      await saveConstraintPackToContent(next, importedId)
      saveActiveConstraintPackId(importedId)
      await refreshFiles(importedId)
      setSavedPack(next)
      setMessage('✓ 已导入：' + next.name + '（已写入 content/constraint-packs）')
    } catch (error) {
      setMessage('✗ 导入失败：' + (error instanceof Error ? error.message : String(error)))
    }
  }

  async function switchPack(id: string): Promise<void> {
    if (!id) return
    saveActiveConstraintPackId(id)
    setActivePackId(id)
    const next = await loadConstraintPackFromContent(id)
    setPack(next)
    setSavedPack(next)
    setExclusionsDraft(next.exclusions.join('\n'))
    setMessage('✓ 已切换到 ' + id)
  }

  async function createPack(): Promise<void> {
    const name = newPackName.trim()
    if (!name) { setMessage('✗ 请先输入约束包名称'); return }
    const id = 'pack-' + Date.now().toString(36)
    const next = createEmptyConstraintPack(name)
    await saveConstraintPackToContent(next, id)
    saveActiveConstraintPackId(id)
    setNewPackName('')
    await refreshFiles(id)
    setSavedPack(next)
    setMessage('✓ 已新建并切换到 ' + name + '（当前无词条）')
  }

  return (
    <div>
      <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-200"><Icon name="sparkles" size={17} className="text-violet-300" />场景约束包</h2>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">独立词条桶；程序每次从各桶抽三组，交给场景生成 AI。约束包不决定 NPC 数量、证据数量或具体剧情。</p>
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <span className="text-[11px] text-slate-400">当前约束包</span>
        <select
          value={activePackId}
          onChange={(event) => { void switchPack(event.target.value) }}
          className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
        >
          {packFiles.length === 0 && <option value={activePackId}>{activePackId}</option>}
          {packFiles.map((file) => <option key={file.id} value={file.id}>{file.id}</option>)}
        </select>
        <input
          value={newPackName}
          onChange={(event) => setNewPackName(event.target.value)}
          placeholder="新约束包名称"
          className="min-w-[140px] rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
        />
        <button type="button" onClick={() => { void createPack() }} className="rounded-lg border border-violet-500/30 px-2.5 py-1.5 text-xs text-violet-200 hover:bg-violet-500/10">新建包</button>
        <label className="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200">
          导入 JSON
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void importFile(file)
            }}
          />
        </label>
      </div>
      <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="flex flex-wrap items-center gap-3">
          <input
            value={pack.name}
            onChange={(event) => setPack({ ...pack, name: event.target.value })}
            className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
            placeholder="约束包显示名称"
          />
          <button type="button" onClick={save} className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500">保存当前包</button>
          <button type="button" onClick={reset} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200">重置到上次保存</button>
          <button type="button" onClick={exportPack} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200">导出 JSON</button>
        </div>
        <div className="mt-2 text-[10px] text-slate-600">文件：content/constraint-packs/{activePackId}.json · 保存后立即生效；重置只丢弃未保存修改</div>
        {message && <div className={'mt-2 text-[10px] ' + (message.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{message}</div>}
      </div>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        {pack.buckets.map((bucket) => (
          <section key={bucket.id} className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-300">{bucket.label}</span>
              <code className="text-[9px] text-slate-600">{bucket.id}</code>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {bucket.entries.map((entry) => (
                <span key={entry} className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                  {entry}
                  <button type="button" onClick={() => removeEntry(bucket.id, entry)} className="text-slate-500 hover:text-red-300" title="删除词条"><Icon name="x" size={9} /></button>
                </span>
              ))}
              {bucket.entries.length === 0 && <span className="text-[10px] text-slate-600">空桶（不会参与采样）</span>}
            </div>
            <div className="mt-2 flex gap-1">
              <input
                value={drafts[bucket.id] ?? ''}
                onChange={(event) => setDrafts((previous) => ({ ...previous, [bucket.id]: event.target.value }))}
                onKeyDown={(event) => { if (event.key === 'Enter') addEntry(bucket.id) }}
                placeholder="新增词条"
                className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[10px] text-slate-200 outline-none"
              />
              <button type="button" onClick={() => addEntry(bucket.id)} className="rounded border border-violet-500/30 px-2 py-1 text-[10px] text-violet-200 hover:bg-violet-500/10">添加</button>
            </div>
          </section>
        ))}
      </div>
      <section className="mt-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="text-xs font-semibold text-slate-300">排除项</div>
        <p className="mt-0.5 text-[10px] text-slate-500">每行一个；会作为负样本交给场景生成 AI。</p>
        <textarea
          value={exclusionsDraft}
          onChange={(event) => setExclusionsDraft(event.target.value)}
          className="mt-2 h-24 w-full resize-y rounded border border-slate-700 bg-slate-950 p-2 text-[11px] leading-5 text-slate-300 outline-none"
        />
      </section>
    </div>
  )
}
