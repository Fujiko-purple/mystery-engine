/** electron/data-dir.mjs 的类型声明（实现在 mjs 里，测试与主进程共用）。 */
export type DataRootMode = 'override' | 'portable' | 'dev' | 'installed'

export interface ResolvePathsOptions {
  isPackaged: boolean
  appDataPath: string
  portableDir?: string
  repoRoot: string
  envDataDir?: string
}

export interface ResolvePathsResult {
  mode: DataRootMode
  dataRoot: string
  userDataDir: string | null
}

export interface PrepareDataRootResult {
  root: string
  seeded: string[]
  imported: { from: string; copied: string[] } | null
}

export declare function resolvePaths(options: ResolvePathsOptions): ResolvePathsResult
export declare function prepareDataRoot(
  root: string,
  options?: { seedContentDir?: string; importDir?: string },
): PrepareDataRootResult
