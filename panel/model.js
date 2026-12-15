import { plainLine } from './markdown.js'
import { createI18n } from './i18n.js'

// Pure board logic shared by the panel (panel/board.js) and its tests. No DOM, no orca.
// Functions that produce words take an i18n object from ./i18n.js (English when left out).

const EN = createI18n('en')

export const BOT_COLORS = {
  Echo: '#c96f4a',
  Butler: '#2a9d8f',
  Sage: '#2f6f4e',
  Muse: '#e07a5f',
  Atlas: '#4a6fa5',
  Beval: '#5b5fc7'
}

const FALLBACK_COLORS = ['#8a6d3b', '#7b6bb0', '#3d8bbd', '#b5577b', '#5f8a3a']

export function botColor(name) {
  if (BOT_COLORS[name]) return BOT_COLORS[name]
  let hash = 0
  for (const ch of String(name)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length]
}

/** The board's columns; titles come from i18n (`col.<id>`), hints are Orca's status names. */
export const COLUMNS = [
  { id: 'needs', hint: 'needs-you' },
  { id: 'doing', hint: 'in-progress' },
  { id: 'waiting', hint: 'waiting · planned · snoozed' },
  { id: 'done', hint: 'done' }
]

/** How to draw a bot's badge: its avatar when Orca has one, else its colour and initial. */
export function avatarFor(bot, avatars) {
  const name = typeof bot === 'string' ? bot : (bot && bot.name) || ''
  const id = typeof bot === 'object' && bot ? bot.id : null
  const color = botColor(name)
  const src = id && avatars && typeof avatars[id] === 'string' && avatars[id].startsWith('data:image/') ? avatars[id] : null
  const initial = (Array.from(name.trim())[0] || '?').toUpperCase()
  return { src, color, initial }
}

export const DONE_LIMIT = 8

/** Which column an item goes in, or null for items the board hides (canceled). */
export function columnOf(item, now = Date.now()) {
  const status = String(item.status || '').toLowerCase().replace(/-/g, '_')
  if (status === 'canceled' || status === 'cancelled') return null
  if (status === 'done') return 'done'
  if (status === 'snoozed' || (item.snoozedUntil && item.snoozedUntil > now)) return 'waiting'
  if (status === 'needs_you') return 'needs'
  if (status === 'in_progress') return 'doing'
  return 'waiting'
}

function firstLine(text) {
  if (!text) return ''
  for (const line of plainLine(String(text)).split('\n')) {
    const trimmed = line.trim()
    if (trimmed) return trimmed
  }
  return ''
}

/** One line under the title: the question, the wait, or the description. */
export function summaryOf(item) {
  const q = item.question
  if (q) {
    const d = q.decisions && q.decisions[0]
    const text = firstLine(typeof d === 'string' ? d : d && d.question) || firstLine(q.gist) || firstLine(q.text)
    if (text) return text
  }
  if (item.status === 'done' && item.closeNote) return firstLine(item.closeNote)
  if (item.wait && item.wait.text) return firstLine(item.wait.text)
  return firstLine(item.description)
}

export function sortTime(item) {
  if (item.status === 'done') return item.closedAt || item.updatedAt || 0
  return item.updatedAt || item.createdAt || 0
}

export function relTime(at, now = Date.now(), i18n = EN) {
  return i18n.relTime(at, now)
}

