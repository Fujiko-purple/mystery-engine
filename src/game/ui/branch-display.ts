/** 分支 ID 的稳定短码；只用于展示，不参与任何数据引用。 */
export function shortBranchId(branchId: string | null | undefined): string {
  if (!branchId) return '—'
  const raw = branchId.replace(/^branch-/, '')
  return 'b-' + raw.slice(-6)
}
