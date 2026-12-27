# agent-desk — agent instructions

## Launching Electron (important)

The Command Code VS Code extension leaks `ELECTRON_RUN_AS_NODE=1` into child
shells. When that is set, `electron.exe` runs as plain Node and crashes with:

    SyntaxError: The requested module 'electron' does not provide an export named 'BrowserWindow'

Always launch through one of these (they strip the variable):

- `npm run dev` / `npm start` — routes through `scripts/run-electron-vite.mjs`
- `scripts\launch.cmd` — target of the desktop shortcut "Agent Desk"

Do NOT run `node_modules\electron\dist\electron.exe .` or bare
`npx electron-vite dev` from a VS Code-hosted shell. If you must, clear the
variable first:

    set ELECTRON_RUN_AS_NODE= && npm run dev

or in PowerShell:

    $env:ELECTRON_RUN_AS_NODE=''; npm run dev

Also: a dev instance may already be running (Vite port 5173). Before starting
another, check `Get-NetTCPConnection -LocalPort 5173`; don't blanket-kill all
`electron.exe` processes.

## Updating while running (hot reload)

The running built app (`out/`) updates itself on save — no manual build or
restart needed in unpackaged runs:

- Watching `src/` → an in-app auto-build runs `electron-vite build` into `out/`
  (~1-2s, logged as `[auto-build] built in Nms`). Multiple instances share one
  build via `out/.auto-build-lock`.
- `out/renderer` **content** changes → the window reloads in place (no
  restart). ACP sessions stay alive in the main process; open chats are
  restored from localStorage by the renderer.
- `out/main` or `out/preload` **content** changes → the app relaunches itself
  (`app.relaunch()`), window reopens, open chats restored. Renderer-only edits
  don't touch main/preload output, so they never trigger a relaunch.
- Rebuilds that produce identical output are ignored (content signatures).
- `AGENT_DESK_HOT_RELOAD=0` disables the reload/relaunch watchers;
  `AGENT_DESK_AUTO_BUILD=0` disables the in-app build watcher; packaged builds
  skip both.

So the update loop is simply: edit source → save → the running app rebuilds
and applies it on its own. `npm run dev` additionally gives instant Vite HMR
for renderer edits.

## Never close the running app

A live agent-desk window may be in active use. Never close, kill or restart it
(no `taskkill` / `Stop-Process` on `electron.exe`, no closing the window, no
`app.relaunch()` on it) unless the user explicitly asks.

## Test changes in the isolated QA instance

Implement changes in `src/` as usual, but test them in the separate QA app:

    npm run qa        (or: node scripts/run-qa.mjs)

- Builds into `out-qa/` (never `out/`) and launches `agent-desk (QA)` with its
  own profile (`%APPDATA%\agent-desk-qa`, passed via `--user-data-dir`).
- The QA window shows a `QA` badge in the top bar.
- While the QA instance is running it writes `.agent-desk-qa.pid`; the live
  window's auto-build and hot-reload watchers pause themselves and ignore
  `src/` + `out/` changes, so the live app is never rebuilt, reloaded or
  relaunched during QA testing.
- The QA instance has its own auto-build/hot-reload watcher: editing source
  rebuilds `out-qa/` and reloads the QA window only. Main/preload edits
  relaunch the QA window only.
- If a QA instance is already running, `npm run qa` reports its pid and
  exits — just edit source and it auto-rebuilds.

## Applying changes to the live app

Only apply to the live window on purpose, via the **Update** button in the top
bar (rebuilds and applies in place: renderer reload, or relaunch when
main/preload changed). The **Login** button in the top bar runs the selected
agent CLI's interactive login (cmdc / claude / codex / opencode) in the in-app
terminal.

## Multiple instances

Every launch of the app (shortcut, `launch.cmd`, exe) starts a new process:

- Instance slots are claimed with lock files in
  `AppData\Roaming\agent-desk\instances\<N>.lock` (PID inside; stale locks are
  cleaned when their PID is dead, and released on graceful quit).
- Slot 1 uses the default profile (`AppData\Roaming\agent-desk`); slots 2+ get
  their own profile (`AppData\Roaming\agent-desk-2`, `-3`, …) so each window
  has separate Chromium cache/localStorage — no lock clashes between them.
  Extra windows are titled `agent-desk #N`.
- Explicit `--user-data-dir=…` profiles (QA/test runs) bypass slot claiming.

Shortcut (`Desktop\agent-desk.lnk`) runs the packaged build in
`dist\win-unpacked`; after source changes that must reach the packaged app,
sync `out/` (+ `package.json`) into `dist\win-unpacked\resources\app\`
(asar is disabled, plain files) or run `npm run package`.
