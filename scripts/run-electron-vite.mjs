import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Inside a VS Code-hosted shell (e.g. the Command Code extension) the
// ELECTRON_RUN_AS_NODE=1 variable is inherited, which makes electron run as
// plain Node and fail on `import ... from 'electron'`. Strip it before
// launching anything that spawns the Electron binary.
const bin = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'node_modules',
  'electron-vite',
  'bin',
  'electron-vite.js'
)

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(process.execPath, [bin, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env
})
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 0)
})
