import { assert, test } from 'orca/testing'
// @ts-expect-error plain JS module without declarations
import * as model from '../panel/model.js'
// @ts-expect-error plain JS module without declarations
import { createI18n } from '../panel/i18n.js'

const ZH = createI18n('zh-CN')
const EN = createI18n('en')

const NOW = 1_800_000_000_000

test('puts each status in its column and hides canceled', () => {
  const col = (status: string, extra = {}) => model.columnOf({ status, ...extra }, NOW)
  assert.equal(col('needs_you'), 'needs')
  assert.equal(col('in_progress'), 'doing')
  assert.equal(col('waiting'), 'waiting')
  assert.equal(col('planned'), 'waiting')
  assert.equal(col('in_progress', { snoozedUntil: NOW + 1000 }), 'waiting')
  assert.equal(col('done'), 'done')
  assert.equal(col('canceled'), null)
})

test('summary prefers the question, then the wait, then the description', () => {
  assert.equal(
    model.summaryOf({ status: 'needs_you', question: { decisions: [{ question: '继续读吗？', replies: [] }], gist: 'g' }, description: 'd' }),
    '继续读吗？'
  )
  assert.equal(model.summaryOf({ status: 'waiting', wait: { text: '等 12-28' }, description: 'd' }), '等 12-28')
  assert.equal(model.summaryOf({ status: 'in_progress', description: '\n第一行\n第二行' }), '第一行')
})

test('relative time is short, in the chosen language', () => {
  assert.equal(model.relTime(NOW - 10_000, NOW, ZH), '刚刚')
  assert.equal(model.relTime(NOW - 32 * 60_000, NOW, ZH), '32 分钟前')
  assert.equal(model.relTime(NOW - 5 * 3600_000, NOW, ZH), '5 小时前')
  assert.equal(model.relTime(NOW - 3 * 86400_000, NOW, ZH), '3 天前')
  assert.equal(model.relTime(NOW - 10_000, NOW, EN), 'just now')
  assert.equal(model.relTime(NOW - 32 * 60_000, NOW, EN), '32m ago')
  assert.equal(model.relTime(NOW - 5 * 3600_000, NOW, EN), '5h ago')
  assert.equal(model.relTime(NOW - 3 * 86400_000, NOW), '3d ago') // English by default
  assert.equal(model.relTime(0, NOW, EN), '')
  // Older than a month: a date, with the year only when it is not this year.
  const dec15 = new Date(2026, 11, 15, 12).getTime()
  assert.equal(model.relTime(new Date(2026, 9, 1).getTime(), dec15, EN), '10/1')
  assert.equal(model.relTime(new Date(2026, 9, 1).getTime(), dec15, ZH), '10/1')
  assert.equal(model.relTime(new Date(2025, 9, 1).getTime(), dec15, EN), '10/1/2025')
  assert.equal(model.relTime(new Date(2025, 9, 1).getTime(), dec15, ZH), '2025/10/1')
})

test('bot badges use the avatar when there is one, else colour and initial', () => {
  const avatars = { b1: 'data:image/png;base64,AAAA', b2: 'file:///etc/passwd' }
  assert.deepEqual(model.avatarFor({ id: 'b1', name: 'Echo' }, avatars), { src: avatars.b1, color: '#c96f4a', initial: 'E' })
  // No avatar for this bot, a non-image URI, or no avatar map at all: fall back.
  assert.equal(model.avatarFor({ id: 'b3', name: 'Sage' }, avatars).src, null)
  assert.equal(model.avatarFor({ id: 'b2', name: 'Muse' }, avatars).src, null)
  assert.equal(model.avatarFor({ id: 'b1', name: 'Echo' }, undefined).src, null)
  assert.deepEqual(model.avatarFor('atlas', {}), { src: null, color: model.botColor('atlas'), initial: 'A' })
  assert.equal(model.avatarFor({ id: null, name: '小助手' }, avatars).initial, '小')
  assert.equal(model.avatarFor({ id: null, name: '' }, avatars).initial, '?')
})

test('done column keeps the newest eight', () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ status: 'done', bot: 'Echo', number: i, closedAt: NOW - i * 1000 }))
  const { groups, doneTotal } = model.groupByColumn(items, NOW)
  assert.equal(doneTotal, 12)
  assert.equal(groups.done.length, 8)
  assert.equal(groups.done[0].number, 0)
  assert.equal(model.groupByColumn(items, NOW, { showAllDone: true }).groups.done.length, 12)
})

test('filters by bot, title and #number', () => {
  const item = { bot: 'Sage', number: 13, title: 'O5 Guidebook 精读', status: 'needs_you' }
  assert.ok(model.matches(item, { bot: 'all', query: '' }))
  assert.ok(!model.matches(item, { bot: 'Echo', query: '' }))
  assert.ok(model.matches(item, { bot: 'Sage', query: 'guidebook' }))
  assert.ok(model.matches(item, { bot: 'all', query: '#13' }))
  assert.ok(!model.matches(item, { bot: 'all', query: 'jepa' }))
})

