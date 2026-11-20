/**
 * 步骤中文名的兼容入口：真源在 domain/stage-meta.ts。
 * 档案、设置、时间线与运行记录都从这里取，避免再各写一份映射。
 */
export { checkpointStepLabel, stepLabel } from '../domain/stage-meta'
export type { StepKind } from '../domain/stage-meta'
