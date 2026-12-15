// Bot Board panel: asks the worker for every bot's items and draws them read-only.
import {
  COLUMNS,
  DONE_LIMIT,
  avatarFor,
  columnOf,
  countByBot,
  createRefresher,
  detailSections,
  groupByColumn,
  matches,
  snapshotKey,
  sortTime,
  summaryOf
} from './model.js'
import { renderMarkdown } from './markdown.js'
import { LOCALES, createI18n, pickLocale } from './i18n.js'

const AUTO_REFRESH_MS = 60_000
const REQUEST_TIMEOUT_MS = 45_000
const COLUMN_COLORS = { needs: 'var(--needs)', doing: 'var(--doing)', waiting: 'var(--waiting)', done: 'var(--done)' }

const state = {
  snapshot: null,
  loading: false,
  error: null,
  view: 'status',
  bot: 'all',
  query: '',
  showAllDone: false,
  open: new Set(),
  avatars: {}
}

// Per-viewer conveniences only; the frame may refuse storage, so every access is guarded.
function remember(key, value) {
  try {
    localStorage.setItem(`bot-board:${key}`, value)
  } catch {}
}
function recall(key, fallback) {
  try {
    return localStorage.getItem(`bot-board:${key}`) ?? fallback
  } catch {
    return fallback
  }
}
state.view = recall('view', 'status') === 'bot' ? 'bot' : 'status'
state.bot = recall('bot', 'all')
// Small resized avatars from the worker, kept so the first paint already has them.
try {
  const cached = JSON.parse(recall('avatars', '{}'))
  if (cached && typeof cached === 'object') state.avatars = cached
} catch {}

// ---------- language ----------

let L = createI18n('en')
let t = L.t
function setLocale() {
  const pinned = recall('lang', 'auto')
  L = createI18n(pickLocale({ pinned, orca: window.orca?.locale, browser: navigator.languages || [navigator.language] }))
  t = L.t
  document.documentElement.lang = L.locale
}
setLocale()

const $ = (id) => document.getElementById(id)
const boardEl = $('board')
const chipsEl = $('chips')
const updatedEl = $('updated')
const refreshEl = $('refresh')
const noticeEl = $('notice')
const toastEl = $('toast')
const searchEl = $('search')

/** The page's fixed words (index.html): set here so they follow the chosen language. */
function applyStaticText() {
  document.title = t('app.title')
  document.querySelector('h1').textContent = t('app.title')
  searchEl.placeholder = t('search.placeholder')
  searchEl.setAttribute('aria-label', t('search.label'))
  document.querySelector('.seg').setAttribute('aria-label', t('view.label'))
  for (const button of document.querySelectorAll('.seg button')) button.textContent = t(`view.${button.dataset.view}`)
  chipsEl.setAttribute('aria-label', t('chips.label'))
  const label = `${t('lang.label')}: ${langSelect.selectedOptions[0]?.textContent || ''}`
  langWrap.title = label
  langSelect.setAttribute('aria-label', label)
}

const langWrap = $('lang')
const langSelect = $('lang-select')
function renderLangOptions() {
  const pinned = recall('lang', 'auto')
  langSelect.replaceChildren(
    el('option', { value: 'auto', text: t('lang.auto') }),
    ...Object.entries(LOCALES).map(([tag, dict]) => el('option', { value: tag, text: dict._name || tag }))
  )
  langSelect.value = LOCALES[pinned] ? pinned : 'auto'
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (key === 'style') for (const [k, v] of Object.entries(value)) node.style.setProperty(k, v)
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else node.setAttribute(key, value === true ? '' : value)
  }
  for (const child of children.flat()) if (child != null && child !== false) node.append(child)
  return node
}

// ---------- data ----------

// Every load goes through the refresher: one request at a time, a forced re-read queued behind a
// cached one, and a burst of "shown" events collapsed into one forced re-read.
async function fetchSnapshot(force) {
  state.loading = true
  renderToolbar()
  if (!state.snapshot) renderBoard()
  const before = snapshotKey(state.snapshot)
  const hadError = Boolean(state.error)
  try {
    if (!window.orca?.plugin?.request) throw new Error(t('error.noWorker'))
    const snapshot = await window.orca.plugin.request('board.load', { force }, { timeoutMs: REQUEST_TIMEOUT_MS })
    if (snapshot && snapshot.ok) {
      state.snapshot = snapshot
      state.error = null
    } else {
      state.error = snapshot?.error || t('error.loadFailed')
    }
  } catch (error) {
    const code = error && error.code ? `${error.code}: ` : ''
    state.error = `${code}${error && error.message ? error.message : String(error)}`
  } finally {
    state.loading = false
    // A silent refresh: when nothing the board draws changed, only the header updates, so
    // scroll, focus, text selection and open cards stay exactly as they were.
    if (before && snapshotKey(state.snapshot) === before && hadError === Boolean(state.error)) renderToolbar()
    else render()
    void fetchAvatars()
  }
}

