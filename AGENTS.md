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

The running built app (`out/`) auto-updates when `out/` is rebuilt:

- `out/renderer` changes → the window reloads in place (no restart). ACP
  sessions stay alive in the main process; open chats are restored from
  localStorage by the renderer.
- `out/main` or `out/preload` changes → the app relaunches itself
  (`app.relaunch()`), window reopens, open chats restored.
- `AGENT_DESK_HOT_RELOAD=0` disables both watchers; packaged builds skip them.

So the update loop is: edit source → `npm run build` → the running app picks
it up on its own (no manual close/relaunch). `npm run dev` additionally gives
instant Vite HMR for renderer edits.
