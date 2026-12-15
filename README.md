# Bot Board

An Orca right-sidebar panel that shows **every bot's Items on one board**, read-only.

> Community plugin, maintained by [tankgit](https://github.com/tankgit). It is not made or
> supported by Stably, the makers of Orca. MIT licensed.

- **By status** (default): four columns: Needs you (`needs_you`), In progress (`in_progress`),
  Waiting & snoozed (`waiting`, `planned`, or snoozed), Recently done (`done`, newest 8, the rest
  behind a button). Canceled items are hidden.
- **By bot**: one section per bot with its counts; open items first, then the 3 newest done.
- Bot filter chips with counts, a search box (title, description, or `#number`), and a refresh button
  that shows the last update time. Click a card to expand it into sections: the question
  (Asking you) and the wait (Waiting on) and close note as tinted blocks, the description as body
  text, the done criteria as a checklist (ticked once the item is done), and a compact info grid
  (status, owner, requester, snoozed-until, created, updated or finished).
- **Bot avatars**: every card, chip and bot section shows the bot's own avatar from Orca, round and
  ringed in the bot's colour. A bot without an avatar (or one that fails to load) gets its colour
  with its initial instead. Fixed colours: Echo `#c96f4a`, Butler `#2a9d8f`, Sage `#2f6f4e`, Muse
  `#e07a5f`, Atlas `#4a6fa5`, Beval `#5b5fc7`. Everything else follows Orca's `--orca-*` theme
  variables, in light and dark.
- **English and 简体中文**, following Orca's UI language (see [Languages](#languages)).

![status view](docs/screenshots/status-wide-light.png)

| Sidebar width (English) | 中文 (light) | By bot (中文, dark) | No avatars: initials |
| --- | --- | --- | --- |
| ![](docs/screenshots/status-narrow-light.png) | ![](docs/screenshots/status-zh-light.png) | ![](docs/screenshots/bybot-narrow-dark.png) | ![](docs/screenshots/avatar-fallback-dark.png) |

![by bot, English](docs/screenshots/bybot-en-light.png)

Expanded cards at 360 px. All screenshots are the local preview with made-up demo items
(`dev/demo.json`), not real data:

| Asking you (中文, dark) | Asking you (English, dark) | Waiting (English, dark) | Waiting (中文, light) | Done (English, light) |
| --- | --- | --- | --- | --- |
| ![](docs/screenshots/details-ask-dark.png) | ![](docs/screenshots/details-ask-en-dark.png) | ![](docs/screenshots/details-wait-dark.png) | ![](docs/screenshots/details-wait-light.png) | ![](docs/screenshots/details-done-light.png) |

### Questions, Markdown and jumping to an item

- **Needs you**: an expanded card shows the bot's question as Markdown (the quick-reply list
  Orca appends to the question text is dropped) and one button, **Answer in Orca**, which opens
  the item in Orca's own view, where you pick an option or reply. The board does not send replies
  itself: Orca's `bots.items.owner.*` methods accept only you in Orca's own UI and refuse the CLI
  and plugin workers (`Only your owner changes items this way, in Orca.`).
- **Markdown** in the question, wait, description, done criteria and close note:
  paragraphs and line breaks, `#` headings, bold, italic, strike, inline code, fenced code,
  `-`/`*`/`1.` lists (nested by indent), `>` quotes, `---`, `[text](url)`, `<url>` and bare
  `https://` links. Raw HTML is shown as text. Links work only for `http`, `https` and `mailto`, and
  open with `orca.shell.openExternal` (Orca asks before a new host). Card summaries stay one
  plain line. Not supported: tables, images, task-list checkboxes, reference-style links,
  hard breaks inside list items beyond simple continuation lines.
- **Open in Orca** (the ↗ on every card, and a button in the details): the worker checks the bot id
  (`[A-Za-z0-9_-]{1,128}`) and item number (`[1-9]\d{0,9}`) and runs
  `/usr/bin/open orca://bot/<botId>?botItem=<number>` (macOS). Orca then shows that bot's Home
  in the right sidebar with the item open, so the sidebar leaves the board; switch back with the
  Bot Board tab.

### Languages

