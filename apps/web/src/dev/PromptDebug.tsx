import { useMemo, useRef, useState } from 'react'
import { extractVars, modules, parsePrompt, renderPrompt, type ParsedPrompt } from '@cg-game/engine'
import { LlmValidationError, type Usage } from '@cg-game/llm'
import { checkReady, getLlmClient } from '../llm'
import { promptFiles } from '../prompts/files'
import { AiLoading } from '../shell/AiLoading'
import { btnCls, btnPrimaryCls, inputCls } from '../ui'

type RunState =
  | { status: 'idle' }
  | { status: 'running'; text: string }
  | { status: 'done'; text: string; ms: number; usage?: Usage; note?: string }
  | { status: 'error'; text: string; message: string; issues?: string[]; needSettings?: boolean }

const fileKey = (f: { moduleDir: string; name: string }) => `${f.moduleDir}/${f.name}`

export function PromptDebug() {
  const [sel, setSel] = useState<string>(promptFiles[0] ? fileKey(promptFiles[0]) : '')
  const [vars, setVars] = useState<Record<string, string>>({})
  const [system, setSystem] = useState('')
  const [run, setRun] = useState<RunState>({ status: 'idle' })
  const abortRef = useRef<AbortController | null>(null)

  const file = promptFiles.find((f) => fileKey(f) === sel)

  const parsed = useMemo<{ ok: true; value: ParsedPrompt } | { ok: false; error: string } | null>(() => {
    if (!file) return null
    try {
      return { ok: true, value: parsePrompt(file.source) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }, [file])

  const body = parsed?.ok ? parsed.value.body : ''
  const names = useMemo(() => extractVars(body), [body])
  const rendered = useMemo(() => renderPrompt(body, vars), [body, vars])

  const mod = file ? modules.find((m) => m.id === file.moduleDir) : undefined
  const meta = parsed?.ok ? parsed.value.meta : undefined
  const useObject = Boolean(mod?.schema && meta?.output)

  const groups = useMemo(() => {
    const g = new Map<string, typeof promptFiles>()
    for (const f of promptFiles) g.set(f.moduleDir, [...(g.get(f.moduleDir) ?? []), f])
    return [...g.entries()]
  }, [])

  const select = (k: string) => {
    setSel(k)
    setVars({})
    setRun({ status: 'idle' })
  }

  const start = async () => {
    if (!file || !meta) return
    const notReady = checkReady(meta.model ?? 'fast')
    if (notReady) {
      setRun({ status: 'error', text: '', message: notReady, needSettings: true })
      return
    }
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const messages = [
      ...(system.trim() ? [{ role: 'system' as const, content: system.trim() }] : []),
      { role: 'user' as const, content: rendered.text },
    ]
    const base = {
      tier: meta.model ?? ('fast' as const),
      messages,
      temperature: meta.temperature,
      label: `dev:${fileKey(file)}`,
      signal: ctrl.signal,
    }
    let acc = ''
    setRun({ status: 'running', text: '' })
    try {
      const client = getLlmClient()
      if (useObject && mod?.schema) {
        const r = await client.generateObject({ ...base, schema: mod.schema })
        setRun({
          status: 'done',
          text: JSON.stringify(r.object, null, 2),
          ms: r.durationMs,
          usage: r.usage,
          note: `校验通过（修复重试 ${r.repairs} 次）`,
        })
      } else {
        const r = await client.streamText({
          ...base,
          onDelta: (d) => {
            acc += d
            setRun({ status: 'running', text: acc })
          },
        })
        setRun({ status: 'done', text: r.text, ms: r.durationMs, usage: r.usage })
      }
    } catch (e) {
      if (ctrl.signal.aborted) {
        setRun({ status: 'error', text: acc, message: '已取消' })
      } else if (e instanceof LlmValidationError) {
        setRun({ status: 'error', text: e.raw, message: `校验失败：${e.message}`, issues: e.issues })
      } else {
        setRun({ status: 'error', text: acc, message: e instanceof Error ? e.message : String(e) })
      }
    } finally {
      abortRef.current = null
    }
  }

  if (promptFiles.length === 0) return <p className="text-ink-soft">没有找到提示词文件（modules/*/prompts/*.md）。</p>

  const running = run.status === 'running'
  const section = 'm-0 mb-1 text-xs tracking-widest text-gold'
  const pre =
    'm-0 max-h-96 overflow-auto border border-line bg-paper-2 p-2 text-sm leading-relaxed break-words whitespace-pre-wrap'

  return (
    <div className="md:grid md:grid-cols-[14rem_minmax(0,1fr)] md:gap-6">
      {/* 文件列表：手机下拉，PC 分组列表 */}
      <nav aria-label="提示词文件" className="mb-4 md:mb-0">
        <select
          className={`${inputCls} md:hidden`}
          value={sel}
          onChange={(e) => select(e.target.value)}
          aria-label="选择提示词文件"
        >
          {groups.map(([dir, fs]) => (
            <optgroup key={dir} label={dir}>
              {fs.map((f) => (
                <option key={fileKey(f)} value={fileKey(f)}>
                  {f.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <div className="hidden md:block">
          {groups.map(([dir, fs]) => (
            <div key={dir} className="mb-3">
              <div className="mb-1 font-serif-cn text-xs tracking-widest text-gold">{dir}</div>
              {fs.map((f) => (
                <button
                  key={fileKey(f)}
                  type="button"
                  onClick={() => select(fileKey(f))}
                  className={`block min-h-11 w-full border-l-2 px-3 text-left text-sm break-all ${
                    fileKey(f) === sel ? 'border-cinnabar text-cinnabar' : 'border-line text-ink'
                  }`}
                >
                  {f.name}
                </button>
              ))}
            </div>
          ))}
        </div>
      </nav>

      <div className="min-w-0">
        {parsed && !parsed.ok && <p className="border-l-2 border-cinnabar pl-3 text-cinnabar">{parsed.error}</p>}

        {meta && (
          <>
            <h3 className={section}>frontmatter</h3>
            <dl className="m-0 mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-ink-soft">description</dt>
              <dd className="m-0 break-words">{meta.description ?? '—'}</dd>
              <dt className="text-ink-soft">model</dt>
              <dd className="m-0">{meta.model ?? '—（运行时用 fast）'}</dd>
              <dt className="text-ink-soft">temperature</dt>
              <dd className="m-0">{meta.temperature ?? '—'}</dd>
              <dt className="text-ink-soft">output</dt>
              <dd className="m-0">{meta.output ?? '—'}</dd>
            </dl>
            <h3 className={section}>正文</h3>
            <pre className={`${pre} mb-4`}>{body || '（空）'}</pre>

            <h3 className={section}>系统提示（可选）</h3>
            <textarea
              className={`${inputCls} mb-4 min-h-24 py-2`}
              value={system}
              onChange={(e) => setSystem(e.target.value)}
            />

            <h3 className={section}>变量</h3>
            {names.length === 0 ? (
              <p className="mt-0 mb-4 text-sm text-ink-soft">正文里没有 {'{{变量}}'}。</p>
            ) : (
              <div className="mb-4 flex flex-col gap-3">
                {names.map((n) => (
                  <label key={n} className="block">
                    <span className="mb-1 block text-sm">
                      <code>{n}</code>
                      {rendered.missing.includes(n) && <span className="ml-2 text-xs text-cinnabar">未填写</span>}
                    </span>
                    <textarea
                      className={`${inputCls} min-h-11 py-2 ${rendered.missing.includes(n) ? 'border-cinnabar' : ''}`}
                      rows={2}
                      value={vars[n] ?? ''}
                      onChange={(e) => setVars((v) => ({ ...v, [n]: e.target.value }))}
                    />
                  </label>
                ))}
              </div>
            )}

            <h3 className={section}>渲染结果</h3>
            {rendered.missing.length > 0 && (
              <p className="mt-0 mb-2 border-l-2 border-cinnabar pl-3 text-sm text-cinnabar">
                缺少变量：{rendered.missing.join('、')}（保持原样发送）
              </p>
            )}
            <pre className={`${pre} mb-4`}>{rendered.text || '（空）'}</pre>

            <div className="mb-3 flex flex-wrap items-center gap-3">
              <button type="button" className={btnPrimaryCls} disabled={running} onClick={start}>
                {running ? '运行中…' : '运行'}
              </button>
              {running && (
                <button type="button" className={btnCls} onClick={() => abortRef.current?.abort()}>
                  取消
                </button>
              )}
              <span className="text-xs text-ink-soft">
                {meta.model ?? 'fast'} · {useObject ? `结构化输出（${meta.output}）` : '流式文本'}
              </span>
            </div>

            {running && <AiLoading text={run.text ? '模型正在输出' : '等待模型响应'} className="mb-2" />}
            <div role="status" aria-live="polite">
              {run.status === 'done' && (
                <p className="mt-0 mb-2 text-sm text-gold">
                  完成，耗时 {run.ms} ms
                  {run.usage?.totalTokens !== undefined && `，${run.usage.totalTokens} tokens（入 ${run.usage.inputTokens ?? '?'} / 出 ${run.usage.outputTokens ?? '?'}）`}
                  {run.note && `；${run.note}`}
                </p>
              )}
              {run.status === 'error' && (
                <div className="mb-2 border-l-2 border-cinnabar pl-3 text-sm text-cinnabar">
                  <p className="m-0 break-words">
                    {run.message}
                    {run.needSettings && (
                      <>
                        {' '}
                        <a className="text-gold underline" href="#/settings">
                          去设置页
                        </a>
                      </>
                    )}
                  </p>
                  {run.issues && (
                    <ul className="mt-1 mb-0">
                      {run.issues.map((i, k) => (
                        <li key={k} className="break-words">
                          {i}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {run.status !== 'idle' && <pre className={pre}>{run.text || '（暂无输出）'}</pre>}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
