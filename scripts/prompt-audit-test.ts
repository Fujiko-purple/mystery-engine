/**
 * 提示词契约审计(纯逻辑,不调 API)
 * 目标:防止「模型路由/阶段目录/提示词目录/配置文件」四套东西漂移。
 * 覆盖:
 *  - PROMPT_DEFS id 唯一、stage 归属合法;
 *  - 每个非空 promptId 的阶段都能在 PROMPT_DEFS 找到;
 *  - truth_revise 绑定独立 truth-revise 提示词,且有 truthJson/reviewAdvice 变量;
 *  - config/prompt-overrides.json 不再残留旧版/未知 promptId;
 *  - action/accuse/skeleton/judge 提示词与当前工具协议和判定架构一致。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PROMPT_DEFS } from '../src/governance/prompt-defs'
import { PROMPT_FILES, PROMPT_DIR } from '../src/governance/prompt-files'
import { loadPrompt } from '../src/engine/prompt-loader'
import { STAGE_CATALOG, TRUTH_STAGE_IDS } from '../src/governance/stage-catalog'
import { createDefaultPipeline, getPipelineNode } from '../src/governance/stage-registry'
import { ACTION_PROTOCOL, ACCUSE_PROMPT, TRUTH_REVISE_PROMPT, TRUTH_PROTOCOL, REVIEW_TRUTH_PROMPT } from '../src/engine/game'
import { SKELETON } from '../src/engine/prompt'
import { JUDGE_CLAIM_PROMPT } from '../src/engine/claim'

const ROOT = join(import.meta.dirname, '..')
let passed = 0
let failed = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) { passed++; console.log('  ✅ ' + name) }
  else { failed++; console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')) }
}

async function main(): Promise<void> {
  console.log('========== 提示词契约审计 ==========\n')

  console.log('── 1. 提示词目录 ──')
  const ids = PROMPT_DEFS.map((d) => d.id)
  check('PROMPT_DEFS id 唯一', new Set(ids).size === ids.length, ids.join(','))
  const stageIds = new Set(STAGE_CATALOG.map((s) => s.id))
  const pseudoStages = new Set(['system', 'judge_claim', 'clue_graph'])
  check('每个提示词的 stage 都是真实阶段或系统伪阶段', PROMPT_DEFS.every((d) => stageIds.has(d.stage) || pseudoStages.has(d.stage)), PROMPT_DEFS.filter((d) => !stageIds.has(d.stage) && !pseudoStages.has(d.stage)).map((d) => d.id + ':' + d.stage).join(','))
  check('truth-revise 已注册', PROMPT_DEFS.some((d) => d.id === 'truth-revise' && d.stage === 'truth_revise'), ids.join(','))
  const reviseDef = PROMPT_DEFS.find((d) => d.id === 'truth-revise')
  check('truth-revise 变量含 truthJson/reviewAdvice', !!reviseDef && reviseDef.variables.includes('{{truthJson}}') && reviseDef.variables.includes('{{reviewAdvice}}'), JSON.stringify(reviseDef?.variables))

  console.log('\n── 2. 提示词文件目录 ──')
  const nonGm = PROMPT_DEFS.filter((d) => d.id !== 'gm-rules')
  check('每个默认提示词都有文件映射', nonGm.every((d) => !!PROMPT_FILES[d.id]), nonGm.filter((d) => !PROMPT_FILES[d.id]).map((d) => d.id).join(','))
  check('没有多余的文件映射', Object.keys(PROMPT_FILES).every((id) => ids.includes(id)), Object.keys(PROMPT_FILES).filter((id) => !ids.includes(id)).join(','))
  for (const d of nonGm) {
    const file = join(ROOT, PROMPT_DIR, PROMPT_FILES[d.id])
    check('文件存在:' + d.id, existsSync(file), file)
    if (existsSync(file)) {
      const text = readFileSync(file, 'utf8').trim()
      check('文件与默认值同步:' + d.id, text === String(d.defaultText ?? '').trim(), 'file=' + text.length + ' default=' + String(d.defaultText ?? '').length)
    }
  }
  const loaded = await loadPrompt('action-protocol', 'FALLBACK_SHOULD_NOT_BE_USED')
  check('loadPrompt 运行时读取文件默认值', loaded.includes('submit_turn') && loaded !== 'FALLBACK_SHOULD_NOT_BE_USED')

  console.log('\n── 3. 阶段目录 ↔ 提示词目录 ──')
  for (const stage of STAGE_CATALOG) {
    if (!stage.promptId) continue
    check('阶段 ' + stage.id + ' 的 promptId 存在', ids.includes(stage.promptId), stage.promptId)
  }
  const def = createDefaultPipeline()
  const reviseNode = getPipelineNode(def, 'truth_revise')
  check('默认拓扑 truth_revise 绑定 truth-revise', reviseNode?.promptId === 'truth-revise', String(reviseNode?.promptId))
  check('TRUTH_STAGE_IDS 仍包含四段', TRUTH_STAGE_IDS.join(',') === 'truth_generate,truth_confirm,truth_review,truth_revise', TRUTH_STAGE_IDS.join(','))

  console.log('\n── 4. 配置文件不残留旧覆盖 ──')
  const overrideRaw = readFileSync(join(ROOT, 'config', 'prompt-overrides.json'), 'utf8')
  let overrides: Record<string, unknown> = {}
  try { overrides = JSON.parse(overrideRaw) as Record<string, unknown> } catch { /* 下面断言会失败 */ }
  const overrideIds = Object.keys(overrides)
  check('prompt-overrides.json 是合法 JSON 对象', !!overrides && typeof overrides === 'object' && !Array.isArray(overrides))
  check('没有未知 promptId 覆盖', overrideIds.every((id) => ids.includes(id)), overrideIds.filter((id) => !ids.includes(id)).join(','))
  check('没有旧版 action-protocol/truth-protocol/truth-review/accuse-prompt 覆盖', ['action-protocol', 'truth-protocol', 'truth-review', 'accuse-prompt'].every((id) => !overrideIds.includes(id)), overrideIds.join(','))

  console.log('\n── 5. 提示词内容与当前框架 ──')
  check('ACTION_PROTOCOL 使用 submit_turn 单次提交', ACTION_PROTOCOL.includes('只调用一次 submit_turn'))
  check('ACTION_PROTOCOL 告知 unlockedEvidenceIds/notes', ACTION_PROTOCOL.includes('unlockedEvidenceIds') && ACTION_PROTOCOL.includes('notes'))
  check('ACTION_PROTOCOL 不再要求独立 award_ap/add_negative_impact', !/调 award_ap|调 add_negative_impact|调用 award_ap|调用 add_negative_impact/.test(ACTION_PROTOCOL))
  check('ACTION_PROTOCOL 不自行调用 accuse', ACTION_PROTOCOL.includes('不要自行调用 accuse'))
  check('TRUTH_PROTOCOL 含 accessPaths/minimalSolutionPath', TRUTH_PROTOCOL.includes('accessPaths') && TRUTH_PROTOCOL.includes('minimalSolutionPath'))
  check('REVIEW_TRUTH_PROMPT 含设计期解法审查', REVIEW_TRUTH_PROMPT.includes('accessPaths') && REVIEW_TRUTH_PROMPT.includes('minimalSolutionPath'))
  check('TRUTH_REVISE_PROMPT 使用 truthJson/reviewAdvice', TRUTH_REVISE_PROMPT.includes('{{truthJson}}') && TRUTH_REVISE_PROMPT.includes('{{reviewAdvice}}'))
  check('TRUTH_REVISE_PROMPT 只允许 save_case_outline', TRUTH_REVISE_PROMPT.includes('save_case_outline'))
  check('ACCUSE_PROMPT 说明 judge-claim 已判定', ACCUSE_PROMPT.includes('judge-claim') && ACCUSE_PROMPT.includes('确认卡'))
  check('ACCUSE_PROMPT 不再声称引擎用 EvidenceRegistry 终判', !ACCUSE_PROMPT.includes('最终胜负由引擎依据结构化真相与 EvidenceRegistry 判定'))
  check('SKELETON 使用 submit_turn.awardAp/negativeImpact', SKELETON.includes('submit_turn.awardAp') && SKELETON.includes('submit_turn.negativeImpact'))
  check('SKELETON 终局段说明 judge-claim', SKELETON.includes('judge-claim'))
  check('JUDGE_CLAIM_PROMPT 对齐 CaseTruth 字段', JUDGE_CLAIM_PROMPT.includes('minEvidenceFloor') && JUDGE_CLAIM_PROMPT.includes('requiredEvidenceIds') && JUDGE_CLAIM_PROMPT.includes('minimalSolutionPath'))

  console.log('\n========== 结果: ' + passed + ' 通过 / ' + failed + ' 失败 ==========')
  if (failed > 0) process.exitCode = 1
}

main()