// Avatars are asked for once per page and whenever a bot appears that has none yet; the worker
// keeps the resized pictures, so this is cheap.
let avatarsAsked = new Set()
async function fetchAvatars() {
  if (!window.orca?.plugin?.request) return
  const ids = (state.snapshot?.bots || []).map((b) => b.id)
  if (avatarsAsked.size && ids.every((id) => avatarsAsked.has(id))) return
  avatarsAsked = new Set(ids.length ? ids : ['*'])
  try {
    const result = await window.orca.plugin.request('board.avatars', undefined, { timeoutMs: 20_000 })
    const next = result && result.avatars && typeof result.avatars === 'object' ? result.avatars : {}
    if (JSON.stringify(next) === JSON.stringify(state.avatars)) return
    state.avatars = next
    remember('avatars', JSON.stringify(next))
    renderChips()
    renderBoard()
  } catch {}
}

const refresher = createRefresher(fetchSnapshot)
const load = (force = false) => refresher.run(force)

// ---------- header ----------

function visibleItems() {
  return state.snapshot ? state.snapshot.items.filter((i) => matches(i, state)) : []
}

function renderToolbar() {
  refreshEl.disabled = state.loading
  refreshEl.classList.toggle('spin', state.loading)
  refreshEl.title = state.loading ? t('header.refreshing') : t('header.refresh')
  refreshEl.setAttribute('aria-label', t('header.refresh'))
  updatedEl.classList.toggle('err', Boolean(state.error && state.snapshot))
  if (state.loading && !state.snapshot) updatedEl.textContent = t('header.loading')
  else if (state.loading) updatedEl.textContent = t('header.refreshing')
  else if (state.error && state.snapshot) updatedEl.textContent = t('header.stale', { time: L.relTime(state.snapshot.fetchedAt) })
  else if (state.snapshot) updatedEl.textContent = t('header.updated', { time: L.relTime(state.snapshot.fetchedAt) })
  else updatedEl.textContent = ''
  if (state.error && state.snapshot) updatedEl.title = state.error
  else updatedEl.removeAttribute('title')

  for (const button of document.querySelectorAll('.seg button')) {
    button.setAttribute('aria-selected', String(button.dataset.view === state.view))
  }
}

function renderChips() {
  chipsEl.replaceChildren()
  const snap = state.snapshot
  if (!snap) return
  const counts = countByBot(snap.items)
  const total = Object.values(counts).reduce((sum, c) => sum + c.total, 0)
  const chip = (id, label, n, bot) =>
    el(
      'button',
      {
        type: 'button',
        class: `chip${n === 0 ? ' empty' : ''}`,
        'aria-pressed': String(state.bot === id),
        title: id === 'all' ? t('chip.allTitle') : t('chip.only', { bot: label }),
        onclick: () => {
          state.bot = state.bot === id && id !== 'all' ? 'all' : id
          remember('bot', state.bot)
          render()
        }
      },
      bot ? badge(bot) : null,
      label,
      el('span', { class: 'n', text: String(n) })
    )
  chipsEl.append(chip('all', t('chip.all'), total))
  for (const bot of snap.bots) chipsEl.append(chip(bot.name, bot.name, counts[bot.name]?.total ?? 0, bot))
}

function renderNotice() {
  const broken = state.snapshot ? state.snapshot.bots.filter((b) => b.error) : []
  noticeEl.hidden = broken.length === 0
  noticeEl.textContent = broken.length
    ? t('notice.partial', { list: broken.map((b) => t('notice.item', { bot: b.name, error: b.error })).join(t('notice.sep')) })
    : ''
}

// ---------- bot badges ----------

/** A bot's avatar, round, or its colour with its initial when Orca has no picture for it. */
function botFor(name, botId) {
  return state.snapshot?.bots.find((b) => b.name === name) || { name, id: botId }
}
function badge(bot) {
  const { src, color, initial } = avatarFor(bot, state.avatars)
  const fallback = () => el('span', { class: 'av av-init', style: { '--c': color }, 'aria-hidden': 'true', text: initial })
  if (!src) return fallback()
  const img = el('img', { class: 'av', src, alt: '', 'aria-hidden': 'true', draggable: 'false', decoding: 'async', style: { '--c': color } })
  img.addEventListener('error', () => img.replaceWith(fallback()), { once: true })
  return img
}

