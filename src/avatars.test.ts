import { assert, test } from 'orca/testing'
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAvatarLoader, type Resize } from './avatars'
import { shareInflight } from './worker'

function botsFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'bot-board-test-'))
  const bot = (folder: string, meta: object, avatar?: Buffer) => {
    mkdirSync(join(dir, folder))
    writeFileSync(join(dir, folder, 'bot.json'), JSON.stringify(meta))
    if (avatar) writeFileSync(join(dir, folder, 'avatar.png'), avatar)
  }
  bot('echo', { id: 'id-echo', name: 'Echo', avatar: 'upload:1' }, Buffer.from('big-echo'))
  bot('bench', { id: 'id-beval', name: 'Beval', avatar: 'upload:2' }, Buffer.from('big-beval')) // folder name != bot name
  bot('plain', { id: 'id-plain', name: 'Plain', avatar: null }, Buffer.from('stale')) // avatar removed in Orca
  bot('nofile', { id: 'id-nofile', name: 'NoFile', avatar: 'upload:3' })
  bot('badid', { id: '../etc', name: 'Bad' }, Buffer.from('x'))
  mkdirSync(join(dir, 'broken'))
  writeFileSync(join(dir, 'broken', 'bot.json'), '{nope')
  return { dir, cacheDir: mkdtempSync(join(tmpdir(), 'bot-board-cache-')) }
}

const b64 = (s: string) => `data:image/png;base64,${Buffer.from(s).toString('base64')}`

test('avatars: by bot id from bot.json, resized once, unchanged files served from memory', async () => {
  const { dir, cacheDir } = botsFixture()
  const resized: string[] = []
  const resize: Resize = async (src, out, px) => {
    assert.equal(px, 64)
    resized.push(src)
    writeFileSync(out, `small:${src.split('/').slice(-2, -1)[0]}`)
  }
  const load = createAvatarLoader({ dir, cacheDir, resize })
  const first = await load()
  assert.deepEqual(first, { 'id-echo': b64('small:echo'), 'id-beval': b64('small:bench') })
  assert.equal(resized.length, 2)
  assert.deepEqual(await load(), first)
  assert.equal(resized.length, 2, 'second load uses the memory cache')
  // A new loader (worker restart) reuses the disk cache.
  await createAvatarLoader({ dir, cacheDir, resize })()
  assert.equal(resized.length, 2, 'restart uses the disk cache')
  // A changed avatar file is resized again.
  writeFileSync(join(dir, 'echo', 'avatar.png'), 'new-echo-picture')
  utimesSync(join(dir, 'echo', 'avatar.png'), new Date(), new Date(Date.now() + 5000))
  await load()
  assert.equal(resized.length, 3)
})

test('avatars: when resizing fails, small files are used as-is and big ones fall back', async () => {
  const { dir, cacheDir } = botsFixture()
  writeFileSync(join(dir, 'bench', 'avatar.png'), Buffer.alloc(200 * 1024))
  const load = createAvatarLoader({ dir, cacheDir, resize: async () => Promise.reject(new Error('no sips')) })
  assert.deepEqual(await load(), { 'id-echo': b64('big-echo') })
})

test('avatars: a missing bots folder gives no avatars', async () => {
  const load = createAvatarLoader({ dir: join(tmpdir(), 'bot-board-does-not-exist'), resize: copyFile })
  assert.deepEqual(await load(), {})
})

test('shareInflight runs one load for callers that arrive together', async () => {
  let runs = 0
  const shared = shareInflight(async () => {
    runs++
    await new Promise((r) => setTimeout(r, 5))
    return runs
  })
  const [a, b] = await Promise.all([shared(), shared()])
  assert.equal(a, 1)
  assert.equal(b, 1)
  assert.equal(await shared(), 2)
})
