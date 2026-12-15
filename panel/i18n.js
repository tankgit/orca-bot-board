// UI strings by locale. The board follows Orca's UI language (`orca.locale`), then the browser's,
// and the person can pin one from the header. Item content (titles, questions, notes) is data and
// is never translated; only the board's own words go through here.
import en from './locales/en.js'
import zhCN from './locales/zh-CN.js'

/** Add a language: one dictionary file in ./locales and one line here. */
export const LOCALES = { en, 'zh-CN': zhCN }
export const FALLBACK_LOCALES = ['en', 'zh-CN']

/** The best supported locale for a list of BCP-47 tags (first match wins), else English.
 *  Exact tag first, then same language with any region/script (zh-Hans, zh-TW → zh-CN). */
export function resolveLocale(candidates) {
  const keys = Object.keys(LOCALES)
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.trim()) continue
    const tag = raw.trim().replace(/_/g, '-').toLowerCase()
    const exact = keys.find((k) => k.toLowerCase() === tag)
    if (exact) return exact
    const lang = tag.split('-')[0]
    const sameLang = keys.find((k) => k.toLowerCase().split('-')[0] === lang)
    if (sameLang) return sameLang
  }
  return 'en'
}

/** The locale to use: a pinned choice ('auto' or empty means none), then Orca's, then the browser's. */
export function pickLocale({ pinned, orca, browser = [] } = {}) {
  if (pinned && pinned !== 'auto' && LOCALES[pinned]) return pinned
  return resolveLocale([orca, ...browser])
}

function fill(text, vars) {
  return vars ? text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k]))) : text
}

export function createI18n(locale = 'en') {
  const tag = LOCALES[locale] ? locale : 'en'
  const chain = [LOCALES[tag], ...FALLBACK_LOCALES.filter((l) => l !== tag).map((l) => LOCALES[l])]
  const t = (key, vars) => {
    for (const dict of chain) if (typeof dict[key] === 'string') return fill(dict[key], vars)
    return key
  }
  const dayFmt = new Intl.DateTimeFormat(tag, { month: 'numeric', day: 'numeric' })
  const yearFmt = new Intl.DateTimeFormat(tag, { year: 'numeric', month: 'numeric', day: 'numeric' })
  const timeFmt = new Intl.DateTimeFormat(tag, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const fullFmt = new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeStyle: 'short' })
  return {
    locale: tag,
    t,
    /** A known status's label, or the raw status for one this board does not know. */
    status: (s) => (s && typeof LOCALES.en[`status.${s}`] === 'string' ? t(`status.${s}`) : String(s ?? '')),
    /** Short relative time for cards and the header: just now, 32m ago, 5h ago, 3d ago, then a date. */
    relTime(at, now = Date.now()) {
      if (!at) return ''
      const s = Math.max(0, Math.round((now - at) / 1000))
      if (s < 45) return t('time.now')
      const m = Math.round(s / 60)
      if (m < 60) return t('time.minutes', { n: m })
      const h = Math.round(m / 60)
      if (h < 24) return t('time.hours', { n: h })
      const d = Math.round(h / 24)
      if (d < 30) return t('time.days', { n: d })
      const date = new Date(at)
      return (date.getFullYear() === new Date(now).getFullYear() ? dayFmt : yearFmt).format(date)
    },
    /** Month, day and 24-hour time, for the details grid. */
    dateTime: (at) => timeFmt.format(new Date(at)),
    /** A long form for tooltips. */
    fullDate: (at) => fullFmt.format(new Date(at))
  }
}
