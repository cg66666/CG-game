// 存档：备份 / 恢复 / 导出 / 导入。存档就是 localStorage 里 SAVE_KEY 那一项（zustand persist 的格式）。
import { useRef, useState, useSyncExternalStore } from 'react'
import { applyFileSave, fetchFileSave, getFileSaveStatus, markLocalChanged, subscribeFileSaveStatus, uploadNow } from '../game/fileSave'
import { SAVE_KEY } from '../game/store'
import { btnCls } from '../ui'
import { Notice, Section } from './common'

const BACKUP_KEY = 'cg-game:save-backup'
const BACKUP_AT_KEY = 'cg-game:save-backup-at'

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** 检查一份存档文本能不能读：返回错误说明，没问题返回 null */
function validateSave(text: string): string | null {
  let o: unknown
  try {
    o = JSON.parse(text)
  } catch {
    return '不是合法的 JSON'
  }
  const st = (o as { state?: { game?: { version?: unknown; realm?: { realmId?: unknown }; time?: unknown }; entries?: unknown } } | null)?.state
  if (!st?.game || st.game.version !== 1 || typeof st.game.realm?.realmId !== 'string' || !st.game.time) return '不是本游戏的存档（缺少 state.game）'
  if (!Array.isArray(st.entries)) return '不是本游戏的存档（缺少 state.entries）'
  return null
}

const fmtTime = (iso: string | null): string => {
  if (!iso) return '无'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('zh-CN', { hour12: false })
}

/** 文件存档状态一行字 */
function fileStatusText(st: ReturnType<typeof getFileSaveStatus>): string {
  if (st.connected === false) return '文件存档未连接（没跑开发服务）：存档只在本机浏览器里'
  if (st.connected === null) return '文件存档：检测中…'
  const t = st.lastSavedAt ? new Date(st.lastSavedAt).toLocaleTimeString('zh-CN', { hour12: false }) : null
  const base = t ? `已自动存到 saves/save.json · ${t}` : '文件存档已连接，等待第一次保存'
  return st.error ? `${base}（最近一次保存失败：${st.error}）` : base
}

export function SaveSection() {
  const [backupAt, setBackupAt] = useState<string | null>(() => (read(BACKUP_KEY) ? read(BACKUP_AT_KEY) ?? '时间未知' : null))
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const fileStatus = useSyncExternalStore(subscribeFileSaveStatus, getFileSaveStatus)

  /** 写进存档位后重新载入页面，让 store 从存档里重新读（战斗、待选事件等内存状态也一并清掉） */
  const applyAndReload = (text: string) => {
    try {
      localStorage.setItem(SAVE_KEY, text)
      markLocalChanged() // 让文件存档也跟上：重新载入后会把这份传到文件
    } catch {
      setResult({ ok: false, text: '写入失败（浏览器禁止写入本地存储）' })
      return
    }
    location.reload()
  }

  const backup = () => {
    const raw = read(SAVE_KEY)
    if (!raw) return setResult({ ok: false, text: '当前没有存档可备份（本地存储不可用或还没存过）' })
    try {
      const at = new Date().toISOString()
      localStorage.setItem(BACKUP_KEY, raw)
      localStorage.setItem(BACKUP_AT_KEY, at)
      setBackupAt(at)
      setResult({ ok: true, text: `已备份到本机（${fmtTime(at)}）` })
    } catch {
      setResult({ ok: false, text: '备份失败（浏览器禁止写入本地存储，或空间不足）' })
    }
  }

  const restore = () => {
    const raw = read(BACKUP_KEY)
    if (!raw) return setResult({ ok: false, text: '还没有备份' })
    const err = validateSave(raw)
    if (err) return setResult({ ok: false, text: `备份无法使用：${err}` })
    if (!window.confirm(`确定用备份（${fmtTime(backupAt)}）覆盖当前存档吗？当前进度将丢失，页面会重新载入。`)) return
    applyAndReload(raw)
  }

  const saveToFile = async () => {
    setResult(null)
    const ok = await uploadNow()
    const st = getFileSaveStatus()
    setResult(ok ? { ok: true, text: '已存到 saves/save.json' } : { ok: false, text: `存到文件失败：${st.error ?? '没有存档，或文件存档服务不可用（没跑 pnpm dev）'}` })
  }

  const reloadFromFile = async () => {
    const file = await fetchFileSave()
    if (file === 'unavailable') return setResult({ ok: false, text: '文件存档未连接（没跑开发服务），无法读取' })
    if (!file) return setResult({ ok: false, text: 'saves/save.json 还不存在' })
    const err = validateSave(JSON.stringify(file.save))
    if (err) return setResult({ ok: false, text: `文件存档无法使用：${err}` })
    if (!window.confirm(`确定用文件存档（${fmtTime(file.savedAt)}）覆盖当前存档吗？当前进度将丢失（本机原存档会另留一份），页面会重新载入。`)) return
    if (!applyFileSave(file)) return setResult({ ok: false, text: '写入失败（浏览器禁止写入本地存储）' })
    location.reload()
  }

  const exportSave = () => {
    const raw = read(SAVE_KEY)
    if (!raw) return setResult({ ok: false, text: '当前没有存档可导出' })
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
    const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `cg-game-save-${stamp}.json`
    a.click()
    URL.revokeObjectURL(url)
    setResult({ ok: true, text: '已导出存档文件' })
  }

  const importSave = async (file: File | undefined) => {
    if (!file) return
    const text = await file.text()
    const err = validateSave(text)
    if (err) return setResult({ ok: false, text: `导入失败：${err}` })
    if (!window.confirm(`确定导入「${file.name}」覆盖当前存档吗？当前进度将丢失，页面会重新载入。`)) return
    applyAndReload(text)
  }

  return (
    <Section title="存档" hint={`备份只存在本机浏览器。当前备份：${fmtTime(backupAt)}`}>
      <p className="m-0 text-xs leading-relaxed text-ink-soft">{fileStatusText(fileStatus)}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnCls} onClick={backup}>
          备份到本机
        </button>
        <button type="button" className={btnCls} disabled={!backupAt} onClick={restore}>
          从备份恢复
        </button>
        <button type="button" className={btnCls} onClick={() => void saveToFile()}>
          立即存到文件
        </button>
        <button type="button" className={btnCls} onClick={() => void reloadFromFile()}>
          从文件重新读取
        </button>
        <button type="button" className={btnCls} onClick={exportSave}>
          导出存档
        </button>
        <button type="button" className={btnCls} onClick={() => fileRef.current?.click()}>
          导入存档
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          aria-label="选择要导入的存档文件"
          className="sr-only"
          onChange={(e) => {
            void importSave(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </div>
      <Notice result={result} />
    </Section>
  )
}
