import type { ReactNode } from 'react'
import { Icon } from './Icon'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-200">
        <span className="h-1.5 w-1.5 rounded-full bg-violet-400" />
        {title}
      </h3>
      <div className="space-y-1.5 text-xs leading-relaxed text-slate-400">{children}</div>
    </section>
  )
}

export function GuidePanel() {
  return (
    <div>
      <div className="mb-4">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-200"><Icon name="book" size={18} />操作手册</h2>
        <p className="mt-1 text-xs text-slate-500">推理引擎：没有 AP 倒计时，只有现场 Risk 与可回溯分支。</p>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <Section title="5 分钟上手">
          <p>1. 设置 → 提供商与模型：填 Base URL、Key，添加模型并选中。</p>
          <p>2. 回主页 → 开始新游戏 → 选场景 → 选难度（真相生成/审查后才开局）。</p>
          <p>3. 读开场正文，自由行动或点推荐选项；普通探索不消耗行动点。发出去的话想改：鼠标移到你的气泡左侧，点铅笔即可改写并重发（从上一回合新建分支，原分支保留）。</p>
          <p>4. 检查现场/询问 NPC/组合线索；拿到证据后可随时发起终局裁决。</p>
          <p>5. 终局单卡确认后结算；失败可揭晓真相，或从任意回合分支重探。</p>
        </Section>

        <Section title="设置页地图">
          <p>概览：当前案件、回合、证据与 Risk 快照。</p>
          <p>提示词：14 份提示词的版本文件，可新建、启用、重命名、删除与导入导出（存在 content/prompts/）。</p>
          <p>输出 Schema：只读查看六个工具的字段契约；硬校验在 state-reducer / executor，不能在这里改。</p>
          <p>外观：壁纸库、明暗度、卡片透明度与日夜主题。</p>
          <p>档案：顶部「档案」统一管理本机案件、分支、时间线与导入导出。</p>
          <p>提供商与模型：多套接入档案、模型目录与游玩时的模型选择。</p>
        </Section>

        <Section title="Risk 与社交">
          <p>Risk 是唯一全局压力：无据污蔑、威胁、破坏现场、死缠会升高。</p>
          <p>普通观察、基于已发现证据的质疑、询问时间线不扣 Risk。</p>
          <p>Risk 达到上限会进入社交崩盘结局；单个 NPC 翻脸/离场不会直接结束游戏。</p>
          <p>状态条显示 Risk / maxRisk，不显示「还差几条证据」。</p>
        </Section>

        <Section title="模型与提示词">
          <p>游玩时在顶部模型切换器选择「档案 + 模型」，下一回合生效。</p>
          <p>提示词保存为 content/prompts/&lt;提示词&gt;/&lt;版本&gt;.md，active.txt 决定生效版本；浏览器里的旧覆盖只在读不到 content 目录时兜底。</p>
          <p>提示词没生效时，先确认提示词页里启用的是你改的那个版本，再刷新重试。</p>
        </Section>

        <Section title="常见问题">
          <p>「未配置模型」：检查提供商 Base URL/Key 和选中的模型。</p>
          <p>「请求失败」：检查本地代理是否在运行，或端点/网络是否可达。</p>
          <p>页面空白：刷新；若仍空白，检查浏览器控制台与 dev server 日志。</p>
          <p>想重来：结局后可揭晓真相或从当前案件时间线分支；跨案件管理用顶部「档案」。</p>
        </Section>

        <Section title="测试与记录">
          <p>npm test：纯逻辑测试链（domain/reducer/prompt/journal/checkpoint/controller 等）。</p>
          <p>真实模型脚本在 scripts/game-live-*.ts，需要 LLM_ENDPOINT / LLM_MODEL / LLM_API_KEY。</p>
          <p>运行记录在顶部「过程」或 Dock「复盘」查看；原始日志在 logs/。</p>
        </Section>
      </div>
    </div>
  )
}
