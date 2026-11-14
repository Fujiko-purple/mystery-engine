/**
 * AI 接入设置:多套「模型接入」档案,随时切换。
 * 每套只填名称 / 地址 / Key / 模型,不预设厂商;协议按地址与模型自动识别。
 * 列表交互参考 DSH 的模型设置:启用 / 编辑 / 删除 / 添加。
 */

import { useEffect, useRef, useState } from 'react'
import {
  createLlmProfile,
  detectProtocol,
  loadLlmProfiles,
  normalizeBaseUrl,
  normalizeLlmProfile,
  saveLlmProfiles,
  type LlmProfile,
  type LlmProfilesState,
} from '../config'
import { chatCompletion, fetchModels } from '../engine/llm'
import { Icon } from './Icon'
import { ModalFrame } from './ModalFrame'

export function ApiSettings() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="rounded-lg border border-slate-700 bg-slate-900/60 px-3 py-1.5 text-xs text-slate-400 transition hover:text-slate-200"
        title="AI 接入设置(多套配置,随时切换)"
      >
        <Icon name="cog" size={13} className="mr-1.5 inline-block" />
        API
      </button>
      <ApiSettingsModal open={open} onClose={() => setOpen(false)} />
    </>
  )
}

function ApiSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [state, setState] = useState<LlmProfilesState>(() => loadLlmProfiles())
  const [editing, setEditing] = useState<LlmProfile | null>(null)
  const isNew = !!editing && !state.profiles.some((p) => p.id === editing.id)
  // 每次打开都重新读一遍(别处改过配置 / 旧数据迁移后不会显示过期列表)
  useEffect(() => {
    if (open) setState(loadLlmProfiles())
  }, [open])

  /** 关闭时退出编辑态,下次打开回到列表 */
  function close() {
    setEditing(null)
    onClose()
  }

  /** 统一持久化入口:落盘后重新读取,拿到归一化后的 id / 协议 */
  function persist(next: LlmProfilesState) {
    saveLlmProfiles(next)
    setState(loadLlmProfiles())
  }

  /** 启用某一套配置(立即生效,下一回合使用) */
  function activate(id: string) {
    if (state.activeId === id) return
    persist({ ...state, activeId: id })
  }

  /** 删除一套配置(至少保留一套) */
  function remove(p: LlmProfile) {
    if (state.profiles.length <= 1) return
    if (!window.confirm('确定删除配置「' + p.name + '」吗?')) return
    const profiles = state.profiles.filter((x) => x.id !== p.id)
    persist({ profiles, activeId: state.activeId === p.id ? profiles[0].id : state.activeId })
  }

  /** 保存编辑结果:新配置自动设为当前;改当前配置则保持启用 */
  function saveProfile(profile: LlmProfile) {
    const next = normalizeLlmProfile(profile)
    const exists = state.profiles.some((p) => p.id === next.id)
    const profiles = exists ? state.profiles.map((p) => (p.id === next.id ? next : p)) : [...state.profiles, next]
    persist({ profiles, activeId: exists ? state.activeId : next.id })
    setEditing(null)
  }

  return (
    <ModalFrame
      open={open}
      onClose={close}
      cardClass="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900/60 p-6 backdrop-blur-md"
    >
      <div className="mb-4 flex items-start justify-between">
        <div className="flex items-start gap-2">
          {editing && (
            <button
              onClick={() => setEditing(null)}
              className="mt-0.5 rounded px-1 text-slate-500 transition hover:text-slate-300"
              title="返回配置列表"
            >
              ←
            </button>
          )}
          <div>
            <h3 className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
              <Icon name="cog" size={15} />
              {editing ? (isNew ? '添加模型提供商' : '编辑模型提供商') : 'AI 接入'}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {editing ? '只填地址 / Key / 模型,协议自动识别' : '多套配置,随时切换'}
            </p>
          </div>
        </div>
        <button onClick={close} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
          <Icon name="x" size={14} />
        </button>
      </div>

      {editing ? (
        <ProfileEditor
          key={editing.id}
          initial={editing}
          isNew={isNew}
          onCancel={() => setEditing(null)}
          onSave={saveProfile}
        />
      ) : (
        <>
          {state.profiles.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-700 px-3 py-6 text-center text-xs text-slate-500">
              还没有模型配置,点下面「添加模型提供商」开始。
            </div>
          )}
          <div className="space-y-2">
            {state.profiles.map((p) => {
              const active = p.id === state.activeId
              return (
                <div
                  key={p.id}
                  className={
                    'flex items-center gap-1 rounded-xl border px-2.5 py-2 transition ' +
                    (active ? 'border-violet-500/50 bg-violet-500/10' : 'border-slate-700 bg-slate-900/40 hover:border-slate-600')
                  }
                >
                  <button
                    onClick={() => activate(p.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    title={active ? '当前启用' : '点击启用这套配置'}
                  >
                    <span className={'h-2 w-2 shrink-0 rounded-full ' + (active ? 'bg-emerald-400' : 'bg-slate-600')} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-slate-200">{p.name}</span>
                        {active && (
                          <span className="shrink-0 rounded bg-emerald-500/15 px-1 py-0.5 text-[10px] text-emerald-300">
                            使用中
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-slate-500">
                        {p.model || '未填模型'}
                        {p.models.length > 1 ? ' · ' + p.models.length + ' 个模型' : ''} ·{' '}
                        {p.protocol === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容'}
                      </span>
                    </span>
                  </button>
                  <button
                    onClick={() => setEditing({ ...p })}
                    className="shrink-0 rounded-md px-2 py-1 text-xs text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
                  >
                    编辑
                  </button>
                  <button
                    onClick={() => remove(p)}
                    disabled={state.profiles.length <= 1}
                    title={state.profiles.length <= 1 ? '至少保留一套配置' : '删除'}
                    className="shrink-0 rounded-md px-2 py-1 text-xs text-red-400/80 transition hover:bg-red-500/10 hover:text-red-300 disabled:opacity-30"
                  >
                    删除
                  </button>
                </div>
              )
            })}
          </div>

          <button
            onClick={() => setEditing(createLlmProfile())}
            className="mt-3 w-full rounded-xl border border-dashed border-slate-600 py-2.5 text-sm text-slate-400 transition hover:border-violet-500/60 hover:text-violet-300"
          >
            ＋ 添加模型提供商
          </button>
          <p className="mt-3 text-xs leading-relaxed text-slate-400">
            每套配置独立保存地址 / Key / 模型,点一下即可切换;Key 只存本机浏览器 localStorage,经本地代理转发。
          </p>
        </>
      )}
    </ModalFrame>
  )
}

/** 单套配置的编辑表单(测试/拉模型都直接用表单值,不先落盘) */
function ProfileEditor({
  initial,
  isNew,
  onCancel,
  onSave,
}: {
  initial: LlmProfile
  isNew: boolean
  onCancel: () => void
  onSave: (p: LlmProfile) => void
}) {
  const [cfg, setCfg] = useState<LlmProfile>(initial)
  const [showKey, setShowKey] = useState(false)
  const [test, setTest] = useState<{ busy: boolean; ok?: boolean; msg: string }>({ busy: false, msg: '' })
  const [pickerOpen, setPickerOpen] = useState(false)

  const protocol = detectProtocol(cfg.baseUrl, cfg.model)
  const ready = cfg.baseUrl.trim() !== '' && cfg.model.trim() !== ''

  /** 改字段:清掉旧测试结果(协议在渲染时按地址/模型实时算) */
  function update(patch: Partial<LlmProfile>) {
    setCfg((c) => ({ ...c, ...patch }))
    setTest((s) => ({ ...s, ok: undefined, msg: '' }))
  }

  /** 表单 → 归一化配置(测试/拉模型共用,不写 localStorage) */
  function current(): LlmProfile {
    return normalizeLlmProfile({ ...cfg, model: cfg.model.trim() })
  }

  async function runTest() {
    if (!ready) return
    setTest({ busy: true, msg: '连接中…' })
    try {
      const r = await chatCompletion([{ role: 'user', content: '只回复两个字:正常' }], [], { maxTokens: 512 }, {}, current())
      const reply = r.content?.trim()
      setTest({ busy: false, ok: true, msg: '✓ 连接成功' + (reply ? ': ' + reply.slice(0, 30) : '(模型未返回正文)') })
    } catch (e) {
      setTest({ busy: false, ok: false, msg: '✗ ' + (e instanceof Error ? e.message : String(e)) })
    }
  }

  return (
    <div className="space-y-3 text-sm">
      {/* 名称 */}
      <div>
        <label className="mb-1 block text-xs text-slate-500">名称</label>
        <input
          value={cfg.name}
          onChange={(e) => update({ name: e.target.value })}
          spellCheck={false}
          autoComplete="off"
          placeholder="如 猫站 / 公司中转 / 本地模型"
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-slate-200 outline-none focus:border-violet-500"
        />
      </div>

      {/* 接口地址 */}
      <div>
        <label className="mb-1 block text-xs text-slate-500">接口地址</label>
        <input
          value={cfg.baseUrl}
          onChange={(e) => update({ baseUrl: e.target.value })}
          onBlur={() => setCfg((c) => ({ ...c, baseUrl: normalizeBaseUrl(c.baseUrl) }))}
          spellCheck={false}
          autoComplete="off"
          placeholder="https://example.com/v1"
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-slate-200 outline-none focus:border-violet-500"
        />
        <p className="mt-1 text-xs text-slate-500">
          填到 /v1 为止;粘贴完整 URL 会自动截断。协议:{' '}
          <span className="text-slate-400">{protocol === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容'}</span>
        </p>
      </div>

      {/* Key */}
      <div>
        <label className="mb-1 block text-xs text-slate-500">
          API Key{protocol === 'openai' ? '(留空则用本地 .env 的 Key)' : ''}
        </label>
        <div className="flex gap-2">
          <input
            type={showKey ? 'text' : 'password'}
            value={cfg.apiKey}
            onChange={(e) => update({ apiKey: e.target.value })}
            spellCheck={false}
            autoComplete="off"
            placeholder="sk-..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-slate-200 outline-none focus:border-violet-500"
          />
          <button
            onClick={() => setShowKey((v) => !v)}
            className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs text-slate-400 transition hover:text-slate-200"
            title={showKey ? '隐藏 Key' : '显示 Key'}
          >
            {showKey ? '隐藏' : '显示'}
          </button>
        </div>
      </div>

      {/* 模型:可手输,也可点「选择模型」搜索并勾选(DSH 式) */}
      <div>
        <label className="mb-1 block text-xs text-slate-500">模型</label>
        <div className="flex gap-2">
          <input
            value={cfg.model}
            onChange={(e) => update({ model: e.target.value })}
            spellCheck={false}
            autoComplete="off"
            placeholder="模型名(可手输)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-slate-200 outline-none focus:border-violet-500"
          />
          <button
            onClick={() => setPickerOpen(true)}
            disabled={!cfg.baseUrl.trim()}
            className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs text-slate-300 transition hover:border-violet-500 disabled:opacity-40"
            title="搜索并勾选可用模型"
          >
            <Icon name="search" size={12} className="mr-1 inline-block" />
            选择模型
          </button>
        </div>
        {cfg.models.length > 1 && (
          <div className="mt-2 flex items-center gap-2">
            <span className="shrink-0 text-xs text-slate-500">当前使用</span>
            <select
              value={cfg.model}
              onChange={(e) => update({ model: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-1.5 text-xs text-slate-300 outline-none focus:border-violet-500"
            >
              {cfg.models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        )}
        <p className="mt-1 text-xs text-slate-500">
          {cfg.models.length > 1 ? '已启用 ' + cfg.models.length + ' 个模型,可随时切换' : '点「选择模型」可搜索、全选并勾选多个模型'}
        </p>
      </div>

      {/* 状态提示 */}
      <div className={'min-h-6 text-xs ' + (test.ok ? 'text-green-400' : test.ok === false ? 'text-red-400' : 'text-slate-500')}>
        {test.msg}
      </div>

      {/* 操作 */}
      <div className="flex gap-2">
        <button
          onClick={onCancel}
          className="shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2.5 text-slate-400 transition hover:text-slate-200"
        >
          取消
        </button>
        <button
          onClick={() => void runTest()}
          disabled={test.busy || !ready}
          className="flex-1 rounded-lg border border-violet-500/40 bg-violet-500/10 p-2.5 font-semibold text-violet-300 transition hover:bg-violet-500/20 disabled:opacity-50"
        >
          {test.busy ? (
            '测试中...'
          ) : (
            <span className="inline-flex items-center justify-center gap-1.5">
              <Icon name="plug" size={14} />
              测试连接
            </span>
          )}
        </button>
        <button
          onClick={() => onSave(current())}
          disabled={!ready}
          className="flex-1 rounded-lg bg-violet-600 p-2.5 font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
        >
          <Icon name="save" size={14} className="mr-1.5 inline-block" />
          {isNew ? '添加并启用' : '保存'}
        </button>
      </div>
      <p className="text-xs leading-relaxed text-slate-400">
        保存后只有「使用中」的那套配置生效;其余配置保留在列表里,随时点一下切换。
      </p>

      <ModelPicker
        open={pickerOpen}
        profile={cfg}
        onClose={() => setPickerOpen(false)}
        onApply={(models) => {
          update({ models, model: models.includes(cfg.model) ? cfg.model : models[0] })
          setPickerOpen(false)
        }}
      />
    </div>
  )
}

/** 模型选择弹窗:搜索 + 勾选(DSH 式),勾选结果即该配置的模型列表 */
function ModelPicker({
  open,
  profile,
  onClose,
  onApply,
}: {
  open: boolean
  profile: LlmProfile
  onClose: () => void
  onApply: (models: string[]) => void
}) {
  const [list, setList] = useState<string[]>([])
  const [selected, setSelected] = useState<string[]>(profile.models)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const loadedKeyRef = useRef('')

  /** 从当前接口拉模型列表(失败保留旧列表,只提示错误) */
  async function refresh() {
    if (busy) return
    setBusy(true)
    setMsg('拉取中…')
    try {
      const models = await fetchModels(normalizeLlmProfile(profile))
      setList(models)
      setMsg(models.length ? '共 ' + models.length + ' 个模型' : '接口未返回模型列表,可直接手输模型名')
    } catch (e) {
      setMsg('✗ ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }

  // 每次打开 / 地址或 Key 变化时自动拉一次;其余时候用「更新列表」手动刷新
  useEffect(() => {
    if (!open) return
    setSelected(profile.models)
    setQuery('')
    const key = profile.baseUrl + '|' + profile.apiKey + '|' + profile.protocol
    if (loadedKeyRef.current !== key) {
      loadedKeyRef.current = key
      void refresh()
    }
  }, [open, profile.baseUrl, profile.apiKey, profile.protocol, profile.models])

  const keyword = query.trim().toLowerCase()
  const filtered = keyword ? list.filter((m) => m.toLowerCase().includes(keyword)) : list
  const allSelected = filtered.length > 0 && filtered.every((m) => selected.includes(m))

  function toggle(model: string) {
    setSelected((s) => (s.includes(model) ? s.filter((x) => x !== model) : [...s, model]))
  }

  function toggleAll() {
    setSelected((s) => {
      const everyVisibleSelected = filtered.length > 0 && filtered.every((m) => s.includes(m))
      return everyVisibleSelected ? s.filter((m) => !filtered.includes(m)) : [...new Set([...s, ...filtered])]
    })
  }

  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      zClass="z-[60]"
      cardClass="w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
    >
      <div className="mb-3 flex items-start justify-between">
        <div>
          <h3 className="font-semibold text-slate-200">选择模型</h3>
          <p className="mt-1 text-xs text-slate-500">勾选的模型会加入当前配置;可搜索、全选。</p>
        </div>
        <button onClick={onClose} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
          <Icon name="x" size={14} />
        </button>
      </div>

      <div className="flex gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索模型"
          spellCheck={false}
          autoComplete="off"
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200 outline-none focus:border-violet-500"
        />
        <button
          onClick={toggleAll}
          disabled={filtered.length === 0}
          className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs text-slate-300 transition hover:border-violet-500 disabled:opacity-40"
        >
          {allSelected ? '取消全选' : '全选'}
        </button>
      </div>

      <div className="mt-2 max-h-72 space-y-0.5 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-1">
        {filtered.map((model) => (
          <label
            key={model}
            className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs transition hover:bg-slate-800/70"
          >
            <input
              type="checkbox"
              checked={selected.includes(model)}
              onChange={() => toggle(model)}
              className="h-3.5 w-3.5 accent-violet-500"
            />
            <span className="truncate font-mono text-slate-300">{model}</span>
          </label>
        ))}
        {filtered.length === 0 && (
          <div className="px-2 py-8 text-center text-xs text-slate-500">
            {busy ? '拉取中…' : list.length === 0 ? '暂无模型,点「更新列表」从接口拉取' : '没有匹配的模型'}
          </div>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500">
        <span className={msg.startsWith('✗') ? 'truncate text-red-400' : 'truncate'}>{msg}</span>
        <span className="shrink-0">已选 {selected.length} 个</span>
      </div>

      <div className="mt-3 flex gap-2">
        <button
          onClick={onClose}
          className="shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm text-slate-400 transition hover:text-slate-200"
        >
          取消
        </button>
        <button
          onClick={() => void refresh()}
          disabled={busy}
          className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm text-slate-300 transition hover:border-violet-500 disabled:opacity-50"
        >
          {busy ? '更新中…' : '更新列表'}
        </button>
        <button
          onClick={() => {
            if (selected.length > 0) onApply(selected)
          }}
          disabled={selected.length === 0}
          className="flex-1 rounded-lg bg-violet-600 p-2.5 font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
        >
          应用
        </button>
      </div>
    </ModalFrame>
  )
}
