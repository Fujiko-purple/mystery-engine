/**
 * API 设置面板(前端实时切换 LLM 提供商)
 * 支持:DeepSeek/GPT/Kimi/智谱/通义/Claude,自定义 baseUrl 与模型名。
 * 配置存 localStorage,即时生效;提供「测试连接」验证。
 */

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { getLlmConfig, saveLlmConfig, PROVIDERS, type LlmConfig } from '../config'
import { chatCompletion, fetchModels } from '../engine/llm'
import { Icon } from './Icon'

export function ApiSettings() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-400 transition hover:text-slate-200"
        title="切换 AI 提供商"
      >
        <Icon name="cog" size={13} className="mr-1.5 inline-block" />
        API
      </button>
      {open && <ApiSettingsModal onClose={() => setOpen(false)} />}
    </>
  )
}

function ApiSettingsModal({ onClose }: { onClose: () => void }) {
  const [cfg, setCfg] = useState<LlmConfig>(() => getLlmConfig())
  const [testState, setTestState] = useState<{ busy: boolean; ok?: boolean; msg: string }>({ busy: false, msg: '' })
  const [models, setModels] = useState<string[]>([])
  const [modelsMsg, setModelsMsg] = useState('')

  // 切换提供商时自动填充默认 baseUrl/model,并清空已拉取的模型列表
  function changeProvider(id: string) {
    const p = PROVIDERS.find((x) => x.id === id)
    setCfg((c) => ({
      ...c,
      provider: id,
      baseUrl: p?.baseUrl ?? c.baseUrl,
      model: p?.model ?? c.model,
    }))
    setModels([])
    setModelsMsg('')
  }

  /** 拉取该 API 的可用模型列表 */
  async function loadModels() {
    saveLlmConfig(cfg)
    setModelsMsg('拉取中...')
    try {
      const list = await fetchModels()
      setModels(list)
      setModelsMsg(list.length ? `✓ 获取到 ${list.length} 个模型(点击建议可直接填入)` : '✓ 已连接,但未返回模型列表')
    } catch (e) {
      setModelsMsg(`✗ 获取失败:${e instanceof Error ? e.message : String(e)}`)
    }
  }

  function save() {
    saveLlmConfig(cfg)
    setTestState({ busy: false, msg: '✓ 已保存,立即生效' })
  }

  /** 发送最小请求验证连通性 */
  async function test() {
    saveLlmConfig(cfg)
    setTestState({ busy: true, msg: '测试中...' })
    try {
      const r = await chatCompletion([{ role: 'user', content: '只回复两个字:正常' }], [], { maxTokens: 10 })
      setTestState({ busy: false, ok: true, msg: `✓ 连接成功,模型回复:${r.content?.slice(0, 30) ?? '(空)'}` })
      // 连接成功 → 顺带拉取模型列表
      void loadModels()
    } catch (e) {
      setTestState({ busy: false, ok: false, msg: `✗ 连接失败:${e instanceof Error ? e.message : String(e)}` })
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
            <Icon name="cog" size={15} />
            AI 接入设置
          </h3>
          <button onClick={onClose} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="space-y-3 text-sm">
          {/* 提供商 */}
          <div>
            <label className="mb-1 block text-xs text-slate-500">提供商</label>
            <select
              value={cfg.provider}
              onChange={(e) => changeProvider(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-slate-200 outline-none focus:border-violet-500"
            >
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}({p.note})
                </option>
              ))}
            </select>
          </div>

          {/* 模型:可手输,也可从 API 拉取列表点选 */}
          <div>
            <label className="mb-1 block text-xs text-slate-500">模型名</label>
            <div className="flex gap-2">
              <input
                list="model-suggestions"
                value={cfg.model}
                onChange={(e) => setCfg({ ...cfg, model: e.target.value })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-slate-200 outline-none focus:border-violet-500"
                placeholder="可手输,或点右侧按钮从 API 获取"
              />
              <button
                onClick={() => void loadModels()}
                className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs text-slate-300 transition hover:border-violet-500"
                title="从当前 API 获取可用模型列表"
              >
                <Icon name="refresh" size={12} className="mr-1 inline-block" />
                获取
              </button>
            </div>
            {models.length > 0 && (
              <datalist id="model-suggestions">
                {models.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            )}
            {models.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {models.map((m) => (
                  <button
                    key={m}
                    onClick={() => setCfg({ ...cfg, model: m })}
                    className={`rounded px-2 py-0.5 text-xs transition ${
                      cfg.model === m ? 'bg-violet-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
            {modelsMsg && <div className={`mt-1 text-xs ${modelsMsg.startsWith('✗') ? 'text-red-400' : 'text-slate-500'}`}>{modelsMsg}</div>}
          </div>

          {/* Key */}
          <div>
            <label className="mb-1 block text-xs text-slate-500">
              API Key(DeepSeek 留空则用本地 .env 默认 Key)
            </label>
            <input
              type="password"
              value={cfg.apiKey}
              onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-slate-200 outline-none focus:border-violet-500"
              placeholder="sk-..."
            />
          </div>

          {/* baseUrl */}
          <div>
            <label className="mb-1 block text-xs text-slate-500">API 基础地址</label>
            <input
              value={cfg.baseUrl}
              onChange={(e) => setCfg({ ...cfg, baseUrl: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-slate-200 outline-none focus:border-violet-500"
            />
          </div>

          {/* 状态提示 */}
          <div className={`min-h-6 text-xs ${testState.ok ? 'text-green-400' : testState.ok === false ? 'text-red-400' : 'text-slate-500'}`}>
            {testState.msg}
          </div>

          {/* 操作 */}
          <div className="flex gap-2">
            <button
              onClick={() => void test()}
              disabled={testState.busy}
              className="flex-1 rounded-lg border border-violet-500/40 bg-violet-500/10 p-2.5 font-semibold text-violet-300 transition hover:bg-violet-500/20 disabled:opacity-50"
            >
              {testState.busy ? (
                '测试中...'
              ) : (
                <span className="inline-flex items-center justify-center gap-1.5">
                  <Icon name="plug" size={14} />
                  测试连接
                </span>
              )}
            </button>
            <button
              onClick={save}
              className="flex-1 rounded-lg bg-violet-600 p-2.5 font-semibold text-white transition hover:bg-violet-500"
            >
              <Icon name="save" size={14} className="mr-1.5 inline-block" />
              保存
            </button>
          </div>
          <p className="text-xs leading-relaxed text-slate-600">
            Key 仅保存在本机浏览器 localStorage,通过本地代理转发,不会上传任何服务器。
          </p>
        </div>
      </div>
    </div>,
    document.body,
  )
}
