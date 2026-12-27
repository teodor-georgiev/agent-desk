import { spawn } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import path from 'node:path'
import fs from 'node:fs'
import { client, ndJsonStream, methods, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'

const root = 'C:/Users/Toni/agent-desk'
const cwd = path.join(root, '.probe-cwd')
fs.mkdirSync(cwd, { recursive: true })

function specs() {
  const node = process.execPath
  const npmRoot = 'C:/Users/Toni/AppData/Roaming/npm/node_modules'
  return {
    commandcode: { command: node, args: [path.join(npmRoot, 'command-code/dist/index.mjs'), 'acp'] },
    claude: { command: node, args: [path.join(root, 'node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js')] },
    codex: { command: node, args: [path.join(root, 'node_modules/@agentclientprotocol/codex-acp/dist/index.js')] },
    opencode: {
      command: 'C:/Users/Toni/AppData/Roaming/rune-opencode.stable/cli/2.6.7-x64-28499b3e75ea/opencode-cli.exe',
      args: ['acp']
    }
  }
}

async function probeOne(name, spec) {
  return await new Promise((resolve) => {
    const child = spawn(spec.command, spec.args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env } })
    const t = setTimeout(() => {
      console.log(`\n[${name}] TIMEOUT`)
      try { child.kill() } catch {}
      resolve()
    }, 25000)
    child.stderr.on('data', () => {})
    const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))
    const app = client({ name: 'probe' })
    app
      .connectWith(stream, async (ctx) => {
        const init = await ctx.request(methods.agent.initialize, {
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: { subagents: {} },
          clientInfo: { name: 'probe', version: '0.1' }
        })
        console.log(`\n[${name}] agentInfo=${JSON.stringify(init?.agentInfo)}`)
        console.log(`[${name}] authMethods=${JSON.stringify(init?.authMethods)}`)
        console.log(`[${name}] authCaps=${JSON.stringify(init?.agentCapabilities?.auth)}`)
      })
      .catch((e) => console.log(`[${name}] ERR ${String(e?.message ?? e).slice(0, 300)}`))
      .finally(() => {
        clearTimeout(t)
        try { child.kill() } catch {}
        setTimeout(resolve, 300)
      })
  })
}

const all = specs()
const which = process.argv[2] ?? 'all'
const entries = which === 'all' ? Object.entries(all) : [[which, all[which]]]
for (const [name, spec] of entries) await probeOne(name, spec)
process.exit(0)
