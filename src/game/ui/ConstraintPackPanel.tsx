import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../ui/Icon'
import { createEmptyConstraintPack, type SceneConstraintPack } from '../domain/constraint-pack'
import { importConstraintPack, saveConstraintPack, saveConstraintPackToContent } from '../runtime/constraint-pack-store'
import { deleteContentFile, listContentFiles, readContentFile } from '../runtime/content-client'
import { loadActiveConstraintPackId, saveActiveConstraintPackId } from '../runtime/constraint-pack-settings'

interface PackFile {
  id: string
  name: string
}

function downloadJson(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function safePackId(name: string): string {
  return name.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-').slice(0, 60) || 'pack'
}

function uniqueId(base: string, files: readonly PackFile[], except = ''): string {
  if (!files.some((file) => file.id === base && file.id !== except)) return base
  let index = 2
  while (files.some((file) => file.id === base + '-' + index && file.id !== except)) index++
  return base + '-' + index
}

/** 场景约束包：包文件本身就是当前活动包；保存时同步文件名。 */
export function ConstraintPackPanel() {
  const [pack, setPack] = useState<SceneConstraintPack>(() => createEmptyConstraintPack(''))
  const [savedPack, setSavedPack] = useState<SceneConstraintPack>(() => createEmptyConstraintPack(''))
  const [exclusionsDraft, setExclusionsDraft] = useState('')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  const [activePackId, setActivePackId] = useState(() => loadActiveConstraintPackId())
  const [packFiles, setPackFiles] = useState<PackFile[]>([])
  const [newPackName, setNewPackName] = useState('')
  const [pendingPackDelete, setPendingPackDelete] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  async function readPackFile(id: string): Promise<SceneConstraintPack | null> {
    const raw = await readContentFile('constraint-packs', id)
    if (!raw) return null
    try {
      const parsed = importConstraintPack(JSON.parse(raw) as unknown)
      return { ...parsed, enabled: true }
    } catch {
      return null
    }
  }

  async function refreshFiles(preferredId?: string): Promise<void> {
    const files = await listContentFiles('constraint-packs')
    const summaries: PackFile[] = []
    for (const file of files) {
      const content = await readPackFile(file.id)
      if (content) summaries.push({ id: file.id, name: content.name || file.id })
    }
    setPackFiles(summaries)
    if (summaries.length === 0) {
      const empty = createEmptyConstraintPack('')
      setActivePackId('')
      setPack(empty)
      setSavedPack(empty)
      setExclusionsDraft('')
      return
    }
    const wanted = preferredId ?? loadActiveConstraintPackId()
    const chosen = summaries.find((file) => file.id === wanted) ?? summaries[0]
    setActivePackId(chosen.id)
    saveActiveConstraintPackId(chosen.id)
    const content = await readPackFile(chosen.id)
    if (!content) return
    setPack(content)
    setSavedPack(content)
    setExclusionsDraft(content.exclusions.join('\n'))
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

  async function switchPack(id: string): Promise<void> {
    if (!id) return
    const content = await readPackFile(id)
    if (!content) { setMessage('✗ 约束包文件读取失败'); return }
    saveActiveConstraintPackId(id)
    setActivePackId(id)
    setPack(content)
    setSavedPack(content)
    setExclusionsDraft(content.exclusions.join('\n'))
    setMessage('✓ 已切换到「' + content.name + '」')
  }

  async function deletePack(): Promise<void> {
    if (!activePackId) return
    const ok = await deleteContentFile('constraint-packs', activePackId)
    setPendingPackDelete(false)
    if (!ok) { setMessage('✗ 删除约束包失败'); return }
    saveActiveConstraintPackId('')
    await refreshFiles()
    setMessage('✓ 已删除约束包')
  }

  async function createPack(): Promise<void> {
    const name = newPackName.trim()
    if (!name) { setMessage('✗ 请先输入约束包名称'); return }
    const id = uniqueId(safePackId(name), packFiles)
    const next = createEmptyConstraintPack(name)
    await saveConstraintPackToContent(next, id)
    saveActiveConstraintPackId(id)
    setNewPackName('')
    await refreshFiles(id)
    setSavedPack(next)
    setMessage('✓ 已新建「' + name + '」，文件 content/constraint-packs/' + id + '.json')
  }

  async function save(): Promise<void> {
    const name = pack.name.trim()
    if (!name) { setMessage('✗ 约束包名称不能为空'); return }
    const exclusions = exclusionsDraft.split('\n').map((line) => line.trim()).filter(Boolean)
    const next = saveConstraintPack({ ...pack, name, exclusions, enabled: true })
    const targetId = uniqueId(safePackId(name), packFiles, activePackId)
    if (targetId !== activePackId) {
      const deleted = await deleteContentFile('constraint-packs', activePackId)
      if (!deleted) { setMessage('✗ 旧包文件重命名失败'); return }
    }
    await saveConstraintPackToContent(next, targetId)
    saveActiveConstraintPackId(targetId)
    setActivePackId(targetId)
    setPack(next)
    setSavedPack(next)
    setExclusionsDraft(next.exclusions.join('\n'))
    await refreshFiles(targetId)
    setMessage('✓ 已保存为 content/constraint-packs/' + targetId + '.json')
  }

  function reset(): void {
    setPack(savedPack)
    setExclusionsDraft(savedPack.exclusions.join('\n'))
    setMessage('✓ 已重置到上次保存的内容')
  }

  function exportPack(): void {
    downloadJson((pack.name || 'constraint-pack') + '.json', JSON.stringify(pack, null, 2))
    setMessage('✓ 已导出 JSON')
  }

  async function importFile(file: File): Promise<void> {
    try {
      const raw = JSON.parse(await file.text()) as unknown
      const next = { ...importConstraintPack(raw), enabled: true }
      const baseName = next.name || file.name.replace(/\.json$/i, '') || '导入包'
      const id = uniqueId(safePackId(baseName), packFiles)
      await saveConstraintPackToContent({ ...next, name: baseName }, id)
      saveActiveConstraintPackId(id)
      await refreshFiles(id)
      setSavedPack(next)
      setMessage('✓ 已导入「' + baseName + '」')
    } catch (error) {
      setMessage('✗ 导入失败：' + (error instanceof Error ? error.message : String(error)))
    }
  }

  return (
    <div>
      <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-200"><Icon name="sparkles" size={17} className="text-violet-300" />场景约束包</h2>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">每个包是一个 JSON 文件；选择包即可使用。约束只提供创作边界，不决定 NPC 数量、证据数量或具体剧情。</p>

      <section className="mt-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-400">当前约束包</span>
          <select
            value={activePackId}
            onChange={(event) => { void switchPack(event.target.value) }}
            className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
          >
            {packFiles.length === 0 && <option value="">还没有约束包</option>}
            {packFiles.map((file) => <option key={file.id} value={file.id}>{file.name}</option>)}
          </select>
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
          <button type="button" disabled={!activePackId} onClick={() => setPendingPackDelete(true)} className="rounded-lg border border-red-500/20 px-2.5 py-1.5 text-xs text-red-300 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-40">删除当前包</button>
        </div>
        {activePackId ? <div className="mt-2 text-[10px] text-slate-600">文件：content/constraint-packs/{activePackId}.json</div> : <div className="mt-2 text-[10px] text-slate-600">还没有约束包，请新建或导入。</div>}
      </section>

      <section className="mt-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-400">新建约束包</span>
          <input
            value={newPackName}
            onChange={(event) => setNewPackName(event.target.value)}
            placeholder="输入包名，例如：专用"
            className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
          />
          <button type="button" onClick={() => { void createPack() }} className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500">新建空包</button>
        </div>
      </section>

      {activePackId ? (
        <>
          <section className="mt-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-400">包名</span>
              <input
                value={pack.name}
                onChange={(event) => setPack({ ...pack, name: event.target.value })}
                className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
              />
              <button type="button" onClick={() => { void save() }} className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500">保存当前包</button>
              <button type="button" onClick={reset} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200">重置到上次保存</button>
              <button type="button" onClick={exportPack} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200">导出 JSON</button>
            </div>
            <div className="mt-2 text-[10px] text-slate-600">保存时若修改包名，文件会同步重命名为「包名.json」。</div>
            {message && <div className={'mt-2 text-[10px] ' + (message.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{message}</div>}
          </section>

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
        </>
      ) : null}
      {pendingPackDelete && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => setPendingPackDelete(false)}>
          <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-sm font-semibold text-slate-100">删除约束包</h3>
            <p className="mt-2 text-xs leading-6 text-slate-400">确认删除「{pack.name || activePackId}」？对应的 JSON 文件会被移除。</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setPendingPackDelete(false)} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-400">取消</button>
              <button type="button" onClick={() => { void deletePack() }} className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500">删除</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
