import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'
import { V4App } from './v4/ui/V4App'

// 应用入口
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <V4App />
  </StrictMode>,
)
