// Bot Board's worker: answers the panel's board.load / board.refresh with every bot's items,
// read (never written) through the local `orca` CLI, plus each bot's avatar (src/avatars.ts).
import type { OrcaWorkerApi } from 'orca/worker'
import { itemDeepLink, loadBoard, type BoardSnapshot, type RunCli } from './board'
import { makeRunner, openWithSystem, type OpenUrl } from './cli'
import { createAvatarLoader } from './avatars'
import './protocol'

const CACHE_MS = 15_000

export function createBoardService(run: RunCli, now: () => number = Date.now) {
  let cached: BoardSnapshot | null = null
  let inflight: Promise<BoardSnapshot> | null = null
  return async (force: boolean): Promise<BoardSnapshot> => {
    if (!force && cached?.ok && now() - cached.fetchedAt < CACHE_MS) return cached
    if (!inflight) {
      inflight = loadBoard(run, now)
        .catch((error): BoardSnapshot => ({
          ok: false,
          fetchedAt: now(),
          tookMs: 0,
          bots: [],
          items: [],
          error: error instanceof Error ? error.message : String(error)
        }))
        .then((snapshot) => {
          cached = snapshot
          return snapshot
        })
        .finally(() => {
          inflight = null
        })
    }
    return inflight
  }
}

export function createOpenItem(open: OpenUrl) {
  return async (input: unknown): Promise<{ ok: boolean; error?: string }> => {
    const { botId, number } = (input ?? {}) as { botId?: unknown; number?: unknown }
    const url = itemDeepLink(botId, number)
    if (!url) return { ok: false, error: 'bad_item' }
    try {
      await open(url)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
}

/** One avatar scan at a time; callers that arrive during a scan share it. */
export function shareInflight<T>(load: () => Promise<T>): () => Promise<T> {
  let inflight: Promise<T> | null = null
  return () => (inflight ||= load().finally(() => (inflight = null)))
}

export default function activate(
  orca: OrcaWorkerApi,
  run: RunCli = makeRunner(),
  open: OpenUrl = openWithSystem,
  avatars: () => Promise<Record<string, string>> = createAvatarLoader()
): void {
  const board = createBoardService(run)
  const openItem = createOpenItem(open)
  const loadAvatars = shareInflight(avatars)
  orca.panels.handle('board.load', async (input) => board(Boolean(input?.force)))
  orca.panels.handle('board.refresh', async () => board(true))
  orca.panels.handle('board.openItem', async (input) => openItem(input))
  orca.panels.handle('board.avatars', async () => ({ avatars: await loadAvatars().catch(() => ({})) }))
}
