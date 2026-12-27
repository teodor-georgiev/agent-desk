import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const marker = path.join(appRoot, '.agent-desk-qa.pid')

function readPid(file) {
  try {
    const pid = Number(fs.readFileSync(file, 'utf8').trim())
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

const existing = readPid(marker)
if (existing && isAlive(existing)) {
  console.log(`[qa] a QA instance is already running (pid ${existing}).`)
  console.log('[qa] editing source auto-rebuilds it; run "npm run qa" from the QA window to rebuild & apply.')
  process.exit(0)
}
if (existing) {
  try {
    fs.unlinkSync(marker)
  } catch {
    /* ignore */
  }
}

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const bin = path.join(appRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
const build = spawn(process.execPath, [bin, 'build', '--outDir', 'out-qa'], {
  cwd: appRoot,
  env,
  stdio: 'inherit'
})
build.on('error', (e) => {
  console.error(`[qa] build failed to start: ${e.message}`)
  process.exit(1)
})
build.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  if (code !== 0) {
    console.error(`[qa] build failed (code ${code ?? 'null'})`)
    process.exit(code ?? 1)
    return
  }
  launch()
})

function launch() {
  const exe = path.join(appRoot, 'node_modules', 'electron', 'dist', 'electron.exe')
  const entry = path.join(appRoot, 'out-qa', 'main', 'index.js')
  const qaProfile =
    process.env.AGENT_DESK_QA_PROFILE ||
    path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'agent-desk-qa')
  console.log('[qa] starting the QA window from out-qa with its own profile:')
  console.log(`     profile: ${qaProfile}`)
  console.log('[qa] the live window keeps running from out/; its auto-build and hot-reload are paused while QA is active.')
  const child = spawn(exe, [entry, `--user-data-dir=${qaProfile}`], {
    cwd: appRoot,
    stdio: 'inherit',
    env: { ...env, AGENT_DESK_QA: '1' }
  })
  child.on('error', (e) => {
    console.error(`[qa] electron failed to start: ${e.message}`)
    process.exit(1)
  })
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal)
    else process.exit(code ?? 0)
  })
}
