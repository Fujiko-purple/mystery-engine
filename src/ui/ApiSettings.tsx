/**
 * AI 接入设置:多套「模型接入」档案;每套档案维护自己的模型目录。
 * 模型目录支持:获取可用模型(搜索/全选)、手动添加、改名(显示名称)、删除、拖拽排序。
 * 游玩时用顶部「模型」切换器选择具体模型;这里不保存「当前模型」。
 */

import { useEffect, useRef, useState } from 'react'
import {
  apiKeyIssue,
  cleanModelMaxTokens,
  cleanModelTemperature,
  createLlmProfile,
  loadLlmProfiles,
  mergePickedModels,
  modelProtocolOf,
  normalizeBaseUrl,
  normalizeLlmProfile,
  saveLlmProfiles,
  selectLlmModel,
  isModelEnabled,
  isProfileEnabled,
  setLlmProfileEnabled,
  type LlmModel,
  type LlmProfile,
  type LlmProfilesState,
  type LlmProtocol,
} from '../config'
import { chatCompletion, fetchModelCatalog, type ModelInfo } from '../game/runtime/llm-http'
import { Icon } from './Icon'
import { ModalFrame } from './ModalFrame'
import { useUnsavedChange } from './unsaved-changes'

const PROTOCOL_LABEL: Record<LlmProtocol, string> = { openai: 'OpenAI 兼容', anthropic: 'Anthropic' }

/** 站点卡片 / 编辑器里的协议说明：协议按模型判定，同一站点里可以混用。 */
function protocolSummary(profile: Pick<LlmProfile, 'baseUrl' | 'models'>): string {
  const models = profile.models.filter((model) => model.id.trim())
  if (models.length === 0) return /anthropic/i.test(profile.baseUrl) ? PROTOCOL_LABEL.anthropic : PROTOCOL_LABEL.openai
  const used = [...new Set(models.map((model) => modelProtocolOf(profile, model.id)))]
  return used.length === 1 ? PROTOCOL_LABEL[used[0]] : '按模型：' + used.map((item) => PROTOCOL_LABEL[item]).join(' + ')
}

export function ApiSettings() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-400 transition hover:text-slate-200"
        title="AI 接入设置(多套配置,随时切换)"
      >
        <Icon name="cog" size={13} className="mr-1.5 inline-block" />
        API
      </button>
      <ApiSettingsModal open={open} onClose={() => setOpen(false)} />
    </>
  )
}