export function matches(item, { bot, query }) {
  if (bot && bot !== 'all' && item.bot !== bot) return false
  const q = (query || '').trim().toLowerCase()
  if (!q) return true
  if (q.replace(/^#/, '') === String(item.number)) return true
  return [item.title, item.bot, item.description].some((t) => t && t.toLowerCase().includes(q))
}

/** Items grouped into the four columns, newest first; done is cut to DONE_LIMIT unless showAll. */
export function groupByColumn(items, now = Date.now(), { showAllDone = false } = {}) {
  const groups = { needs: [], doing: [], waiting: [], done: [] }
  for (const item of items) {
    const col = columnOf(item, now)
    if (col) groups[col].push(item)
  }
  for (const key of Object.keys(groups)) groups[key].sort((a, b) => sortTime(b) - sortTime(a))
  const doneTotal = groups.done.length
  if (!showAllDone) groups.done = groups.done.slice(0, DONE_LIMIT)
  return { groups, doneTotal }
}

/** Per-bot counts of what the board shows (canceled left out). */
export function countByBot(items, now = Date.now()) {
  const counts = {}
  for (const item of items) {
    const col = columnOf(item, now)
    if (!col) continue
    const c = (counts[item.bot] ||= { total: 0, needs: 0, doing: 0, waiting: 0, done: 0 })
    c.total++
    c[col]++
  }
  return counts
}

/** The question to show: its text without the trailing quick-reply list Orca appends
 *  ("   - label (recommended)"), since replies happen in Orca itself. */
export function questionText(q) {
  if (!q) return ''
  const labels = new Set()
  for (const d of q.decisions || []) for (const r of (d && d.replies) || []) if (r && r.label) labels.add(r.label.trim())
  const raw = q.text || q.gist || (q.decisions || []).map((d) => d && d.question).filter(Boolean).join('\n\n')
  if (!raw) return ''
  const isOption = (line) => {
    const m = line.match(/^\s*[-*+]\s+(.*?)\s*(\((?:recommended|推荐)\))?\s*$/i)
    return Boolean(m && (labels.has(m[1].trim()) || (labels.size === 0 && m[2])))
  }
  return String(raw)
    .split('\n')
    .filter((line) => !isOption(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// ---------- refreshing ----------

/** One load at a time. A forced request that lands while a cached one runs queues one forced
 *  re-read after it; `shown()` (panel opened, made visible or focused) forces a re-read but
 *  collapses the burst of events one return fires (mount + visibilitychange + focus). */
export function createRefresher(fetch, { now = Date.now, shownGapMs = 2000 } = {}) {
  let inflight = null
  let inflightForce = false
  let queued = false
  let lastShown = -Infinity
  function run(force = false) {
    if (inflight) {
      if (force && !inflightForce) queued = true
      return inflight
    }
    inflightForce = force
    inflight = (async () => {
      try {
        return await fetch(force)
      } finally {
        inflight = null
        if (queued) {
          queued = false
          void run(true)
        }
      }
    })()
    return inflight
  }
  function shown() {
    const t = now()
    if (t - lastShown < shownGapMs) return inflight || Promise.resolve()
    lastShown = t
    return run(true)
  }
  return {
    run,
    shown,
    get busy() {
      return inflight !== null
    }
  }
}

/** What a re-render depends on: equal keys mean a refresh can leave the board untouched. */
export function snapshotKey(snap) {
  if (!snap) return ''
  return JSON.stringify([snap.bots, snap.items])
}

// ---------- expanded card ----------

/** A done-criteria text as a Markdown checklist: kept as written when it already has a list,
 *  otherwise split on lines and full-width semicolons into one point each. */
export function criteriaMarkdown(text) {
  const raw = String(text || '').trim()
  if (!raw) return ''
  if (/^\s*([-*+]|\d+[.)])\s+/m.test(raw)) return raw
  const points = raw
    .split(/\n+|；/)
    .map((s) => s.trim().replace(/[。;；]$/, ''))
    .filter(Boolean)
  return points.map((p) => `- ${p}`).join('\n')
}

/** The expanded card's blocks, in reading order. Each has a `kind` the panel styles:
 *  ask / wait / close are highlighted, desc is body text, criteria a checklist, info a key-value grid. */
export function detailSections(item, now = Date.now(), i18n = EN) {
  const { t } = i18n
  const sections = []
  if (item.question && item.status === 'needs_you') {
    sections.push({ kind: 'ask', label: t('sec.ask'), text: questionText(item.question) })
  }
  if (item.wait && item.wait.text) {
    sections.push({ kind: 'wait', label: t('sec.wait'), text: item.wait.text, note: item.wait.at ? i18n.relTime(item.wait.at, now) : '' })
  }
  if (item.description) sections.push({ kind: 'desc', label: t('sec.desc'), text: item.description })
  if (item.doneMeans) sections.push({ kind: 'criteria', label: t('sec.criteria'), text: criteriaMarkdown(item.doneMeans) })
  if (item.closeNote) sections.push({ kind: 'close', label: t('sec.close'), text: item.closeNote, note: item.closedAt ? i18n.relTime(item.closedAt, now) : '' })
  const rows = [{ key: t('info.status'), value: i18n.status(item.status), tone: columnOf(item, now) || 'waiting' }]
  if (item.assignee) rows.push({ key: t('info.assignee'), value: item.assignee })
  if (item.madeBy && item.madeBy !== item.bot) rows.push({ key: t('info.madeBy'), value: item.madeBy })
  if (item.snoozedUntil && item.snoozedUntil > now) rows.push({ key: t('info.snoozedUntil'), value: i18n.dateTime(item.snoozedUntil) })
  if (item.createdAt) rows.push({ key: t('info.created'), value: i18n.dateTime(item.createdAt) })
  if (item.updatedAt && item.status !== 'done') rows.push({ key: t('info.updated'), value: i18n.relTime(item.updatedAt, now) })
  if (item.closedAt && item.status === 'done') rows.push({ key: t('info.closed'), value: i18n.dateTime(item.closedAt) })
  sections.push({ kind: 'info', label: t('sec.info'), rows })
  return sections
}
