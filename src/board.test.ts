import { assert, test } from 'orca/testing'
import { itemDeepLink, loadBoard, parseCli } from './board'
import { createBoardService, createOpenItem } from './worker'

const ok = (result: unknown) => JSON.stringify({ ok: true, result })

function fakeCli(pages: Record<string, unknown>, calls: string[][] = []) {
  return async (args: string[]) => {
    calls.push(args)
    if (args[0] === 'bot' && args[1] === 'list') return ok({ bots: [{ id: 'e', name: 'Echo' }, { id: 'a', name: 'Atlas' }, { id: 'x', name: 'Broken' }] })
    const bot = args[args.indexOf('--bot') + 1]
    if (bot === 'Broken') return JSON.stringify({ ok: false, error: { code: 'invalid_argument', message: 'No bot named Broken' } })
    const cursor = args.includes('--cursor') ? args[args.indexOf('--cursor') + 1] : ''
    const page = pages[`${bot}:${cursor}`]
    if (!page) return ok({ items: [] })
    return ok(page)
  }
}

test('loads every bot, follows cursors and keeps going past a broken bot', async () => {
  const calls: string[][] = []
  const run = fakeCli(
    {
      'Echo:': { items: [{ uid: 'u1', number: 9, title: 'A', status: 'waiting', wait: { text: 'w', at: 1 }, updatedAt: 5 }], nextCursor: 'c1' },
      'Echo:c1': {
        items: [
          {
            uid: 'u2',
            number: 1,
            title: 'B',
            status: 'needs_you',
            question: { gist: 'g', text: 't', decisions: [{ question: 'Q?', replies: [] }] },
            assignee: { kind: 'bot', name: 'Echo' }
          }
        ]
      }
    },
    calls
  )
  const snap = await loadBoard(run, () => 100)
  assert.equal(snap.ok, true)
  assert.deepEqual(snap.items.map((i) => i.number), [9, 1])
  assert.deepEqual(snap.items[1].question, { eventId: null, gist: 'g', text: 't', decisions: [{ question: 'Q?', replies: [] }] })
  assert.equal(snap.items[1].botId, 'e')
  assert.equal(snap.items[1].assignee, 'Echo')
  assert.equal(snap.items[0].bot, 'Echo')
  assert.equal(snap.bots.find((b) => b.name === 'Broken')?.error, 'No bot named Broken')
  assert.equal(snap.bots.find((b) => b.name === 'Atlas')?.error, undefined)
  assert.ok(calls.every((args) => args.includes('--json')))
  assert.ok(calls.some((args) => args.includes('--all')))
})

test('a failing bot list becomes an error snapshot, not a throw', async () => {
  const snap = await loadBoard(async () => {
    throw new Error('orca bot list timed out after 10s')
  })
  assert.equal(snap.ok, false)
  assert.equal(snap.error, 'orca bot list timed out after 10s')
})

test('parseCli surfaces the CLI error message', () => {
  assert.throws(() => parseCli('{"ok":false,"error":{"code":"x","message":"boom"}}'), /boom/)
  assert.throws(() => parseCli('not json'), /not JSON/)
})

test('the service caches for a moment and force re-reads', async () => {
  const calls: string[][] = []
  let now = 1000
  const board = createBoardService(fakeCli({}, calls), () => now)
  await board(false)
  const first = calls.length
  await board(false)
  assert.equal(calls.length, first)
  await board(true)
  assert.equal(calls.length, first * 2)
  now += 20_000
  await board(false)
  assert.equal(calls.length, first * 3)
})

test('deep links only for valid bot ids and item numbers', () => {
  assert.equal(itemDeepLink('193178ab-f46b-49ba', 22), 'orca://bot/193178ab-f46b-49ba?botItem=22')
  assert.equal(itemDeepLink('a/b', 1), null)
  assert.equal(itemDeepLink('abc', 0), null)
  assert.equal(itemDeepLink('abc', '1;rm'), null)
  assert.equal(itemDeepLink('', 3), null)
  assert.equal(itemDeepLink('x'.repeat(129), 3), null)
})

test('openItem validates, then opens through the injected opener', async () => {
  const opened: string[] = []
  const openItem = createOpenItem(async (url) => {
    opened.push(url)
  })
  assert.deepEqual(await openItem({ botId: 'abc', number: 9 }), { ok: true })
  assert.deepEqual(opened, ['orca://bot/abc?botItem=9'])
  const bad = await openItem({ botId: 'abc def', number: 9 })
  assert.equal(bad.ok, false)
  assert.equal(opened.length, 1)
  const failing = createOpenItem(async () => {
    throw new Error('open failed')
  })
  assert.deepEqual(await failing({ botId: 'abc', number: 9 }), { ok: false, error: 'open failed' })
})