export function ApiSettingsPanel({ onClose }: { onClose?: () => void }) {
  const [state, setState] = useState<LlmProfilesState>(() => loadLlmProfiles())
  const [editing, setEditing] = useState<LlmProfile | null>(null)
  const isNew = !!editing && !state.profiles.some((p) => p.id === editing.id)

  // 挂载时重新读一遍(别处改过配置 / 旧数据迁移后不会显示过期列表)
  useEffect(() => {
    setState(loadLlmProfiles())
  }, [])

  /** 关闭时退出编辑态(嵌入设置页时没有关闭按钮) */
  function close() {
    setEditing(null)
    onClose?.()
  }

  /** 统一持久化入口:落盘后重新读取(拿到归一化后的 id / 协议 / selection) */
  function persist(next: LlmProfilesState) {
    saveLlmProfiles(next)
    setState(loadLlmProfiles())
  }

  /** 删除一套配置(若正被游玩使用,选择一并清空) */
  function remove(p: LlmProfile) {
    if (!window.confirm('确定删除配置「' + (p.name || '未命名') + '」吗?')) return
    const profiles = state.profiles.filter((x) => x.id !== p.id)
    persist({ profiles, selection: state.selection?.profileId === p.id ? null : state.selection })
  }

  /** 保存编辑结果:只改档案;当前游玩选择若失效则清空,不自动选模型 */
  function saveProfile(profile: LlmProfile) {
    const next = normalizeLlmProfile(profile)
    const exists = state.profiles.some((p) => p.id === next.id)
    const profiles = exists ? state.profiles.map((p) => (p.id === next.id ? next : p)) : [...state.profiles, next]
    let selection = state.selection
    if (selection?.profileId === next.id && !next.models.some((m) => m.id === selection?.model)) selection = null
    persist({ profiles, selection })
    setEditing(null)
  }

  return (
    <>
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
              {editing ? '地址 / Key / 模型目录;游玩时再选具体模型' : '多套配置,随时切换；点击卡片直接编辑'}
            </p>
          </div>
        </div>
        {onClose && (
          <button onClick={close} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
            <Icon name="x" size={14} />
          </button>
        )}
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
              const selected = state.selection?.profileId === p.id
              const profileEnabled = isProfileEnabled(p)
              const enabledModels = p.models.filter((m) => isModelEnabled(m))
              const selectedModel = selected
                ? p.models.find((m) => m.id === state.selection?.model)?.label || state.selection?.model
                : ''
              return (
                <div
                  key={p.id}
                  onClick={() => setEditing({ ...p })}
                  title="点击编辑这套模型接入"
                  className={
                    'flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-2 transition ' +
                    (!profileEnabled ? 'border-slate-800 bg-slate-950/60 opacity-70' : selected ? 'border-violet-500/50 bg-violet-500/10' : 'border-slate-700 bg-slate-900/40 hover:border-slate-600')
                  }
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className={'h-2 w-2 shrink-0 rounded-full ' + (selected ? 'bg-emerald-400' : 'bg-slate-600')} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Icon name="cloud" size={13} className="shrink-0 text-slate-500" />
                        <span className="truncate font-medium text-slate-200">{p.name || '未命名配置'}</span>
                        {selected && profileEnabled && (
                          <span className="shrink-0 rounded bg-emerald-500/15 px-1 py-0.5 text-[10px] text-emerald-300">
                            使用中
                          </span>
                        )}
                        {!profileEnabled && (
                          <span className="shrink-0 rounded bg-slate-700/50 px-1 py-0.5 text-[10px] text-slate-400">
                            已停用
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-slate-500">
                        {enabledModels.length === p.models.length
                          ? p.models.length + ' 个模型'
                          : enabledModels.length + ' / ' + p.models.length + ' 个模型启用'} · {protocolSummary(p)}
                        {selected && selectedModel ? ' · ' + selectedModel : ''}
                      </div>
                      {profileEnabled && enabledModels.length > 0 && (
                        <select
                          value={selected ? state.selection?.model ?? '' : ''}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(e) => {
                            if (!e.target.value) return
                            selectLlmModel(p.id, e.target.value)
                            setState(loadLlmProfiles())
                          }}
                          className="mt-1 max-w-full rounded-md border border-slate-700 bg-slate-950 px-1.5 py-1 text-[10px] text-slate-400 outline-none"
                          title="直接切换这套配置的模型"
                        >
                          <option value="">切换模型…</option>
                          {enabledModels.map((m) => (
                            <option key={m.id} value={m.id}>{m.label || m.id}</option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={(event) => { event.stopPropagation(); setState(setLlmProfileEnabled(p.id, !profileEnabled)) }}
                    className={'shrink-0 rounded-md px-2 py-1 text-xs transition ' + (profileEnabled ? 'text-amber-300 hover:bg-amber-500/10' : 'text-emerald-300 hover:bg-emerald-500/10')}
                  >
                    {profileEnabled ? '停用' : '启用'}
                  </button>
                  <button
                    onClick={(event) => { event.stopPropagation(); setEditing({ ...p }) }}
                    className="shrink-0 rounded-md px-2 py-1 text-xs text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
                  >
                    编辑
                  </button>
                  <button
                    onClick={(event) => { event.stopPropagation(); remove(p) }}
                    title="删除配置"
                    className="shrink-0 rounded-md px-2 py-1 text-xs text-red-400 transition hover:bg-red-500/10 hover:text-red-300"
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
            每套配置独立保存地址 / Key / 模型目录;游玩时用顶部「模型」按钮选择具体模型。
          </p>
        </>
      )}
    </>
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
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  /** 哪一行模型展开了「参数」（协议 / 温度 / 输出上限） */
  const [paramsOpen, setParamsOpen] = useState<number | null>(null)
  // 改了没保存：设置弹窗关窗 / 切页签前会先确认（以前静默丢掉）
  const dirty = JSON.stringify(cfg) !== JSON.stringify(initial)
  useUnsavedChange('settings-api-profile', dirty, '模型提供商「' + (cfg.name || initial.name || '未命名') + '」')

  // 协议按模型判定（不再只看第一个模型）；这里只做说明
  const protocolText = protocolSummary(cfg)
  const anthropicSite = /anthropic/i.test(cfg.baseUrl)
  const keyProblem = apiKeyIssue(cfg.apiKey)
  const ready = cfg.baseUrl.trim() !== ''
  const testModel = cfg.models.find((m) => m.id.trim() && isModelEnabled(m))?.id ?? ''

  /** 改字段:清掉旧测试结果 */
  function update(patch: Partial<LlmProfile>) {
    setCfg((c) => ({ ...c, ...patch }))
    setTest((s) => ({ ...s, ok: undefined, msg: '' }))
  }

  /** 改模型目录中的一项 */
  function updateModel(index: number, patch: Partial<LlmModel>) {
    setCfg((c) => ({ ...c, models: c.models.map((m, i) => (i === index ? { ...m, ...patch } : m)) }))
  }

  function addModel() {
    setCfg((c) => ({ ...c, models: [...c.models, { id: '' }] }))
  }

  function removeModel(index: number) {
    setCfg((c) => ({ ...c, models: c.models.filter((_, i) => i !== index) }))
  }

  /** 拖拽排序(只拖左侧 ≡ 手柄) */
  function moveModel(from: number, to: number) {
    if (from === to) return
    setCfg((c) => {
      const models = [...c.models]
      const [item] = models.splice(from, 1)
      models.splice(to, 0, item)
      return { ...c, models }
    })
  }

  /** 表单 → 归一化配置(测试/保存共用,不写 localStorage) */
  function current(): LlmProfile {
    return normalizeLlmProfile(cfg)
  }

  async function runTest() {
    if (!ready || !testModel) return
    setTest({ busy: true, msg: '连接中…' })
    try {
      const profile = current()
      // 不传 maxTokens：推理模型（o / gpt-5 系列）不认 max_tokens，测试连接只用和正式游玩一样的参数
      const r = await chatCompletion(
        [{ role: 'user', content: '只回复两个字:正常' }],
        [],
        { silent: true },
        {},
        { ...profile, model: testModel },
      )
      const reply = r.content?.trim()
      setTest({ busy: false, ok: true, msg: '✓ 连接成功（' + testModel + '）' + (reply ? ': ' + reply.slice(0, 30) : '（模型未返回正文）') })
    } catch (e) {
      setTest({ busy: false, ok: false, msg: '✗ ' + (e instanceof Error ? e.message : String(e)) })
    }
  }

  /**
   * 选择模型弹窗应用：合并进目录，不替换。
   * 原有模型保持顺序与本地设置；只删「列表里有、被取消勾选」的；列表里没有的（手动添加 / 列表不全）一律保留。
   */
  function applyPicked(selected: string[], listed: ModelInfo[]) {
    update({ models: mergePickedModels(cfg.models, selected, listed) })
    setPickerOpen(false)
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
          填到 /v1 为止;粘贴完整 URL 会自动截断；本机 / 局域网地址不写协议时按 http 处理。协议:{' '}
          <span className="text-slate-400">{protocolText}</span>
          <span className="text-slate-600">（按模型自动识别：claude-* 走 Anthropic；可在模型的「参数」里改）</span>
        </p>
      </div>

      {/* Key */}
      <div>
        <label className="mb-1 block text-xs text-slate-500">
          API Key{anthropicSite ? '' : '(留空则默认端点用本地 .env 的 Key)'}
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
        {keyProblem ? (
          <p className="mt-1 text-xs text-amber-300">{keyProblem}</p>
        ) : (
          <p className="mt-1 text-xs text-slate-600">保存时会自动去掉首尾空格、换行、看不见的零宽字符和开头的「Bearer 」。</p>
        )}
      </div>

      {/* 模型目录 */}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <label className="text-xs text-slate-500">模型目录</label>
          <div className="flex items-center gap-3 text-xs">
            <button
              onClick={() => setPickerOpen(true)}
              disabled={!ready}
              className="text-violet-300 transition hover:text-violet-200 disabled:opacity-40"
            >
              获取可用模型
            </button>
            <button onClick={addModel} className="text-slate-400 transition hover:text-slate-200">
              ＋ 添加模型
            </button>
          </div>
        </div>

        {cfg.models.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 px-3 py-4 text-center text-xs text-slate-500">
            还没有模型,点「获取可用模型」或「添加模型」
          </div>
        ) : (
          <div className="space-y-1.5">
            {cfg.models.map((m, i) => (
              <div key={i}>
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragFrom !== null) moveModel(dragFrom, i)
                  setDragFrom(null)
                }}
                className={'flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/60 p-1.5' + (isModelEnabled(m) ? '' : ' opacity-50')}
              >
                <span
                  draggable
                  onDragStart={() => setDragFrom(i)}
                  onDragEnd={() => setDragFrom(null)}
                  className="cursor-grab select-none px-0.5 text-slate-600"
                  title="拖拽排序"
                >
                  ≡
                </span>
                <input
                  value={m.id}
                  onChange={(e) => updateModel(i, { id: e.target.value })}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="模型 ID"
                  className="min-w-0 flex-1 rounded-md border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-300 outline-none focus:border-violet-500"
                />
                <input
                  value={m.label ?? ''}
                  onChange={(e) => updateModel(i, { label: e.target.value })}
                  placeholder="显示名称(可选)"
                  className="min-w-0 flex-1 rounded-md border border-slate-800 bg-slate-950 px-2 py-1 text-xs text-slate-300 outline-none focus:border-violet-500"
                />
                <button
                  type="button"
                  onClick={() => setParamsOpen((open) => (open === i ? null : i))}
                  title="这个模型的协议 / 温度 / 输出上限（都可以留空用默认）"
                  className={'shrink-0 rounded-md border px-1.5 py-1 text-[10px] transition ' + (m.protocol || m.temperature !== undefined || m.maxTokens !== undefined ? 'border-violet-500/40 text-violet-300' : 'border-slate-700 text-slate-400 hover:text-slate-200')}
                >
                  参数
                </button>
                <button
                  type="button"
                  onClick={() => updateModel(i, { enabled: isModelEnabled(m) ? false : undefined })}
                  title={isModelEnabled(m) ? '临时停用该模型' : '重新启用该模型'}
                  className={'shrink-0 rounded-md border px-1.5 py-1 text-[10px] transition ' + (isModelEnabled(m) ? 'border-slate-700 text-slate-400 hover:border-amber-500/50 hover:text-amber-300' : 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10')}
                >
                  {isModelEnabled(m) ? '停用' : '启用'}
                </button>
                <button
                  onClick={() => removeModel(i)}
                  title="删除模型"
                  className="shrink-0 rounded-md p-1 text-slate-500 transition hover:bg-red-500/10 hover:text-red-300"
                >
                  <Icon name="trash" size={13} />
                </button>
              </div>
              {paramsOpen === i && (
                <div className="mt-1 space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/40 p-2 text-[11px] text-slate-400">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1">
                      协议
                      <select
                        value={m.protocol ?? ''}
                        onChange={(e) => {
                          const value = e.target.value
                          updateModel(i, { protocol: value === 'openai' || value === 'anthropic' ? value : undefined })
                        }}
                        className="rounded-md border border-slate-800 bg-slate-950 px-1.5 py-1 text-[11px] text-slate-300 outline-none focus:border-violet-500"
                      >
                        <option value="">{'自动（' + PROTOCOL_LABEL[modelProtocolOf({ baseUrl: cfg.baseUrl, models: [] }, m.id)] + '）'}</option>
                        <option value="openai">OpenAI 兼容</option>
                        <option value="anthropic">Anthropic</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-1">
                      温度
                      <input
                        key={'temperature-' + i + '-' + m.id}
                        type="number"
                        step="0.1"
                        min={0}
                        max={2}
                        defaultValue={m.temperature ?? ''}
                        onBlur={(e) => updateModel(i, { temperature: cleanModelTemperature(e.target.value) })}
                        placeholder="默认"
                        className="w-16 rounded-md border border-slate-800 bg-slate-950 px-1.5 py-1 text-[11px] text-slate-300 outline-none focus:border-violet-500"
                      />
                    </label>
                    <label className="flex items-center gap-1">
                      输出上限
                      <input
                        key={'max-tokens-' + i + '-' + m.id}
                        type="number"
                        step="1"
                        min={1}
                        defaultValue={m.maxTokens ?? ''}
                        onBlur={(e) => updateModel(i, { maxTokens: cleanModelMaxTokens(e.target.value) })}
                        placeholder="默认"
                        className="w-24 rounded-md border border-slate-800 bg-slate-950 px-1.5 py-1 text-[11px] text-slate-300 outline-none focus:border-violet-500"
                      />
                      <span className="text-slate-600">token</span>
                    </label>
                  </div>
                  <p className="leading-relaxed text-slate-600">
                    都可以留空。温度留空：o / gpt-5 系列不发送（它们只接受默认值），其余用 0.7。
                    输出上限留空：OpenAI 兼容协议不发送，用服务商默认值（DeepSeek 等默认只有几千 token，生成真相时可能被截断，被截断时在这里调大）；
                    Anthropic 协议必须发送，取该型号允许的最大值。
                  </p>
                </div>
              )}
              </div>
            ))}
          </div>
        )}
        <p className="mt-1 text-xs text-slate-500">模型 ID 发给 API;显示名称只影响界面。停用的模型不会出现在顶部「选择模型」和模型路由里，但不会删除配置。</p>
        {cfg.models.length > 0 && !testModel && <p className="mt-1 text-xs text-amber-300">当前没有启用的模型；测试连接需要至少启用一个模型。</p>}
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
          disabled={test.busy || !ready || !testModel}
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
        模型目录保存后,游玩时用顶部「模型」按钮选择具体模型;这里不保存「当前模型」。
      </p>

      <ModelPicker
        open={pickerOpen}
        profile={cfg}
        onClose={() => setPickerOpen(false)}
        onApply={applyPicked}
      />
    </div>
  )
}

/** 模型选择弹窗:搜索 + 勾选(DSH 式),勾选的 id 即模型目录 */
function ModelPicker({
  open,
  profile,
  onClose,
  onApply,
}: {
  open: boolean
  profile: LlmProfile
  onClose: () => void
  /** 勾选结果 + 拉到的列表；由调用方合并进目录（不替换） */
  onApply: (selected: string[], listed: ModelInfo[]) => void
}) {
  const [list, setList] = useState<ModelInfo[]>([])
  const [selected, setSelected] = useState<string[]>(profile.models.map((m) => m.id))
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
      const models = await fetchModelCatalog(normalizeLlmProfile(profile))
      setList(models)
      setMsg(models.length ? '共 ' + models.length + ' 个模型' : '接口未返回模型列表,可直接手输模型 ID')
    } catch (e) {
      setMsg('✗ ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }

  // 每次打开 / 地址或 Key 变化时自动拉一次;其余时候用「更新列表」手动刷新
  useEffect(() => {
    if (!open) return
    setSelected(profile.models.map((m) => m.id))
    setQuery('')
    const key = profile.baseUrl + '|' + profile.apiKey + '|' + profile.protocol
    if (loadedKeyRef.current !== key) {
      loadedKeyRef.current = key
      void refresh()
    }
  }, [open, profile.baseUrl, profile.apiKey, profile.protocol, profile.models])

  const keyword = query.trim().toLowerCase()
  const filtered = keyword ? list.filter((m) => m.id.toLowerCase().includes(keyword)) : list
  const allSelected = filtered.length > 0 && filtered.every((m) => selected.includes(m.id))

  function toggle(model: string) {
    setSelected((s) => (s.includes(model) ? s.filter((x) => x !== model) : [...s, model]))
  }

  function toggleAll() {
    setSelected((s) => {
      const everyVisibleSelected = filtered.length > 0 && filtered.every((m) => s.includes(m.id))
      return everyVisibleSelected ? s.filter((m) => !filtered.some((item) => item.id === m)) : [...new Set([...s, ...filtered.map((item) => item.id)])]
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
          <p className="mt-1 text-xs text-slate-500">勾选的模型会加入模型目录;可搜索、全选。</p>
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
          autoFocus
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
            key={model.id}
            className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs transition hover:bg-slate-800/70"
          >
            <input
              type="checkbox"
              checked={selected.includes(model.id)}
              onChange={() => toggle(model.id)}
              className="h-3.5 w-3.5 accent-violet-500"
            />
            <span className="truncate font-mono text-slate-300">{model.id}</span>
            {model.contextWindow ? <span className="shrink-0 text-[9px] text-slate-600">{Math.round(model.contextWindow / 1000)}k</span> : null}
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
      <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
        {list.length === 0
          ? '列表为空（拉取失败或接口没有返回）：「应用」不会改动模型目录，可以在目录里手动添加模型 ID。'
          : '应用时合并进目录：只移除你在列表里取消勾选的模型；列表里没有的（手动添加的）保留，原有顺序不变。'}
      </p>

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
            if (list.length > 0) onApply(selected, list)
          }}
          disabled={list.length === 0 || busy}
          className="flex-1 rounded-lg bg-violet-600 p-2.5 font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
        >
          应用
        </button>
      </div>
    </ModalFrame>
  )
}

export function ApiSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      cardClass="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6"
    >
      <ApiSettingsPanel onClose={onClose} />
    </ModalFrame>
  )
}
