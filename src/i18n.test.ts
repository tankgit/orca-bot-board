import { assert, test } from 'orca/testing'
// @ts-expect-error plain JS module without declarations
import { LOCALES, createI18n, pickLocale, resolveLocale } from '../panel/i18n.js'
import { readFileSync } from 'node:fs'

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

test('every locale has every key, with the same placeholders', () => {
  const en: Record<string, string> = LOCALES.en
  for (const [tag, dict] of Object.entries(LOCALES) as [string, Record<string, string>][]) {
    assert.deepEqual(Object.keys(dict).sort(), Object.keys(en).sort(), `${tag} keys`)
    for (const key of Object.keys(en)) {
      assert.equal(typeof dict[key], 'string', `${tag} ${key}`)
      assert.ok(dict[key].trim(), `${tag} ${key} is empty`)
      assert.deepEqual(placeholders(dict[key]), placeholders(en[key]), `${tag} ${key} placeholders`)
    }
  }
})

test('every key the panel uses exists in English', () => {
  const src = ['board.js', 'model.js', 'i18n.js'].map((f) => readFileSync(new URL(`../panel/${f}`, import.meta.url), 'utf8')).join('\n')
  const used = new Set([...src.matchAll(/\bt\('([\w.]+)'/g)].map((m) => m[1]))
  // Keys built from a prefix: col.<id>, pill.<id>, view.<id>, status.<status>
  for (const id of ['needs', 'doing', 'waiting', 'done']) used.add(`col.${id}`).add(`pill.${id}`)
  for (const v of ['status', 'bot']) used.add(`view.${v}`)
  assert.ok(used.size > 40, `found ${used.size} keys`)
  for (const key of used) assert.equal(typeof LOCALES.en[key], 'string', `missing en key ${key}`)
})

test('no Chinese left in the panel code: UI words live in the dictionaries', () => {
  for (const f of ['board.js', 'index.html']) {
    const text = readFileSync(new URL(`../panel/${f}`, import.meta.url), 'utf8')
    assert.ok(!/[一-鿿]/.test(text), `${f} has Chinese text`)
  }
})

test('locale choice: pinned, then Orca, then the browser, then English', () => {
  assert.equal(resolveLocale(['zh-CN']), 'zh-CN')
  assert.equal(resolveLocale(['zh']), 'zh-CN')
  assert.equal(resolveLocale(['zh-Hans-CN']), 'zh-CN')
  assert.equal(resolveLocale(['zh_TW']), 'zh-CN')
  assert.equal(resolveLocale(['en-GB']), 'en')
  assert.equal(resolveLocale(['fr-FR', 'zh-CN']), 'zh-CN')
  assert.equal(resolveLocale(['fr-FR']), 'en')
  assert.equal(resolveLocale([undefined, '', null]), 'en')
  assert.equal(pickLocale({ orca: 'zh-CN', browser: ['en-US'] }), 'zh-CN')
  assert.equal(pickLocale({ orca: 'en', browser: ['zh-CN'] }), 'en')
  assert.equal(pickLocale({ orca: undefined, browser: ['zh-CN'] }), 'zh-CN')
  assert.equal(pickLocale({ pinned: 'en', orca: 'zh-CN' }), 'en')
  assert.equal(pickLocale({ pinned: 'auto', orca: 'zh-CN' }), 'zh-CN')
  assert.equal(pickLocale({ pinned: 'xx', orca: 'zh-CN' }), 'zh-CN')
  assert.equal(pickLocale(), 'en')
})

test('missing keys fall back to English, then the key itself', () => {
  const zh = createI18n('zh-CN')
  const saved = LOCALES['zh-CN']['empty.col']
  delete LOCALES['zh-CN']['empty.col']
  try {
    assert.equal(zh.t('empty.col'), 'Nothing here')
  } finally {
    LOCALES['zh-CN']['empty.col'] = saved
  }
  assert.equal(zh.t('no.such.key'), 'no.such.key')
  assert.equal(createI18n('xx').locale, 'en')
})

test('placeholders are filled and left alone when no value is given', () => {
  const en = createI18n('en')
  assert.equal(en.t('chip.only', { bot: 'Sage' }), 'Show only Sage')
  assert.equal(en.t('chip.only'), 'Show only {bot}')
  assert.equal(createI18n('zh-CN').t('done.showAll', { n: 12 }), '显示全部 12 条已完成')
  assert.equal(en.status('needs_you'), 'Needs you')
  assert.equal(createI18n('zh-CN').status('snoozed'), '已搁置')
  assert.equal(en.status('mystery'), 'mystery')
})

test('dates follow the locale', () => {
  const at = new Date(2026, 11, 3, 9, 5).getTime()
  assert.equal(createI18n('en').dateTime(at), '12/3, 09:05')
  assert.match(createI18n('zh-CN').dateTime(at), /^12\/3 09:05$/)
})
