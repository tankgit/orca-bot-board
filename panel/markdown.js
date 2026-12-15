// A small, safe Markdown renderer for item text. Everything is HTML-escaped first; only the
// tags below are ever produced, and links keep only http(s)/mailto targets.
// Supported: paragraphs and line breaks, # headings, **bold**, *italic*/_italic_, ~~strike~~,
// `code`, ``` fenced code, - / * / 1. lists (one level of nesting by indent), > quotes,
// [text](url), bare http(s) URLs and <url> autolinks. Raw HTML shows as text.

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** The URL if it is http(s) or mailto, else null. */
export function safeUrl(raw) {
  const url = String(raw || '').trim()
  if (/^https?:\/\/[^\s<>"']+$/i.test(url)) return url
  if (/^mailto:[^\s<>"']+$/i.test(url)) return url
  return null
}

function link(url, label) {
  const safe = safeUrl(url)
  if (!safe) return label
  return `<a href="${escapeHtml(safe)}" data-href="${escapeHtml(safe)}" rel="noreferrer">${label}</a>`
}

// Inline: works on raw text, escapes every piece it emits.
export function renderInline(text) {
  const out = []
  const codes = []
  // Pull code spans out first so nothing inside them is formatted.
  let src = String(text).replace(/`([^`\n]+)`/g, (_, code) => {
    codes.push(`<code>${escapeHtml(code)}</code>`)
    return `\u0000${codes.length - 1}\u0000`
  })
  const links = []
  src = src.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    links.push({ label, url })
    return `\u0001${links.length - 1}\u0001`
  })
  src = src.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi, (_, url) => {
    links.push({ label: url, url })
    return `\u0001${links.length - 1}\u0001`
  })
  let html = escapeHtml(src)
  html = html.replace(/(^|[\s(（])(https?:\/\/[^\s<>"'）)]+[^\s<>"'）).,;:!?，。；：！？])/g, (_, pre, url) => {
    const raw = url.replace(/&amp;/g, '&')
    return `${pre}${link(raw, url)}`
  })
  html = html
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+?)__/g, '<strong>$1</strong>')
    .replace(/~~([^~\n]+?)~~/g, '<del>$1</del>')
    .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\s][^_\n]*?)_(?![_\w])/g, '$1<em>$2</em>')
  html = html.replace(/\u0001(\d+)\u0001/g, (_, i) => link(links[i].url, renderInline(links[i].label)))
  html = html.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[i])
  out.push(html)
  return out.join('')
}

const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/

function renderList(lines) {
  // lines: [{ indent, ordered, text }]
  let html = ''
  let i = 0
  const build = (baseIndent) => {
    const ordered = lines[i].ordered
    let part = ordered ? '<ol>' : '<ul>'
    while (i < lines.length && lines[i].indent >= baseIndent) {
      if (lines[i].indent > baseIndent) {
        part = part.replace(/<\/li>$/, '') + build(lines[i].indent) + '</li>'
        continue
      }
      part += `<li>${renderInline(lines[i].text)}</li>`
      i++
    }
    return part + (ordered ? '</ol>' : '</ul>')
  }
  while (i < lines.length) html += build(lines[i].indent)
  return html
}

export function renderMarkdown(text) {
  if (text == null || text === '') return ''
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)\s*$/)
    if (fence) {
      const body = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++])
      i++
      const lang = fence[2] ? ` data-lang="${escapeHtml(fence[2])}"` : ''
      blocks.push(`<pre${lang}><code>${escapeHtml(body.join('\n'))}</code></pre>`)
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/)
    if (heading) {
      const level = Math.min(6, heading[1].length + 2)
      blocks.push(`<h${level}>${renderInline(heading[2])}</h${level}>`)
      i++
      continue
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push('<hr>')
      i++
      continue
    }
    if (/^\s*>/.test(line)) {
      const body = []
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''))
      blocks.push(`<blockquote>${renderMarkdown(body.join('\n'))}</blockquote>`)
      continue
    }
    if (LIST_RE.test(line)) {
      const items = []
      while (i < lines.length) {
        const m = lines[i].match(LIST_RE)
        if (m) {
          items.push({ indent: m[1].replace(/\t/g, '  ').length, ordered: /\d/.test(m[2]), text: m[3] })
          i++
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
          items[items.length - 1].text += '\n' + lines[i++].trim()
        } else break
      }
      const min = Math.min(...items.map((it) => it.indent))
      for (const it of items) it.indent -= min
      blocks.push(renderList(items.map((it) => ({ ...it, text: it.text }))).replace(/\n/g, '<br>'))
      continue
    }
    const para = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(```|~~~)/.test(lines[i]) &&
      !/^\s{0,3}#{1,6}\s/.test(lines[i]) &&
      !/^\s*>/.test(lines[i]) &&
      !LIST_RE.test(lines[i])
    ) {
      para.push(lines[i++])
    }
    blocks.push(`<p>${para.map(renderInline).join('<br>')}</p>`)
  }
  return blocks.join('')
}

/** One plain-text line (for card summaries): strips the common Markdown marks. */
export function plainLine(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
}
