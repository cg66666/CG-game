import { useState } from 'react'
import { CallLogs } from './CallLogs'
import { ModuleCheck } from './ModuleCheck'
import { PromptDebug } from './PromptDebug'

const TABS = [
  { id: 'modules', label: '模块自检' },
  { id: 'prompts', label: '提示词调试' },
  { id: 'logs', label: '调用日志' },
] as const

type TabId = (typeof TABS)[number]['id']

/** 开发页（#/dev） */
export function DevPage() {
  const [tab, setTab] = useState<TabId>('modules')
  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-4 py-4 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <p className="m-0 flex items-center gap-4 text-sm">
          <a className="inline-flex min-h-11 items-center text-gold underline" href="#/">
            ← 返回游戏
          </a>
          <a className="inline-flex min-h-11 items-center text-gold underline" href="#/settings">
            设置
          </a>
          <a className="inline-flex min-h-11 items-center text-gold underline" href="#/modules">
            模块链图
          </a>
        </p>
        <h1 className="m-0 mb-2 font-serif-cn text-2xl tracking-widest">开发页</h1>
        <div role="tablist" className="mb-4 flex overflow-x-auto border-b border-line">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`min-h-11 shrink-0 flex-1 border-b-2 px-3 text-sm tracking-widest whitespace-nowrap sm:flex-none ${
                tab === t.id ? 'border-cinnabar text-cinnabar' : 'border-transparent text-ink-soft'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === 'modules' && <ModuleCheck />}
        {tab === 'prompts' && <PromptDebug />}
        {tab === 'logs' && <CallLogs />}
      </div>
    </main>
  )
}
