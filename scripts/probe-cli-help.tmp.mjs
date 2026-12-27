import { spawn } from 'node:child_process'

const npm = 'C:/Users/Toni/AppData/Roaming/npm/node_modules'
const cases = [
  ['cmdc-login', process.execPath, [npm + '/command-code/dist/index.mjs', 'login', '--help']],
  ['claude-help', 'claude', ['--help']],
  ['codex-login-help', 'codex', ['login', '--help']],
  ['opencode-auth-help', 'C:/Users/Toni/AppData/Roaming/rune-opencode.stable/cli/2.6.7-x64-28499b3e75ea/opencode-cli.exe', ['auth', 'login', '--help']]
]

function run(name, cmd, args) {
  return new Promise((resolve) => {
    let out = ''
    let child
    try {
      child = spawn(cmd, args, { shell: cmd === 'claude' || cmd === 'codex', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (e) {
      console.log(`\n[${name}] spawn error ${e.message}`)
      return resolve()
    }
    const done = (label) => {
      console.log(`\n===== ${name} (${label}) =====`)
      console.log(out.slice(0, 1800))
      resolve()
    }
    const t = setTimeout(() => {
      try { child.kill() } catch {}
      done('timeout')
    }, 15000)
    const onData = (d) => { out += String(d); if (out.length > 6000) out = out.slice(-6000) }
    child.stdout?.on('data', onData)
    child.stderr?.on('data', onData)
    child.on('error', (e) => { clearTimeout(t); console.log(`\n[${name}] error ${e.message}`); resolve() })
    child.on('exit', (code) => { clearTimeout(t); done('exit ' + code) })
    setTimeout(() => { try { child.stdin?.end() } catch {} }, 100)
  })
}

for (const [n, c, a] of cases) await run(n, c, a)
process.exit(0)
