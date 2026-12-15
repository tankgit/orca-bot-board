// The panel <-> worker contract. The worker (src/worker.ts) answers these; the HTML panel
// (panel/board.js) calls them with orca.plugin.request.
import type { BoardSnapshot } from './board'
export {}

declare module 'orca' {
  interface PluginRequests {
    /** Every bot's items. Served from a short-lived cache (15 s) unless `force` is set. */
    'board.load': { input?: { force?: boolean }; output: BoardSnapshot }
    /** Same as board.load with force: re-reads every bot from the orca CLI. */
    'board.refresh': { output: BoardSnapshot }
    /** Opens the item (`error: 'bad_item'` when the bot id or number is not valid) in Orca's own bot view through orca://bot/<botId>?botItem=<number>. */
    'board.openItem': { input: { botId: string; number: number }; output: { ok: boolean; error?: string } }
    /** Each bot's avatar as a small PNG data URI, by bot id; bots without one are left out. */
    'board.avatars': { output: { avatars: Record<string, string> } }
  }
}
