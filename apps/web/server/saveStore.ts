// 存档文件的读写、校验与备份轮换：纯函数（只依赖 node:fs / node:path），接收存档目录参数，便于单独测试。
// 只认固定文件名 save.json 与 backups/ 子目录，不接受任何外部传入的路径。
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const SAVE_FILE = 'save.json'
export const BACKUP_DIR = 'backups'
/** 请求体 / 存档文件的大小上限（字节） */
export const MAX_SAVE_BYTES = 5 * 1024 * 1024
/** 最多保留几份备份 */
export const KEEP_BACKUPS = 10
/** 同一局游戏里，两次备份之间至少隔多久（毫秒）；换了新游戏（seed 变了）不受此限，总会备份 */
export const BACKUP_MIN_INTERVAL_MS = 5 * 60 * 1000

/** 文件里存的内容：savedAt 是上传时刻（ISO 字符串），save 是 localStorage 里 cg-game:save 那一项解析后的对象 */
export interface SaveEnvelope {
  savedAt: string
  save: { state: { game: Record<string, unknown>; entries: unknown[] } } & Record<string, unknown>
}

export type ParseResult = { ok: true; envelope: SaveEnvelope } | { ok: false; status: number; error: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 字节数（UTF-8），不依赖 Buffer 类型 */
export const byteLength = (s: string): number => new TextEncoder().encode(s).length

/** 校验请求体文本：大小、合法 JSON、形状（{ savedAt, save: { state: { game, entries } } }） */
export function parseSaveBody(text: string): ParseResult {
  if (byteLength(text) > MAX_SAVE_BYTES) return { ok: false, status: 413, error: '存档超过 5 MB 上限' }
  let o: unknown
  try {
    o = JSON.parse(text)
  } catch {
    return { ok: false, status: 400, error: '请求体不是合法的 JSON' }
  }
  if (!isObj(o)) return { ok: false, status: 400, error: '请求体必须是对象' }
  const { savedAt, save } = o
  if (typeof savedAt !== 'string' || Number.isNaN(new Date(savedAt).getTime())) return { ok: false, status: 400, error: 'savedAt 必须是时间字符串' }
  if (!isObj(save) || !isObj(save.state) || !isObj(save.state.game) || !Array.isArray(save.state.entries)) {
    return { ok: false, status: 400, error: 'save 不是本游戏的存档（缺少 state.game / state.entries）' }
  }
  return { ok: true, envelope: { savedAt, save: save as SaveEnvelope['save'] } }
}

/** 读存档文件原文；没有文件返回 null */
export function readSaveText(dir: string): string | null {
  const file = join(dir, SAVE_FILE)
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

const stampOf = (d: Date): string => d.toISOString().replace(/[:.]/g, '-') // 2026-12-08T03-04-05-123Z

/** 备份文件名里的时间戳 → 毫秒；解析不了返回 NaN */
function backupTime(name: string): number {
  const m = /^save-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/.exec(name)
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : NaN
}

const listBackups = (backupDir: string): string[] =>
  existsSync(backupDir)
    ? readdirSync(backupDir)
        .filter((n) => /^save-.*\.json$/.test(n))
        .sort() // 时间戳是定宽的 ISO 形式，字典序即时间序
    : []

const seedOf = (text: string): string | null => {
  try {
    const seed = (JSON.parse(text) as { save?: { state?: { game?: { seed?: unknown } } } }).save?.state?.game?.seed
    return typeof seed === 'string' ? seed : null
  } catch {
    return null
  }
}

export interface WriteOptions {
  now?: Date
  /** 备份最小间隔，默认 BACKUP_MIN_INTERVAL_MS；传 0 表示每次覆盖都备份 */
  minBackupIntervalMs?: number
  keepBackups?: number
}

export interface WriteResult {
  /** 本次新建的备份文件名（没备份为 null） */
  backup: string | null
  /** 因超出保留数量被删掉的旧备份 */
  pruned: string[]
}

/**
 * 写存档：先把旧的 save.json 备份（满足条件时），再写临时文件、rename 覆盖，最后把备份修剪到保留数量。
 * 备份条件：旧文件存在，并且 ① 还没有任何备份，或 ② 最近一份备份已超过最小间隔，或 ③ 新旧存档不是同一局（seed 不同，即开了新游戏）。
 */
export function writeSave(dir: string, envelope: SaveEnvelope, opts: WriteOptions = {}): WriteResult {
  const now = opts.now ?? new Date()
  const minInterval = opts.minBackupIntervalMs ?? BACKUP_MIN_INTERVAL_MS
  const keep = opts.keepBackups ?? KEEP_BACKUPS
  mkdirSync(dir, { recursive: true })
  const file = join(dir, SAVE_FILE)
  const backupDir = join(dir, BACKUP_DIR)
  const text = JSON.stringify(envelope)
  if (byteLength(text) > MAX_SAVE_BYTES) throw new Error('存档超过 5 MB 上限')

  let backup: string | null = null
  const old = readSaveText(dir)
  if (old !== null) {
    const names = listBackups(backupDir)
    const last = names.length ? backupTime(names[names.length - 1]) : NaN
    const newGame = seedOf(old) !== (envelope.save.state.game.seed as string | undefined)
    if (names.length === 0 || Number.isNaN(last) || now.getTime() - last >= minInterval || newGame) {
      mkdirSync(backupDir, { recursive: true })
      let name = `save-${stampOf(now)}.json`
      for (let i = 1; existsSync(join(backupDir, name)); i++) name = `save-${stampOf(now)}-${i}.json`
      copyFileSync(file, join(backupDir, name))
      backup = name
    }
  }

  const tmp = `${file}.tmp`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, file)

  const pruned: string[] = []
  const names = listBackups(backupDir)
  for (const n of names.slice(0, Math.max(0, names.length - keep))) {
    unlinkSync(join(backupDir, n))
    pruned.push(n)
  }
  return { backup, pruned }
}