test('bot colors are fixed for the known bots', () => {
  assert.equal(model.botColor('Echo'), '#c96f4a')
  assert.equal(model.botColor('Beval'), '#5b5fc7')
  assert.match(model.botColor('Someone'), /^#[0-9a-f]{6}$/)
})

test('question text drops the quick-reply list but keeps the question', () => {
  const q = {
    text: '第 2 章读完了。\n\n- 已记 **Q/D**\n\n现在继续读吗？\n   - 继续读 (recommended)\n   - 先放着',
    decisions: [{ question: '现在继续读吗？', replies: [{ label: '继续读', recommended: true }, { label: '先放着', recommended: false }] }]
  }
  assert.equal(model.questionText(q), '第 2 章读完了。\n\n- 已记 **Q/D**\n\n现在继续读吗？')
  assert.equal(model.questionText({ gist: 'g', decisions: [] }), 'g')
  assert.equal(model.questionText({ decisions: [{ question: 'Q?', replies: [] }] }), 'Q?')
})

test('shown() forces a re-read past the cache and collapses one return into one request', async () => {
  let t = 0
  const calls: boolean[] = []
  let release: () => void = () => {}
  const r = model.createRefresher(
    (force: boolean) => {
      calls.push(force)
      return new Promise<void>((resolve) => (release = resolve))
    },
    { now: () => t, shownGapMs: 2000 }
  )
  const first = r.shown() // mount
  r.shown() // visibilitychange
  r.shown() // focus
  assert.deepEqual(calls, [true])
  assert.equal(r.busy, true)
  release()
  await first
  assert.equal(r.busy, false)
  t += 500
  await r.shown() // still the same return: nothing new
  assert.deepEqual(calls, [true])
  t += 5000
  const again = r.shown() // came back later: fresh again
  assert.deepEqual(calls, [true, true])
  release()
  await again
})

test('a forced load during a cached one queues exactly one forced re-read', async () => {
  const calls: boolean[] = []
  const releases: (() => void)[] = []
  const r = model.createRefresher((force: boolean) => {
    calls.push(force)
    return new Promise<void>((resolve) => releases.push(resolve))
  })
  const timer = r.run(false)
  r.run(true)
  r.run(true)
  r.run(false)
  assert.deepEqual(calls, [false])
  releases[0]()
  await timer
  await Promise.resolve()
  assert.deepEqual(calls, [false, true])
  releases[1]()
})

test('snapshotKey ignores fetchedAt so an unchanged refresh leaves the board alone', () => {
  const a = { ok: true, fetchedAt: 1, bots: [{ name: 'Echo' }], items: [{ uid: 'u', status: 'waiting' }] }
  assert.equal(model.snapshotKey(a), model.snapshotKey({ ...a, fetchedAt: 2 }))
  assert.notEqual(model.snapshotKey(a), model.snapshotKey({ ...a, items: [{ uid: 'u', status: 'done' }] }))
})

test('done criteria become a checklist', () => {
  assert.equal(model.criteriaMarkdown('面板立即刷新；详情视觉升级；全过。'), '- 面板立即刷新\n- 详情视觉升级\n- 全过')
  assert.equal(model.criteriaMarkdown('只有一条'), '- 只有一条')
  assert.equal(model.criteriaMarkdown('- a\n- b'), '- a\n- b')
  assert.equal(model.criteriaMarkdown(''), '')
})

test('detail sections come in reading order with an info grid last', () => {
  const sections = model.detailSections(
    {
      bot: 'Echo',
      status: 'needs_you',
      question: { text: '继续吗？', decisions: [] },
      wait: { text: '等主人', at: NOW - 60 * 60_000 },
      description: '说明',
      doneMeans: 'a；b',
      assignee: 'Echo',
      madeBy: 'Echo',
      createdAt: NOW - 86_400_000,
      updatedAt: NOW - 120_000
    },
    NOW,
    ZH
  )
  assert.deepEqual(
    sections.map((s: { kind: string }) => s.kind),
    ['ask', 'wait', 'desc', 'criteria', 'info']
  )
  assert.equal(sections[1].note, '1 小时前')
  assert.equal(sections[0].label, '在问你')
  assert.equal(sections[3].text, '- a\n- b')
  const info = sections[4].rows.map((r: { key: string }) => r.key)
  assert.deepEqual(info, ['状态', '负责', '创建', '更新'])
  assert.equal(sections[4].rows[0].tone, 'needs')
  assert.equal(sections[4].rows[0].value, '等你拍板')
  const en = model.detailSections({ bot: 'Echo', status: 'in_progress', description: 'd', createdAt: NOW, assignee: 'Sage' }, NOW, EN)
  assert.deepEqual(
    en.map((s: { label: string }) => s.label),
    ['Description', 'Details']
  )
  assert.deepEqual(
    en[1].rows.map((r: { key: string; value: string }) => [r.key, r.value]).slice(0, 2),
    [['Status', 'In progress'], ['Owner', 'Sage']]
  )
  // A status this board does not know is shown as Orca sent it.
  assert.equal(model.detailSections({ bot: 'Echo', status: 'blocked' }, NOW, EN)[0].rows[0].value, 'blocked')
  // Not asking: no ask block even with a question on record.
  const plain = model.detailSections({ bot: 'Echo', status: 'done', question: { text: 'q' }, closeNote: '好了', closedAt: NOW }, NOW)
  assert.deepEqual(
    plain.map((s: { kind: string }) => s.kind),
    ['close', 'info']
  )
})
