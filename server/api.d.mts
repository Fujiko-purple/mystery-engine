/**
 * server/api.mjs 的类型声明（实现是纯 JS，因为 Electron 主进程直接 import 它，不经过打包）。
 * 这里只声明对外入口，保持单一事实来源：字段的真实行为以 api.mjs 为准。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

export declare const DEFAULT_LLM_BASE: string

export interface ApiHandlerOptions {
  savesDir: string
  contentDir: string
  logsDir: string
  defaultLlmBase?: string
  defaultKey?: string
  /** 客户端里注入 shell.showItemInFolder；返回 false 表示没打开成功。 */
  reveal?: (absPath: string) => boolean | void
}

export type ApiHandler = (req: IncomingMessage, res: ServerResponse, pathname?: string) => Promise<void>
export type StaticHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

export declare function createApiHandler(options: ApiHandlerOptions): ApiHandler
export declare function createStaticHandler(options: { root: string }): StaticHandler
export declare function isLocalOrigin(origin: string): boolean
/** /api/saves 的路径规则：合法返回规范化路径，否则 null（前端 caseFolderOf 的测试用它核对）。 */
export declare function normalizeSavesRelPath(raw: unknown): string | null