// ---------- cards ----------

function card(item) {
  const col = columnOf(item) || 'waiting'
  const isOpen = state.open.has(item.uid)
  const summary = summaryOf(item)
  const status = L.status(item.status)
  const showStatus = item.status === 'planned' || item.status === 'snoozed' || (item.snoozedUntil && col === 'waiting' && item.status !== 'waiting')
  const when = sortTime(item)
  const toggle = () => {
    if (state.open.has(item.uid)) state.open.delete(item.uid)
    else state.open.add(item.uid)
    renderBoard()
  }
  return el(
    'div',
    {
      role: 'button',
      tabindex: '0',
      'data-uid': item.uid,
      'data-col': col,
      class: `card${isOpen ? ' open' : ''}`,
      style: { '--k': COLUMN_COLORS[col] },
      'aria-expanded': String(isOpen),
      onclick: toggle,
      onkeydown: (event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
        event.preventDefault()
        toggle()
        document.querySelector(`.card[data-uid="${CSS.escape(item.uid)}"]`)?.focus()
      }
    },
    el(
      'div',
      { class: 'meta' },
      badge(botFor(item.bot, item.botId)),
      el('span', { class: 'bot', text: item.bot }),
      el('span', { class: 'num', text: `#${item.number}` }),
      showStatus ? el('span', { class: 'status', text: status }) : null,
      el('span', { class: 'when', title: when ? L.fullDate(when) : '', text: L.relTime(when) }),
      openButton(item, 'icon')
    ),
    el('div', { class: 'title', text: item.title }),
    summary && !isOpen ? el('div', { class: 'sum', text: summary }) : null,
    isOpen ? details(item) : null
  )
}

// ---------- actions ----------

let toastTimer = 0
function toast(text, kind = 'ok') {
  toastEl.textContent = text
  toastEl.className = `toast ${kind}`
  toastEl.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toastEl.hidden = true), kind === 'err' ? 6000 : 2500)
}

const opening = new Set()
async function openInOrca(item, button) {
  if (opening.has(item.uid)) return
  opening.add(item.uid)
  if (button) button.disabled = true
  try {
    const result = await window.orca.plugin.request('board.openItem', { botId: item.botId, number: item.number }, { timeoutMs: 15_000 })
    if (result && result.ok) toast(t('toast.opened', { bot: item.bot, n: item.number }))
    else {
      const reason = result && result.error === 'bad_item' ? t('error.badItem') : (result && result.error) || t('error.unknown')
      toast(t('toast.openFailed', { error: reason }), 'err')
    }
  } catch (error) {
    toast(t('toast.openFailed', { error: error && error.message ? error.message : String(error) }), 'err')
  } finally {
    opening.delete(item.uid)
    if (button) button.disabled = false
  }
}

function openButton(item, kind, label = t('open.label')) {
  if (!item.botId) return null
  const icon = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  const button = el('button', {
    type: 'button',
    class: kind === 'icon' ? 'open-btn' : `act-btn${kind === 'primary' ? ' primary' : ''}`,
    title: t('open.title', { label, bot: item.bot, n: item.number }),
    'aria-label': `${label} ${item.bot} #${item.number}`,
    onclick: (event) => {
      event.stopPropagation()
      openInOrca(item, event.currentTarget)
    },
    onkeydown: (event) => event.stopPropagation()
  })
  button.innerHTML = icon
  if (kind !== 'icon') button.append(label)
  return button
}

function md(text) {
  const node = el('div', { class: 'md' })
  node.innerHTML = renderMarkdown(text) // renderMarkdown escapes everything it does not emit itself
  return node
}

const ICONS = {
  ask: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  wait: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  desc: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h10"/>',
  criteria: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  close: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'
}

