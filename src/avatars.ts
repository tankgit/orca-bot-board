// Bot avatars for the board: the picture each bot was given in Orca, read (never written) from
// Orca's bot folders (~/.orca/bots/<folder>/{bot.json, avatar.png}) and shrunk to a small PNG
// data URI. Uploaded avatars are ~0.5 MB at 800-1024 px; the board shows them at 16-20 px, so
// each one is resized once (macOS `sips`) and kept, in memory and in a temp-dir cache, keyed by
// the file's size and mtime. A bot without an avatar file is left out and the panel falls back
// to its colour and initial.
import { execFile } from 'node:child_process'
import { mkdir, readFile, readdir, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

export const AVATAR_PX = 64
/** Used as-is (no resize) only when this small, e.g. where `sips` is missing. */
const RAW_LIMIT = 96 * 1024
const FILES = ['avatar.png', 'avatar.jpg', 'avatar.jpeg', 'avatar.webp']
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }

/** Shrinks `src` into a PNG at `out`, at most `px` on its long side. Rejects when it cannot. */
export type Resize = (src: string, out: string, px: number) => Promise<void>

export const sipsResize: Resize = (src, out, px) =>
  new Promise((resolve, reject) => {
    if (process.platform !== 'darwin') {
      reject(new Error('resizing avatars needs macOS sips'))
      return
    }
    execFile('/usr/bin/sips', ['-Z', String(px), '-s', 'format', 'png', src, '--out', out], { timeout: 10_000 }, (error) =>
      error ? reject(error) : resolve()
    )
  })

export function botsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.BOT_BOARD_BOTS_DIR || join(homedir(), '.orca', 'bots')
}

export interface AvatarOptions {
  dir?: string
  cacheDir?: string
  resize?: Resize
}

type Entry = { key: string; uri: string | null }

/** Returns a loader: `() => { [botId]: dataUri }`. Unchanged files are served from memory. */
export function createAvatarLoader({ dir = botsDir(), cacheDir = join(tmpdir(), 'bot-board-avatars'), resize = sipsResize }: AvatarOptions = {}) {
  const memory = new Map<string, Entry>()

  async function one(folder: string): Promise<[string, string] | null> {
    let meta: { id?: unknown; avatar?: unknown }
    try {
      meta = JSON.parse(await readFile(join(folder, 'bot.json'), 'utf8'))
    } catch {
      return null
    }
    const id = typeof meta.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(meta.id) ? meta.id : null
    // `avatar: null` means the bot has no picture (Orca draws its own placeholder).
    if (!id || meta.avatar === null) return null
    for (const name of FILES) {
      const file = join(folder, name)
      let info
      try {
        info = await stat(file)
      } catch {
        continue
      }
      if (!info.isFile()) continue
      const key = `${file}:${info.size}:${Math.round(info.mtimeMs)}`
      const hit = memory.get(id)
      if (hit && hit.key === key) return hit.uri ? [id, hit.uri] : null
      const uri = await encode(file, info.size, `${id}-${info.size}-${Math.round(info.mtimeMs)}.png`)
      memory.set(id, { key, uri })
      return uri ? [id, uri] : null
    }
    return null
  }

  async function encode(file: string, size: number, cacheName: string): Promise<string | null> {
    const out = join(cacheDir, cacheName)
    try {
      return `data:image/png;base64,${(await readFile(out)).toString('base64')}`
    } catch {}
    try {
      await mkdir(cacheDir, { recursive: true })
      await resize(file, out, AVATAR_PX)
      return `data:image/png;base64,${(await readFile(out)).toString('base64')}`
    } catch {}
    if (size > RAW_LIMIT) return null
    const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase()
    try {
      return `data:${MIME[ext] ?? 'image/png'};base64,${(await readFile(file)).toString('base64')}`
    } catch {
      return null
    }
  }

  return async (): Promise<Record<string, string>> => {
    let names: string[]
    try {
      names = await readdir(dir)
    } catch {
      return {}
    }
    const found = await Promise.all(names.filter((n) => !n.startsWith('.')).map((n) => one(join(dir, n))))
    return Object.fromEntries(found.filter((pair): pair is [string, string] => pair !== null))
  }
}
