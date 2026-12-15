// Prints what the worker's board.load answers, read from the real orca CLI (node dev/snapshot.mts),
// or with --avatars what board.avatars answers (each bot's resized avatar).
import { loadBoard } from '../src/board.ts'
import { makeRunner } from '../src/cli.ts'
import { createAvatarLoader } from '../src/avatars.ts'
if (process.argv.includes('--avatars')) console.log(JSON.stringify(await createAvatarLoader()()))
else console.log(JSON.stringify(await loadBoard(makeRunner()), null, 1))
