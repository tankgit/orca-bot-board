// Runs the local `orca` CLI with a timeout. Never logs its output or environment.
import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { RunCli } from './board'

const APP_BIN = '/Applications/Orca.app/Contents/Resources/bin/orca'
const TIMEOUT_MS = 10_000

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function findOrcaBin(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.BOT_BOARD_ORCA_BIN && executable(env.BOT_BOARD_ORCA_BIN)) return env.BOT_BOARD_ORCA_BIN
  if (executable(APP_BIN)) return APP_BIN
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (dir && executable(join(dir, 'orca'))) return join(dir, 'orca')
  }
  return null
}

export function makeRunner(bin: string | null = findOrcaBin()): RunCli {
  return (args) =>
    new Promise((resolve, reject) => {
      if (!bin) {
        reject(new Error('Cannot find the orca CLI (looked in Orca.app and PATH)'))
        return
      }
      execFile(bin, args, { timeout: TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
        // The CLI exits 1 with a JSON error envelope on stdout; prefer that message.
        if (stdout && stdout.trim().startsWith('{')) {
          resolve(stdout)
          return
        }
        if (error) {
          const killed = (error as { killed?: boolean }).killed
          reject(new Error(killed ? `orca ${args.slice(0, 3).join(' ')} timed out after ${TIMEOUT_MS / 1000}s` : error.message))
          return
        }
        resolve(stdout)
      })
    })
}

export type OpenUrl = (url: string) => Promise<void>

/** Opens an orca:// link with macOS `open` (the app handles it and focuses the item). */
export const openWithSystem: OpenUrl = (url) =>
  new Promise((resolve, reject) => {
    if (process.platform !== 'darwin') {
      reject(new Error('Opening items is only wired up for macOS'))
      return
    }
    execFile('/usr/bin/open', [url], { timeout: TIMEOUT_MS }, (error) => (error ? reject(error) : resolve()))
  })
