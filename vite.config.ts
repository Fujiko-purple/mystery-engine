import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { createApiHandler } from './server/api.mjs'

// dev 的目录就是仓库根目录；打包成客户端后由 electron/main.cjs 注入用户数据目录。
const LOG_DIR = fileURLToPath(new URL('./logs', import.meta.url))
const SAVES_DIR = fileURLToPath(new URL('./saves', import.meta.url))
const CONTENT_DIR = fileURLToPath(new URL('./content', import.meta.url))

function apiPlugin(defaultKey: string): Plugin {
  return {
    name: 'game-api',
    configureServer(server) {
      // /api 的实现在 server/api.mjs，与桌面客户端共用同一份；这里只负责挂载。
      const handler = createApiHandler({
        savesDir: SAVES_DIR,
        contentDir: CONTENT_DIR,
        logsDir: LOG_DIR,
        defaultKey,
      })
      server.middlewares.use('/api', (req, res) => {
        // connect 已经把 '/api' 前缀从 req.url 上去掉，这里只取路径、查询串留给处理函数解析。
        // Connect 不接管返回的 Promise：必须自己 catch，任何异步拒绝都不能变成未处理拒绝杀掉 dev server。
        void handler(req, res, (req.url ?? '').split('?')[0]).catch((error: unknown) => {
          console.error('[api] 请求处理异常:', error)
          if (!res.headersSent) {
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify({ error: '本地服务内部错误' }))
          } else if (!res.writableEnded) {
            res.destroy()
          }
        })
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react(), tailwindcss(), apiPlugin(env.LLM_API_KEY ?? env.DEEPSEEK_API_KEY ?? '')],
    server: {
      // 启动脚本按这个端口探测；被占用时直接报错，避免 Vite 静默漂到 5174 而浏览器还开 5173。
      port: 5173,
      strictPort: true,
      watch: {
        ignored: ['**/content/**', '**/saves/**', '**/logs/**', '**/tmp/**'],
      },
    },
  }
})
