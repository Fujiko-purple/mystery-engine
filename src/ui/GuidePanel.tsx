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
        <p className="mt-1 text-xs text-slate-500">第一次用先看「5 分钟上手」；完整版在 docs/操作手册.md。</p>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <Section title="5 分钟上手">
          <p>1. 设置 → 提供商 / 模型目录：填 Base URL、Key，添加模型并选中。</p>
          <p>2. 回主页 → 开始新游戏 → 选场景 → 选难度。</p>
          <p>3. 读开场正文，按选项行动；普通行动消耗 1 AP。</p>
          <p>4. 查线索/疑点 → 提交推理（0 AP）→ 最终指控（0 AP）→ 结局。</p>
        </Section>

        <Section title="设置页地图">
          <p>流程：阶段增删/重排/条件/分支/prompt/模型/参数。</p>
          <p>提示词：9 份阶段提示词的覆盖、版本、diff、恢复。</p>
          <p>输出 Schema：工具 description/parameters 编辑与校验，执行器锁定。</p>
          <p>模型路由：全局 / 角色 / 阶段，优先级 stage &gt; role &gt; 全局。</p>
          <p>运行记录：Run / 调用 / 回合，state diff 与 JSON 导出。</p>
        </Section>

        <Section title="流程画布">
          <p>实线箭头 = 顺序；虚线 = 条件分支；紫环 = 正文/选项 ⇄ 玩家行动；黄环 = 审查 FAIL ⇄ 修正。</p>
          <p>节点悬停右侧：↑↓ 重排、⧉ 复制、× 删除；点节点在右侧编辑。</p>
          <p>条件变量示例：review.pass、state.ap、state.turnCount；不填分支就顺序进入下一节点。</p>
          <p>改坏了点「恢复默认」；编辑只存在浏览器 localStorage。</p>
        </Section>

        <Section title="模型与提示词">
          <p>阶段检查器里「绑定模型」为空时，继承阶段路由 → 角色 → 全局。</p>
          <p>提示词保存的是覆盖，写入 config/prompt-overrides.json，下一轮生效。</p>
          <p>schema / 工具名 / JSON 字段是机器契约；不确定时只改 description，不要动 parameters。</p>
        </Section>

        <Section title="常见问题">
          <p>「未配置模型」：检查提供商 Base URL/Key 和选中的模型。</p>
          <p>「不可达」：旧校验误报；刷新或流程页「恢复默认」。</p>
          <p>提示词没生效：确认 promptId、是否保存覆盖、是否下一轮。</p>
          <p>全部重置：流程/提示词/Schema 各页「恢复默认」；模型删除重建。</p>
        </Section>

        <Section title="测试与记录">
          <p>npm test：pipeline + edge + schema-trace 三套纯逻辑测试。</p>
          <p>npx tsx scripts/win-test.ts：真实模型全流程（需 LLM_ENDPOINT / LLM_MODEL / DEEPSEEK_API_KEY）。</p>
          <p>运行记录页可导出单 Run / 全部 Run JSON；原始文件在 logs/。</p>
        </Section>
      </div>
    </div>
  )
}
