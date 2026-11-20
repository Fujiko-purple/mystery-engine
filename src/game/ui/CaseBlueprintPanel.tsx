import { caseTypeLabel } from './case-meta'
import { useMemo } from 'react'
import { useGameStore } from '../store'
import type { CaseBlueprint } from '../domain/blueprint'

/**
 * 案件预生成真相（蓝图）阅读器：展示清理/校验后的结构化内容，
 * 数据就是 truth_generate 落盘的那份蓝图，不再二次加工。
 */
export function CaseBlueprintPanel({ caseId }: { caseId: string }) {
  const session = useGameStore((s) => s.session)
  const casesRevision = useGameStore((s) => s.casesRevision)
  const instance = useMemo(() => {
    void casesRevision
    return session.store.getCase(caseId)
  }, [session, casesRevision, caseId])
  if (!instance) return <p className="px-4 py-6 text-[12px] text-[var(--text-3)]">案件不存在或已删除。</p>
  const b = instance.blueprint
  return (
    <div className="h-full overflow-y-auto pr-1">
      <div className="px-1 pb-3">
        <p className="text-[10px] tracking-[0.18em] text-[var(--text-3)]">预生成真相</p>
        <h3 className="mt-1 text-[15px] font-semibold text-[var(--text)]">{b.caseName}</h3>
        <p className="mt-1 text-[11px] text-[var(--text-3)]">{caseTypeLabel(b.caseType)} · {b.scale || 'standard'} · {b.caseId}</p>
      </div>

      <Section title="套路指纹">
        <Row label="设定" value={b.tropeFingerprint?.settingTag} />
        <Row label="机制" value={b.tropeFingerprint?.mechanismTag} />
        <Row label="反转" value={b.tropeFingerprint?.twistTag} />
      </Section>

      <Section title="场景与开场">
        <Row label="场景名" value={b.premise?.sceneName} />
        <Row label="场景描述" value={b.premise?.sceneDesc} block />
        <Row label="开场钩子" value={b.premise?.openingHook} block />
        <Row label="玩家身份" value={b.premise?.protagonist?.role} />
        <Row label="关系" value={b.premise?.protagonist?.connection} />
        <Row label="动机" value={b.premise?.protagonist?.stake} />
      </Section>

      <Section title={'人物 · ' + (b.npcs?.length ?? 0)}>
        {(b.npcs ?? []).length === 0 && <p className="px-1 py-1 text-[11.5px] text-[var(--text-3)]">本案没有 NPC。</p>}
        {(b.npcs ?? []).map((npc) => (
          <div key={npc.id} className="border-t border-[var(--line)] px-1 py-2">
            <div className="text-[12.5px] font-medium text-[var(--text)]">{npc.name} <span className="ml-1 text-[10.5px] font-normal text-[var(--text-3)]">{npc.id}</span></div>
            <p className="mt-0.5 text-[11.5px] text-[var(--text-2)]">{npc.publicIdentity}</p>
            <Row label="性格" value={npc.personality?.traits?.join('、')} />
            <Row label="说话方式" value={npc.personality?.speechStyle} />
            <Row label="看重/怕失去" value={npc.personality?.valuesAndFears} />
            <Row label="知情范围" value={npc.knowledgeScope} block />
            <Row label="隐瞒的事" value={npc.secret} block />
          </div>
        ))}
      </Section>

      <Section title={'地点 · ' + (b.locations?.length ?? 0)}>
        {(b.locations ?? []).map((loc) => (
          <div key={loc.id} className="border-t border-[var(--line)] px-1 py-2">
            <div className="text-[12.5px] font-medium text-[var(--text)]">{loc.name} <span className="ml-1 text-[10.5px] font-normal text-[var(--text-3)]">{loc.id}</span></div>
            <p className="mt-0.5 text-[11.5px] leading-5 text-[var(--text-2)]">{loc.publicDesc}</p>
            <Row label="隐藏细节" value={loc.hiddenDetails} block />
          </div>
        ))}
      </Section>

      <Section title={'证据 · ' + (b.keyEvidence?.length ?? 0)}>
        {(b.keyEvidence ?? []).map((ev) => (
          <div key={ev.id} className="border-t border-[var(--line)] px-1 py-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-[12.5px] font-medium text-[var(--text)]">{ev.title}</span>
              <span className="text-[10.5px] text-[var(--text-3)]">{ev.category} · {ev.id}{ev.isRedHerring ? ' · 红鲱鱼' : ''}</span>
            </div>
            <p className="mt-0.5 text-[11.5px] leading-5 text-[var(--text-2)]">{ev.evidence}</p>
            <Row label="指向" value={ev.pointsTo} block />
            <Row label="获取方式" value={(ev.accessPaths ?? []).map((ap) => ap.conditionText).join(' / ')} block />
          </div>
        ))}
      </Section>

      <Section title="真相">
        <Row label="摘要" value={b.worldTruth?.summary} block />
        <Row label="核心机制" value={b.worldTruth?.coreMechanism} block />
        <Row label="成因" value={b.worldTruth?.motiveOrRootCause} block />
        <div className="border-t border-[var(--line)] px-1 py-2">
          <div className="text-[10.5px] text-[var(--text-3)]">时间线</div>
          <ul className="mt-1 space-y-1">
            {(b.worldTruth?.timeline ?? []).map((item, index) => (
              <li key={index} className="text-[11.5px] leading-5 text-[var(--text-2)]">
                <span className="mr-2 tabular-nums text-[var(--text-3)]">{item.time}</span>
                {item.event}
              </li>
            ))}
          </ul>
        </div>
      </Section>

      <Section title="判定与风险">
        <Row label="指认对象" value={b.verdictSpec?.target} />
        <Row label="结论" value={b.verdictSpec?.coreConclusion} block />
        <Row label="最低证据数" value={String(b.verdictSpec?.minEvidenceFloor ?? '')} />
        <Row label="风险上限" value={String(b.riskRules?.maxRisk ?? '')} />
        <Row label="风险触发" value={(b.riskRules?.triggers ?? []).join(' / ')} block />
      </Section>

      <details className="mt-2 border-t border-[var(--line)] px-1 py-2">
        <summary className="cursor-pointer text-[11px] text-[var(--text-3)]">原始 JSON（落盘蓝图）</summary>
        <pre className="mt-2 max-h-[420px] overflow-auto whitespace-pre-wrap break-all rounded bg-[var(--bg-hover)] p-2 text-[10px] leading-4 text-[var(--text-2)]">{JSON.stringify(b as CaseBlueprint, null, 2)}</pre>
      </details>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-3">
      <h4 className="mb-1 text-[10.5px] tracking-[0.12em] text-[var(--text-3)]">{title}</h4>
      <div className="border-t border-[var(--line)]">{children}</div>
    </section>
  )
}

function Row({ label, value, block = false }: { label: string; value?: string; block?: boolean }) {
  if (!value) return null
  return (
    <div className={block ? 'border-t border-[var(--line)] px-1 py-1.5' : 'flex gap-3 border-t border-[var(--line)] px-1 py-1.5'}>
      <span className={block ? 'text-[10.5px] text-[var(--text-3)]' : 'w-[76px] shrink-0 text-[10.5px] text-[var(--text-3)]'}>{label}</span>
      <span className="block min-w-0 flex-1 text-[11.5px] leading-5 text-[var(--text-2)]">{value}</span>
    </div>
  )
}
