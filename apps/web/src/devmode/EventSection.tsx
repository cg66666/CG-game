// 事件：强制游历事件（引擎 EventOverrides：模块、内容）和交易的强制项（来人在掷事件时映射成强制交易内容；讨价只存设置，交易模块通过 activeDev() 读）。
import { EVENT_TABLE, EVENT_TYPES, listEventContents, type EventType } from '@cg-game/engine'
import { inputCls } from '../ui'
import { Field, Section } from './common'
import type { DevSettings } from './settings'
import { updateDevSettings, useDevSettings } from './useDevSettings'

const WHO_OPTIONS: { value: NonNullable<DevSettings['tradeWho']>; label: string }[] = [
  { value: 'normal', label: '普通行商' },
  { value: 'bandit', label: '劫匪假扮' },
  { value: 'mystic', label: '神秘商人' },
]
const HAGGLE_OPTIONS: { value: NonNullable<DevSettings['tradeHaggle']>; label: string }[] = [
  { value: 'yes', label: '强制可讨价' },
  { value: 'no', label: '强制不可讨价' },
]

export function EventSection() {
  const dev = useDevSettings()
  return (
    <Section title="事件" hint="游历 / 赶路时生效；强制了模块或内容，事件的「可避免」仍按内容表处理">
      <label className="flex min-h-11 items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1.5 size-4 accent-cinnabar"
          checked={dev.alwaysEvent}
          onChange={(e) => updateDevSettings({ alwaysEvent: e.target.checked })}
        />
        <span>
          <span className="block">每次都遇事</span>
          <span className="block text-xs text-ink-soft">赶路每次移动都遇事；游历第一年就遇事</span>
        </span>
      </label>
      <Field label="强制事件类型">
        <select
          className={inputCls}
          value={dev.forceEvent ?? ''}
          onChange={(e) => updateDevSettings({ forceEvent: e.target.value === '' ? null : (e.target.value as EventType), forceContent: null })}
        >
          <option value="">正常掷</option>
          {EVENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {EVENT_TABLE[t].name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="强制内容">
        <select
          className={inputCls}
          value={dev.forceEvent ? dev.forceContent ?? '' : ''}
          disabled={!dev.forceEvent}
          onChange={(e) => updateDevSettings({ forceContent: e.target.value === '' ? null : e.target.value })}
        >
          <option value="">{dev.forceEvent ? '按内容表抽' : '先选强制事件类型'}</option>
          {dev.forceEvent &&
            listEventContents(dev.forceEvent).map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
                {c.container ? '（子项随机）' : ''}
              </option>
            ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="交易：来人">
          <select
            className={inputCls}
            value={dev.tradeWho ?? ''}
            onChange={(e) => updateDevSettings({ tradeWho: e.target.value === '' ? null : (e.target.value as DevSettings['tradeWho']) })}
          >
            <option value="">正常掷</option>
            {WHO_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="交易：讨价">
          <select
            className={inputCls}
            value={dev.tradeHaggle ?? ''}
            onChange={(e) => updateDevSettings({ tradeHaggle: e.target.value === '' ? null : (e.target.value as DevSettings['tradeHaggle']) })}
          >
            <option value="">正常掷</option>
            {HAGGLE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Section>
  )
}