Only the board's own words are translated; item titles, descriptions, questions and notes are
shown as the bots wrote them. The language is, in order: the one picked from the globe button in
the header (remembered in the panel's local storage; **Match Orca** clears it), Orca's UI language
(`orca.locale`), the browser's (`navigator.languages`), then English. Any `zh-*` tag maps to
简体中文 for now. Relative times ("5m ago" / "5 分钟前") and dates (`Intl.DateTimeFormat` for the
locale) follow the same choice; status names map through the dictionary, and a status the board
does not know is shown as Orca sent it.

Strings live in `panel/locales/<tag>.js`, one plain object per language with the same keys. To add
a language, copy `locales/en.js`, translate the values, and add one line to `LOCALES` in
`panel/i18n.js`. A missing key falls back to English, then 简体中文, then the key itself; the tests
check that every dictionary has every key with the same `{placeholders}`, that every key the panel
uses exists, and that no Chinese is left in the panel code.

### Avatars

The worker reads each bot's avatar from Orca's bot folders, `~/.orca/bots/<folder>/bot.json` (for
the bot id; `avatar: null` means none) and `avatar.png` (also `.jpg`/`.jpeg`/`.webp`). Nothing is
written there. Orca keeps the uploaded picture (800-1024 px, ~0.5 MB), so the worker shrinks each
one to 64 px with macOS `sips` (~10 KB) and sends it as a PNG data URI through `board.avatars`.
Resized avatars are cached in memory and in `$TMPDIR/bot-board-avatars/`, keyed by file size and
mtime, so a changed avatar shows up on the next panel load and an unchanged one is never resized
again. The panel keeps the last answer in its local storage, so avatars are there on first paint.
Without `sips`, avatar files up to 96 KB are used as they are; bigger ones fall back to initials.
`$BOT_BOARD_BOTS_DIR` overrides the folder.

## How it works

| File | Role |
| --- | --- |
| `orca-plugin.json` | `trusted-worker`, one `html` panel (`layers` icon), **no capabilities** |
| `src/worker.ts` | Answers `board.load` (`{ force? }`), `board.refresh`, `board.openItem` (`{ botId, number }`) and `board.avatars`; 15 s cache, one load at a time |
| `src/avatars.ts` | Finds each bot's avatar by id, resizes and caches it (see [Avatars](#avatars)) |
| `src/board.ts` | Runs `orca bot list --json`, then `orca bot item list --bot <name> --all --limit 100 --json` for every bot in parallel (following `nextCursor`); keeps only the fields the board shows |
| `src/cli.ts` | Finds the CLI (`$BOT_BOARD_ORCA_BIN`, then `/Applications/Orca.app/Contents/Resources/bin/orca`, then `PATH`); `execFile` with a 10 s timeout per call |
| `panel/index.html`, `board.css`, `board.js` | The board; calls `orca.plugin.request('board.load')` |
| `panel/model.js` | Pure column, summary, filter, badge and detail logic (shared with the tests) |
| `panel/i18n.js`, `panel/locales/*.js` | Locale choice, the string dictionaries, relative times and dates |
| `panel/markdown.js` | The safe Markdown renderer (escape first, whitelist of tags, link protocol filter) |

The board never changes an item: it only runs the two read-only `list` commands, `open` for a deep link, and reads avatar files. A bot whose
list fails or times out is shown with a warning while the other bots still load; if `bot list`
itself fails, the panel shows the error with a retry button. Nothing is logged or stored.

**Refreshing.** Every time the board comes into view it re-reads every bot, past the worker's
15 s cache (`board.load` with `force`): when the panel opens (Orca's default
`whenHidden: "close"` reloads the page each time the tab is shown), and, because Orca has no
"shown" event for HTML panels, when the page becomes visible again or gets window focus back
(e.g. after answering an item in Orca's own view). One return fires several of these events;
they collapse into one request (2 s window), and only one load runs at a time, with a forced
re-read queued behind a cached one. The refresh button forces a re-read and a 60 s timer reads
through the cache. Refreshes are silent: the board keeps its data, scroll, open cards and focus,
only the header says Refreshing…, and when nothing changed the board is not redrawn at all.

## Install

From Orca's plugin directory (community catalog): open **Settings → Plugins**, search for
**Bot Board** and install it, or find it at [onorca.dev/plugins](https://www.onorca.dev/plugins).
From the command line, `orca plugin install tankgit/orca-bot-board` installs the newest release
tag. The installed plugin key is `tankgit.bot-board`.

Orca asks for approval once, because the worker runs Node code on this machine (it needs no
other capability). It needs macOS for `open` (deep links) and `sips` (avatar resizing); without
`sips` avatars fall back as described above.

### Releasing

Releases are semver tags: set `version` in `orca-plugin.json`, commit, tag the commit
`v<version>` (e.g. `v1.0.0`) and push the tag. The repository carries the `orca-plugin` topic, so
the community catalog picks the tag up; the publisher is the repository owner, so the manifest
has no `publisher` field.

## Install from a folder (development)

Approval is needed once, because the worker runs Node code on this machine (it needs no other
capability):

```sh
cd <this plugin folder>      # the folder with orca-plugin.json
orca plugin inspect . --json     # what it contributes and asks for
orca plugin dev load . --json    # prints approval_required with the fingerprint
orca plugin dev load . --approve <fingerprint from the line above> --json
orca plugin open local.bot-board --panel bot-board
```

Plugin key: `local.bot-board` (a folder install), panel id `bot-board`. Later code edits in this folder do not need
a new approval; more access or changed commands do. `orca plugin dev unload .` removes it.

## Develop

```sh
orca plugin test . --json        # src/*.test.ts: CLI parsing, paging, errors, cache, columns, Markdown, deep links, avatars, i18n
orca plugin check . --json       # validate, then activate the worker
orca plugin validate . --json
orca plugin dev watch . --check --shot ./.orca/shots --json   # after approval: live reload + shots
orca plugin dev request . board.load --data '{"force":true}' --json
orca plugin shot local.bot-board --panel bot-board --json      # the live panel as Orca draws it
```

Preview outside Orca (no approval needed; uses a stand-in `window.orca`). Without a snapshot, or
with `&data=demo`, it shows the made-up items in `dev/demo.json` and `dev/demo-avatars.json`;
the screenshots are taken that way:

```sh
node dev/snapshot.mts > dev/snapshot.json             # real data from the orca CLI (gitignored)
node dev/snapshot.mts --avatars > dev/avatars.json    # real avatars (gitignored)
python3 -m http.server 8765 --bind 127.0.0.1
# open http://127.0.0.1:8765/dev/frame.html?w=360&theme=dark
#   &lang=en|zh-CN (stands in for Orca's language)  &avatars=0 (initials)
#   &mode=ok|error|empty|loading|partial  &view=status|bot  &data=demo
#   &open=<card index>|<Bot:number>[,…]  &ask=<Bot:number> (show that item as needs-you)
```

## License

[MIT](LICENSE) © 2026 tankgit
