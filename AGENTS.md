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
