import { assert, test } from 'orca/testing'
// @ts-expect-error plain JS module without declarations
import { renderMarkdown, renderInline, safeUrl, plainLine } from '../panel/markdown.js'

test('escapes raw HTML everywhere', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n\n**<img src=x onerror=alert(1)>**\n\n`<b>`')
  assert.ok(!html.includes('<script'))
  assert.ok(!html.includes('<img'))
  assert.ok(html.includes('&lt;script&gt;'))
  assert.ok(html.includes('<strong>&lt;img src=x onerror=alert(1)&gt;</strong>'))
  assert.ok(html.includes('<code>&lt;b&gt;</code>'))
})

test('only http(s) and mailto links become anchors', () => {
  assert.equal(safeUrl('javascript:alert(1)'), null)
  assert.equal(safeUrl('data:text/html,x'), null)
  assert.equal(safeUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1')
  assert.equal(safeUrl('mailto:a@b.c'), 'mailto:a@b.c')
  const bad = renderInline('[x](javascript:alert(1))')
  assert.ok(!bad.includes('<a'))
  assert.ok(!bad.includes('href'))
  const good = renderInline('see [docs](https://example.com) and https://a.b/c.')
  assert.ok(good.includes('<a href="https://example.com" data-href="https://example.com" rel="noreferrer">docs</a>'))
  assert.ok(good.includes('data-href="https://a.b/c"'))
  assert.ok(good.endsWith('</a>.'))
  const quoted = renderInline('[x](https://a.b/"onmouseover="alert(1))')
  assert.ok(!quoted.includes('"onmouseover'))
})

test('fenced code keeps text verbatim', () => {
  const html = renderMarkdown('```js\nconst a = **1** < 2\n```')
  assert.equal(html, '<pre data-lang="js"><code>const a = **1** &lt; 2</code></pre>')
})

test('lists, nesting, quotes, headings and line breaks', () => {
  assert.equal(renderMarkdown('- a\n- **b**'), '<ul><li>a</li><li><strong>b</strong></li></ul>')
  assert.equal(renderMarkdown('1. one\n2. two'), '<ol><li>one</li><li>two</li></ol>')
  assert.equal(renderMarkdown('- a\n  - b\n- c'), '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>')
  assert.equal(renderMarkdown('> quoted\n> more'), '<blockquote><p>quoted<br>more</p></blockquote>')
  assert.equal(renderMarkdown('## Title'), '<h4>Title</h4>')
  assert.equal(renderMarkdown('line one\nline two\n\nnext'), '<p>line one<br>line two</p><p>next</p>')
  assert.equal(renderInline('*it* ~~gone~~ snake_case_name'), '<em>it</em> <del>gone</del> snake_case_name')
})

test('plainLine strips marks for one-line summaries', () => {
  assert.equal(plainLine('**bold** `code` [l](https://x.y)'), 'bold code l')
})
