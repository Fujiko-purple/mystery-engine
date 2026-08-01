import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * 项目配置文件
 * LLM 代理:自定义中间件动态转发(支持前端实时切换 API)
 * - 前端请求带 X-Api-Key / X-Api-Base 头,中间件据此转发到任意 OpenAI 兼容或 Anthropic 端点
 * - Key 为空时回退 .env 的 DEEPSEEK_API_KEY(默认 DeepSeek 场景无需填 Key)
 * - Key 只存在于本地 dev server 环境与浏览器 localStorage,不进 git
 */

/** 收集请求体 */
function readBody(req: import('http').IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** 动态 LLM 代理插件 */
function llmProxyPlugin(defaultKey: string): Plugin {
  return {
    name: 'llm-proxy',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res) => {
        try {
          // 1. 读取前端配置头
          const apiKey = String(req.headers['x-api-key'] ?? '').trim() || defaultKey
          const apiBase = String(req.headers['x-api-base'] ?? 'https://api.deepseek.com').trim()
          const body = await readBody(req)

          // 2. 路径映射:统一 /api/xxx → {apiBase}/xxx(Anthropic 走 /api/anthropic/messages)
          const path = req.url?.replace(/^\/api/, '') ?? ''
          const url = `${apiBase}${path}`

          // 3. 构造转发头(按协议类型注入鉴权)
          const headers: Record<string, string> = { 'Content-Type': 'application/json' }
          if (path.startsWith('/anthropic')) {
            headers['x-api-key'] = apiKey
            headers['anthropic-version'] = '2023-06-01'
          } else {
            headers.Authorization = `Bearer ${apiKey}`
          }

          // 4. 转发并回写
          const upstream = await fetch(url, {
            method: 'POST',
            headers,
            body,
          })
          const text = await upstream.text()
          res.statusCode = upstream.status
          res.setHeader('Content-Type', 'application/json')
          res.end(text)
        } catch (e) {
          res.statusCode = 502
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: { message: `代理转发失败: ${e instanceof Error ? e.message : String(e)}` } }))
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  // 加载 .env 中的全部变量(第三个参数 '' 表示不限 VITE_ 前缀)
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react(), tailwindcss(), llmProxyPlugin(env.DEEPSEEK_API_KEY ?? '')],
  }
})