function sectionHead(section) {
  const head = el('div', { class: 'sec-h' })
  head.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[section.kind]}</svg>`
  head.append(el('span', { class: 'sec-t', text: section.label }))
  if (section.note) head.append(el('span', { class: 'sec-note', text: section.note }))
  return head
}

function infoGrid(rows) {
  return el(
    'dl',
    { class: 'kv' },
    rows.map((row) =>
      el(
        'div',
        { class: 'kv-cell' },
        el('dt', { text: row.key }),
        el(
          'dd',
          {},
          row.tone ? el('span', { class: 'tag', style: { '--k': COLUMN_COLORS[row.tone] } }, el('span', { class: 'tag-dot' }), row.value) : row.value
        )
      )
    )
  )
}

function details(item) {
  const sections = detailSections(item, Date.now(), L)
  const asking = sections.some((s) => s.kind === 'ask')
  return el(
    'div',
    { class: 'details', onclick: (e) => e.stopPropagation(), onkeydown: (e) => e.stopPropagation() },
    sections.map((section) =>
      el(
        'section',
        { class: `sec sec-${section.kind}`, 'aria-label': section.label },
        sectionHead(section),
        section.kind === 'info'
          ? infoGrid(section.rows)
          : el(
              'div',
              { class: 'sec-b' },
              section.text ? md(section.text) : null,
              section.kind === 'ask' ? el('div', { class: 'ask-foot' }, openButton(item, 'primary', t('open.answer'))) : null
            )
      )
    ),
    asking ? null : el('div', { class: 'details-foot' }, openButton(item, 'secondary'))
  )
}

// ---------- views ----------

function stateView(kind, title, text, action) {
  return el(
    'div',
    { class: `state${kind === 'error' ? ' err' : ''}` },
    el('h2', { text: title }),
    text ? el('p', { text }) : null,
    action ? el('button', { type: 'button', onclick: action.run, text: action.label }) : null
  )
}

function statusView(items) {
  const { groups, doneTotal } = groupByColumn(items, Date.now(), { showAllDone: state.showAllDone })
  return el(
    'div',
    { class: 'cols' },
    COLUMNS.map((col) => {
      const list = groups[col.id]
      const total = col.id === 'done' ? doneTotal : list.length
      return el(
        'section',
        { class: 'col', 'aria-label': t(`col.${col.id}`) },
        el(
          'h3',
          { class: 'col-head', style: { '--k': COLUMN_COLORS[col.id] } },
          el('span', { class: 'bar' }),
          t(`col.${col.id}`),
          el('span', { class: 'count', text: String(total) }),
          el('span', { class: 'hint', text: col.hint })
        ),
        el(
          'div',
          { class: 'stack' },
          list.length ? list.map(card) : el('div', { class: 'col-empty', text: col.id === 'needs' ? t('empty.needs') : t('empty.col') }),
          col.id === 'done' && doneTotal > DONE_LIMIT
            ? el('button', {
                type: 'button',
                class: 'more',
                text: state.showAllDone ? t('done.collapse') : t('done.showAll', { n: doneTotal }),
                onclick: () => {
                  state.showAllDone = !state.showAllDone
                  renderBoard()
                }
              })
            : null
        )
      )
    })
  )
}

function botView(items) {
  const snap = state.snapshot
  const order = { needs: 0, doing: 1, waiting: 2, done: 3 }
  const bots = snap.bots.filter((b) => state.bot === 'all' || b.name === state.bot)
  return el(
    'div',
    { class: 'bots' },
    bots.map((bot) => {
      const mine = items
        .filter((i) => i.bot === bot.name && columnOf(i))
        .sort((a, b) => order[columnOf(a)] - order[columnOf(b)] || sortTime(b) - sortTime(a))
      const open = mine.filter((i) => columnOf(i) !== 'done')
      const done = mine.filter((i) => columnOf(i) === 'done')
      const doneShown = state.showAllDone ? done : done.slice(0, 3)
      const counts = { needs: 0, doing: 0, waiting: 0, done: done.length }
      for (const i of open) counts[columnOf(i)]++
      return el(
        'section',
        { class: 'col', 'aria-label': bot.name },
        el(
          'h3',
          { class: 'bot-head' },
          badge(bot),
          bot.name,
          el('span', { class: 'count', text: String(mine.length) }),
          el(
            'span',
            { class: 'pills' },
            ['needs', 'doing', 'waiting', 'done']
              .filter((k) => counts[k])
              .map((k) => el('span', { class: 'pill', style: { '--k': COLUMN_COLORS[k] }, text: t(`pill.${k}`, { n: counts[k] }) }))
          )
        ),
        el(
          'div',
          { class: 'stack' },
          bot.error ? el('div', { class: 'col-empty', text: t('bot.readFailed', { error: bot.error }) }) : null,
          !bot.error && mine.length === 0 ? el('div', { class: 'col-empty', text: t('bot.noItems') }) : null,
          open.map(card),
          doneShown.map(card),
          done.length > 3
            ? el('button', {
                type: 'button',
                class: 'more',
                text: state.showAllDone ? t('bot.doneCollapse') : t('bot.doneMore', { n: done.length - 3 }),
                onclick: () => {
                  state.showAllDone = !state.showAllDone
                  renderBoard()
                }
              })
            : null
        )
      )
    })
  )
}

function renderBoard() {
  const scroll = boardEl.scrollTop
  const focused = document.activeElement?.closest?.('.card[data-uid]')
  const focusUid = focused && boardEl.contains(focused) && document.activeElement === focused ? focused.dataset.uid : null
  boardEl.setAttribute('aria-busy', String(state.loading && !state.snapshot))
  let content
  if (!state.snapshot) {
    if (state.error && !state.loading) {
      content = stateView('error', t('state.errorTitle'), state.error, { label: t('state.retry'), run: () => load(true) })
    } else {
      content = el('div', { class: 'cols' }, COLUMNS.map(() => el('div', { class: 'stack' }, el('div', { class: 'skel' }), el('div', { class: 'skel' }))))
    }
  } else {
    const items = visibleItems()
    const shown = items.filter((i) => columnOf(i))
    if (state.snapshot.bots.length === 0) {
      content = stateView('empty', t('state.noBots'), t('state.noBotsText'))
    } else if (shown.length === 0 && (state.query || state.bot !== 'all')) {
      content = stateView('empty', t('state.noMatch'), state.query ? t('state.noMatchQuery', { q: state.query }) : t('state.noMatchBot', { bot: state.bot }), {
        label: t('state.clearFilters'),
        run: () => {
          state.query = ''
          state.bot = 'all'
          searchEl.value = ''
          remember('bot', 'all')
          render()
        }
      })
    } else if (shown.length === 0 && state.view === 'status') {
      content = stateView('empty', t('state.allEmpty'), t('state.allEmptyText'))
    } else {
      content = state.view === 'bot' ? botView(items) : statusView(items)
    }
  }
  boardEl.replaceChildren(content)
  boardEl.scrollTop = scroll
  if (focusUid) boardEl.querySelector(`.card[data-uid="${CSS.escape(focusUid)}"]`)?.focus({ preventScroll: true })
}

function render() {
  if (state.snapshot && state.bot !== 'all' && !state.snapshot.bots.some((b) => b.name === state.bot)) state.bot = 'all'
  renderToolbar()
  renderChips()
  renderNotice()
  renderBoard()
}

// ---------- wiring ----------

refreshEl.addEventListener('click', () => load(true))
langSelect.addEventListener('change', () => {
  remember('lang', langSelect.value)
  setLocale()
  renderLangOptions()
  applyStaticText()
  render()
})
// Markdown links: only http(s)/mailto ever get data-href; Orca asks before opening a new host.
boardEl.addEventListener('click', async (event) => {
  const a = event.target.closest && event.target.closest('a[data-href]')
  if (!a) return
  event.preventDefault()
  event.stopPropagation()
  try {
    const result = await window.orca.shell.openExternal(a.dataset.href)
    if (result && result.opened === false) toast(t('link.notOpened'), 'err')
  } catch (error) {
    toast(t('link.failed', { error: error && error.message ? error.message : String(error) }), 'err')
  }
})
searchEl.addEventListener('input', () => {
  state.query = searchEl.value
  renderBoard()
})
searchEl.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && searchEl.value) {
    searchEl.value = ''
    state.query = ''
    renderBoard()
  }
})
for (const button of document.querySelectorAll('.seg button')) {
  button.addEventListener('click', () => {
    state.view = button.dataset.view === 'bot' ? 'bot' : 'status'
    remember('view', state.view)
    render()
  })
}

// Fresh data every time the board comes into view. Orca's default (whenHidden: "close") reloads
// the page whenever the panel is shown, so the first load is forced past the worker's cache.
// Orca has no "shown" event for HTML panels, so a kept or still-open page also re-reads when it
// becomes visible again or gets focus back (e.g. after answering an item in Orca's own view).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void refresher.shown()
})
window.addEventListener('focus', () => void refresher.shown())
window.addEventListener('pageshow', (event) => {
  if (event.persisted) void refresher.shown()
})
setInterval(() => load(false), AUTO_REFRESH_MS)
// Keep "Updated 5m ago" and card times current between refreshes without refetching.
setInterval(() => {
  if (!state.loading) {
    renderToolbar()
    if (state.open.size === 0) renderBoard()
  }
}, 30_000)

renderLangOptions()
applyStaticText()
render()
void refresher.shown()
