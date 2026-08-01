import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * 项目配置文件
 * 关键点: /api 代理将请求转发到 DeepSeek API,
 * 并在服务端注入 Authorization 头 —— 前端代码永远不接触 API Key,
 * 同时规避浏览器 CORS 限制。
 */
export default defineConfig(({ mode }) => {
  // 加载 .env 中的全部变量(第三个参数 '' 表示不限 VITE_ 前缀)
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        '/api': {
          target: 'https://api.deepseek.com',
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/api/, ''),
          configure: (proxy) => {
            // 在代理转发时注入鉴权头,Key 只存在于 dev server 环境
            proxy.on('proxyReq', (proxyReq) => {
              proxyReq.setHeader('Authorization', `Bearer ${env.DEEPSEEK_API_KEY}`)
            })
          },
        },
      },
    },
  }
})
