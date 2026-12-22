import { useState, type ReactNode } from 'react'
import { createLlmClient } from '@cg-game/llm'
import { checkReady, getLogStore, loadSettings, PROXY_BASE_URL, saveSettings, toLlmConfig, defaultSettings, type LlmSettings } from '../llm'
import { updateDevSettings, useDevSettings } from '../devmode/useDevSettings'
import { AiLoading } from '../shell/AiLoading'
import { btnCls, btnPrimaryCls, inputCls } from '../ui'

type TestState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'ok'; ms: number; text: string }
  | { status: 'error'; message: string }

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm tracking-wider text-ink-soft">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-soft">{hint}</span>}
    </label>
  )
}

export function SettingsPage() {
  const [s, setS] = useState<LlmSettings>(loadSettings)
  const [showKey, setShowKey] = useState(false)
  const [saved, setSaved] = useState<'idle' | 'ok' | 'fail'>('idle')
  const [test, setTest] = useState<TestState>({ status: 'idle' })
  const env = defaultSettings()
  const dev = useDevSettings()

  const patch = (p: Partial<LlmSettings>) => {
    setS((prev) => ({ ...prev, ...p }))
    setSaved('idle')
  }

  const save = () => setSaved(saveSettings(s) ? 'ok' : 'fail')

  const runTest = async () => {
    const notReady = checkReady('fast', s)
    if (notReady) {
      setTest({ status: 'error', message: notReady })
      return
    }
    setTest({ status: 'running' })
    const t0 = performance.now()
    try {
      const client = createLlmClient(toLlmConfig(s), getLogStore() ?? undefined)
      const r = await client.generateText({
        tier: 'fast',
        label: 'settings:test',
        messages: [{ role: 'user', content: '请只回复两个字：连通' }],
      })
      setTest({ status: 'ok', ms: Math.round(r.durationMs ?? performance.now() - t0), text: r.text })
    } catch (e) {
      setTest({ status: 'error', message: e instanceof Error ? e.message : String(e) })
    }
  }

  const proxy = s.mode === 'proxy'

  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-xl px-4 py-4 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <p className="m-0 text-sm">
          <a className="inline-flex min-h-11 items-center text-gold underline" href="#/">
            ← 返回游戏
          </a>
        </p>
        <h1 className="m-0 mb-4 font-serif-cn text-2xl tracking-widest">设置</h1>

        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <fieldset className="m-0 border border-line p-3">
            <legend className="px-1 font-serif-cn text-sm tracking-[0.3em] text-gold">连接方式</legend>
            <label className="flex min-h-11 items-start gap-2 py-2">
              <input
                type="radio"
                name="mode"
                className="mt-1.5 size-4 accent-cinnabar"
                checked={proxy}
                onChange={() => patch({ mode: 'proxy' })}
              />
              <span>
                <span className="block">开发代理（默认）</span>
                <span className="block text-xs leading-relaxed text-ink-soft">
                  接口地址固定为 <code>{PROXY_BASE_URL}</code>，不填 key。key 写在 <code>apps/web/.env.local</code>
                  （参考 <code>.env.example</code>），只在 <code>pnpm dev</code> 下可用，key 不会进浏览器。
                </span>
              </span>
            </label>
            <label className="flex min-h-11 items-start gap-2 py-2">
              <input
                type="radio"
                name="mode"
                className="mt-1.5 size-4 accent-cinnabar"
                checked={!proxy}
                onChange={() => patch({ mode: 'direct' })}
              />
              <span>
                <span className="block">直连</span>
                <span className="block text-xs leading-relaxed text-ink-soft">
                  key 只保存在本机浏览器；部分服务商不允许浏览器跨域访问，连不上时改用开发代理。
                </span>
              </span>
            </label>
          </fieldset>

          {!proxy && (
            <>
              <Field label="接口地址（OpenAI 兼容）">
                <input
                  className={inputCls}
                  type="url"
                  inputMode="url"
                  placeholder="https://api.deepseek.com/v1"
                  value={s.baseURL}
                  onChange={(e) => patch({ baseURL: e.target.value })}
                />
              </Field>
              <Field label="API key">
                <div className="flex gap-2">
                  <input
                    className={inputCls}
                    type={showKey ? 'text' : 'password'}
                    autoComplete="off"
                    value={s.apiKey}
                    onChange={(e) => patch({ apiKey: e.target.value })}
                  />
                  <button type="button" className={`${btnCls} shrink-0`} onClick={() => setShowKey((v) => !v)}>
                    {showKey ? '隐藏' : '显示'}
                  </button>
                </div>
              </Field>
            </>
          )}

          <Field label="强模型（开局生成、重要剧情）" hint={proxy && env.modelStrong ? `留空使用默认：${env.modelStrong}` : undefined}>
            <input
              className={inputCls}
              value={s.modelStrong}
              placeholder={proxy ? env.modelStrong : ''}
              onChange={(e) => patch({ modelStrong: e.target.value })}
            />
          </Field>
          <Field label="快模型（日常推演）" hint={proxy && env.modelFast ? `留空使用默认：${env.modelFast}` : undefined}>
            <input
              className={inputCls}
              value={s.modelFast}
              placeholder={proxy ? env.modelFast : ''}
              onChange={(e) => patch({ modelFast: e.target.value })}
            />
          </Field>

          <label className="flex min-h-11 items-start gap-2">
            <input
              type="checkbox"
              className="mt-1.5 size-4 accent-cinnabar"
              checked={s.supportsJsonSchema}
              onChange={(e) => patch({ supportsJsonSchema: e.target.checked })}
            />
            <span>
              <span className="block">服务商支持 json_schema 结构化输出</span>
              <span className="block text-xs text-ink-soft">DeepSeek 等不支持，不确定就别勾</span>
            </span>
          </label>

          <label className="flex min-h-11 items-start gap-2">
            <input
              type="checkbox"
              className="mt-1.5 size-4 accent-cinnabar"
              checked={s.disableThinking}
              onChange={(e) => patch({ disableThinking: e.target.checked })}
            />
            <span>
              <span className="block">关闭模型思考（推荐）</span>
              <span className="block text-xs text-ink-soft">
                通义千问等模型默认先思考再回答，关闭后快几倍、省大量 token；服务商报参数错误时取消勾选
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={btnPrimaryCls}>
              保存
            </button>
            <button type="button" className={btnCls} disabled={test.status === 'running'} onClick={runTest}>
              {test.status === 'running' ? '测试中…' : '测试连接'}
            </button>
            {saved === 'ok' && <span className="text-sm text-gold">已保存</span>}
            {saved === 'fail' && <span className="text-sm text-cinnabar">保存失败（浏览器禁止写入本地存储）</span>}
          </div>

          {test.status === 'running' && <AiLoading text="正在测试连接" />}
          <div role="status" aria-live="polite" className="text-sm leading-relaxed break-words">
            {test.status === 'ok' && (
              <p className="m-0 border-l-2 border-gold pl-3">
                连通成功，耗时 {test.ms} ms，回复：{test.text}
              </p>
            )}
            {test.status === 'error' && <p className="m-0 border-l-2 border-cinnabar pl-3 text-cinnabar">{test.message}</p>}
          </div>
        </form>

        <fieldset className="m-0 mt-5 border border-line p-3">
          <legend className="px-1 font-serif-cn text-sm tracking-[0.3em] text-gold">开发模式</legend>
          <label className="flex min-h-11 items-start gap-2">
            <input
              type="checkbox"
              className="mt-1.5 size-4 accent-cinnabar"
              checked={dev.enabled}
              onChange={(e) => updateDevSettings({ enabled: e.target.checked })}
            />
            <span>
              <span className="block">开启开发模式</span>
              <span className="block text-xs leading-relaxed text-ink-soft">
                只存在本机浏览器。开着时游戏主页面出现「开发」面板，可以随意修改存档（境界、钱包、行囊等）、强制游历事件，方便测试；勾选即时生效，不用点「保存」。关闭后面板消失，所有强制项都不再生效。
              </span>
            </span>
          </label>
        </fieldset>
      </div>
    </main>
  )
}
