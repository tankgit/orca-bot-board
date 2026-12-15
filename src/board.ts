// Reads every bot's items through the `orca` CLI and folds them into one snapshot.
// Pure apart from the injected `run`, so tests can drive it without a real Orca.

export type RunCli = (args: string[]) => Promise<string>

export interface BoardBot {
  id: string
  name: string
  paused: boolean
  /** Set when this bot's items could not be read; the other bots still load. */
  error?: string
}

export interface BoardItem {
  uid: string
  number: number
  bot: string
  title: string
  status: string
  description: string | null
  doneMeans: string | null
  /** The owner bot's id, for the orca://bot/<botId>?botItem=<number> deep link. */
  botId: string | null
  question: {
    eventId: string | null
    gist: string | null
    text: string | null
    decisions: { question: string; replies: { label: string; recommended: boolean }[] }[]
  } | null
  wait: { text: string | null; at: number | null } | null
  closeNote: string | null
  assignee: string | null
  madeBy: string | null
  snoozedUntil: number | null
  createdAt: number | null
  updatedAt: number | null
  closedAt: number | null
}

export interface BoardSnapshot {
  ok: boolean
  fetchedAt: number
  tookMs: number
  bots: BoardBot[]
  items: BoardItem[]
  /** A failure that stopped the whole load (e.g. the CLI is missing or `bot list` failed). */
  error?: string
}

const MAX_PAGES = 10

type Json = Record<string, unknown>

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function nameOf(value: unknown): string | null {
  if (value && typeof value === 'object') return str((value as Json).name)
  return null
}

/** The CLI prints `{ ok, result }` or `{ ok: false, error: { code, message } }`. */
export function parseCli(stdout: string): Json {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new Error('orca CLI printed something that is not JSON')
  }
  const envelope = parsed as Json
  if (!envelope || envelope.ok !== true) {
    const error = (envelope?.error ?? {}) as Json
    throw new Error(str(error.message) ?? str(error.code) ?? 'orca CLI reported an error')
  }
  return (envelope.result ?? {}) as Json
}

export function slimItem(raw: Json, bot: string, botId: string | null = null): BoardItem {
  const q = raw.question as Json | null | undefined
  const w = raw.wait as Json | null | undefined
  const decisions = Array.isArray(q?.decisions)
    ? (q!.decisions as Json[])
        .filter((d) => d && typeof d === 'object')
        .map((d) => ({
          question: str(d.question) ?? '',
          replies: (Array.isArray(d.replies) ? (d.replies as Json[]) : [])
            .map((r) => ({ label: str(r?.label) ?? '', recommended: r?.recommended === true }))
            .filter((r) => r.label)
        }))
    : []
  return {
    uid: String(raw.uid ?? `${bot}#${raw.number}`),
    number: num(raw.number) ?? 0,
    bot,
    title: str(raw.title) ?? '(untitled)',
    status: str(raw.status) ?? 'unknown',
    description: str(raw.description),
    doneMeans: str(raw.doneMeans),
    botId: (raw.owner && typeof raw.owner === 'object' ? str((raw.owner as Json).botId) : null) ?? botId,
    question: q ? { eventId: str(q.eventId), gist: str(q.gist), text: str(q.text), decisions } : null,
    wait: w ? { text: str(w.text), at: num(w.at) } : null,
    closeNote: str(raw.closeNote) ?? nameOf(raw.closeNote),
    assignee: nameOf(raw.assignee),
    madeBy: nameOf(raw.madeBy),
    snoozedUntil: num(raw.snoozedUntil),
    createdAt: num(raw.createdAt),
    updatedAt: num(raw.updatedAt) ?? num(raw.lastActivityAt),
    closedAt: num(raw.closedAt)
  }
}

async function loadBotItems(run: RunCli, bot: string, botId: string | null): Promise<BoardItem[]> {
  const items: BoardItem[] = []
  let cursor: string | null = null
  for (let page = 0; page < MAX_PAGES; page++) {
    const args = ['bot', 'item', 'list', '--bot', bot, '--all', '--limit', '100', '--json']
    if (cursor) args.push('--cursor', cursor)
    const result = parseCli(await run(args))
    const raw = Array.isArray(result.items) ? (result.items as Json[]) : []
    for (const item of raw) items.push(slimItem(item, bot, botId))
    cursor = str(result.nextCursor)
    if (!cursor || raw.length === 0) break
  }
  return items
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function loadBoard(run: RunCli, now: () => number = Date.now): Promise<BoardSnapshot> {
  const started = now()
  let botsRaw: Json[]
  try {
    const result = parseCli(await run(['bot', 'list', '--json']))
    botsRaw = Array.isArray(result.bots) ? (result.bots as Json[]) : []
  } catch (error) {
    return { ok: false, fetchedAt: now(), tookMs: now() - started, bots: [], items: [], error: message(error) }
  }
  const bots: BoardBot[] = botsRaw
    .map((b) => ({ id: String(b.id ?? b.name), name: str(b.name) ?? '', paused: b.paused === true }))
    .filter((b) => b.name)
  const perBot = await Promise.all(
    bots.map(async (bot) => {
      try {
        return await loadBotItems(run, bot.name, bot.id)
      } catch (error) {
        bot.error = message(error)
        return []
      }
    })
  )
  return { ok: true, fetchedAt: now(), tookMs: now() - started, bots, items: perBot.flat() }
}

const BOT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const ITEM_NUMBER_RE = /^[1-9]\d{0,9}$/

/** Orca's deep link to one bot item, or null when the parts are not what Orca accepts. */
export function itemDeepLink(botId: unknown, number: unknown): string | null {
  if (typeof botId !== 'string' || !BOT_ID_RE.test(botId)) return null
  const n = typeof number === 'number' ? String(number) : typeof number === 'string' ? number : ''
  if (!ITEM_NUMBER_RE.test(n)) return null
  return `orca://bot/${botId}?botItem=${n}`
}
