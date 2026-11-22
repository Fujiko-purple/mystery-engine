/**
 * 顶部模型切换器：只负责选择「档案 + 模型」，下一回合生效。
 * 从旧 src/ui/ModelSwitcher.tsx 移植，改用 config + busy prop，不依赖旧 store。
 */

import { useEffect, useState } from 'react'
import { isProfileEnabled, loadLlmProfiles, selectLlmModel, type LlmModel, type LlmProfilesState } from '../../config'
import { Icon } from '../../ui/Icon'
import { ModalFrame } from '../../ui/ModalFrame'

export function ModelSwitcher({ busy = false }: { busy?: boolean }) {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<LlmProfilesState>(() => loadLlmProfiles())

  // 配置被 API 面板修改 / 其他标签页修改时同步
  useEffect(() => {
    const reload = () => setState(loadLlmProfiles())
    window.addEventListener('llm-profiles-changed', reload)
    window.addEventListener('storage', reload)
    return () => {
      window.removeEventListener('llm-profiles-changed', reload)
      window.removeEventListener('storage', reload)
    }
  }, [])

  const selectedProfile = state.selection ? state.profiles.find((profile) => profile.id === state.selection?.profileId) : undefined
  const selectedModel = selectedProfile?.models.find((model) => model.id === state.selection?.model)
  const currentLabel = selectedModel ? selectedModel.label || selectedModel.id : '选择模型'

  function choose(profileId: string, model: LlmModel) {
    selectLlmModel(profileId, model.id)
    setOpen(false)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={busy}
        className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200 disabled:opacity-50 sm:px-3"
        title={busy ? 'AI 思考中,本回合结束后可切换' : '选择模型(之后新发起的操作生效)'}
      >
        <Icon name="brain" size={14} className="inline-block sm:mr-1.5" />
        <span className="hidden max-w-[5rem] truncate align-middle sm:inline sm:max-w-[9rem]">{currentLabel}</span>
      </button>

      <ModalFrame
        open={open}
        onClose={() => setOpen(false)}
        zClass="z-[60]"
        cardClass="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5"
      >
        <div className="mb-3 flex items-start justify-between">
          <div>
            <h3 className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
              <Icon name="brain" size={15} />
              选择模型
            </h3>
            <p className="mt-1 text-xs text-slate-500">选择后对之后新发起的操作生效；正在生成的内容（包括在后台跑的其它分支）继续用开始时的模型。</p>
          </div>
          <button type="button" onClick={() => setOpen(false)} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
            <Icon name="x" size={14} />
          </button>
        </div>

        {state.profiles.filter((profile) => isProfileEnabled(profile)).length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-700 px-3 py-6 text-center text-xs text-slate-500">
            {state.profiles.length === 0 ? '还没有模型配置,先点顶部「API」添加。' : '所有模型站点都已停用，先到「API」面板启用。'}
          </div>
        )}

        <div className="space-y-4">
          {state.profiles.filter((profile) => isProfileEnabled(profile)).map((profile) => {
            const profileSelected = profile.id === state.selection?.profileId
            const visibleModels = profile.models.filter((model) => model.enabled !== false)
            return (
              <div key={profile.id}>
                <div className="mb-1.5 flex items-center gap-2 text-xs">
                  <span className={'h-1.5 w-1.5 shrink-0 rounded-full ' + (profileSelected ? 'bg-emerald-400' : 'bg-slate-600')} />
                  <span className="min-w-0 truncate font-medium text-slate-300">{profile.name || '未命名配置'}</span>
                  {profileSelected && (
                    <span className="shrink-0 rounded bg-emerald-500/15 px-1 py-0.5 text-[10px] text-emerald-300">使用中</span>
                  )}
                  <span className="ml-auto min-w-0 truncate text-slate-600">{profile.baseUrl.replace(/^https?:\/\//, '')}</span>
                </div>
                {visibleModels.length === 0 ? (
                  <div className="rounded-lg border border-slate-800 px-2.5 py-2 text-xs text-slate-600">
                    {profile.models.length === 0 ? '未配置模型' : '该配置没有启用的模型'}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {visibleModels.map((model) => {
                      const selected = profileSelected && state.selection?.model === model.id
                      return (
                        <button
                          key={model.id}
                          type="button"
                          onClick={() => choose(profile.id, model)}
                          className={
                            'flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition ' +
                            (selected
                              ? 'border-violet-500/60 bg-violet-500/10 text-violet-200'
                              : 'border-slate-700/60 bg-slate-950/40 text-slate-300 hover:border-slate-600 hover:text-slate-100')
                          }
                        >
                          <span className="min-w-0">
                            <span className="block truncate">{model.label || model.id}</span>
                            {model.label && <span className="mt-0.5 block truncate font-mono text-[10px] text-slate-500">{model.id}</span>}
                          </span>
                          {selected && <span className="shrink-0 text-violet-300">✓</span>}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          要增删模型、改名、临时停用或修改地址 / Key,用顶部「API」面板。停用的模型不会出现在这里。
        </p>
      </ModalFrame>
    </>
  )
}
