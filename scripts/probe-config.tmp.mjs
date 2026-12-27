import { spawn } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import path from 'node:path'
import { client, ndJsonStream, methods, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'

const root = 'C:/Users/Toni/agent-desk'
const backend = process.argv[2] ?? 'claude'
const probeCwd = path.join(root, '.probe-cwd')

const specs = {
  commandcode: { command: process.execPath, args: ['C:/Users/Toni/AppData/Roaming/npm/node_modules/command-code/dist/index.mjs', 'acp'] },
  claude: { command: process.execPath, args: [path.join(root, 'node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js')] },
  codex: { command: process.execPath, args: [path.join(root, 'node_modules/@agentclientprotocol/codex-acp/dist/index.js')] }
}
const spec = specs[backend]
const child = spawn(spec.command, spec.args, { cwd: probeCwd, env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] })
child.stderr.on('data', (d) => process.stderr.write('[stderr] ' + d.toString().slice(0, 160)))
const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))
const app = client({ name: 'probe' })
const t = setTimeout(() => { console.log('TIMEOUT'); child.kill(); process.exit(2) }, 40000)
try {
  await app.connectWith(stream, async (ctx) => {
    await ctx.request(methods.agent.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: { subagents: {} }, clientInfo: { name: 'probe', version: '0.1' } })
    const ns = await ctx.request(methods.agent.session.new, { cwd: probeCwd, mcpServers: [] })
    const res = await ctx.request(methods.agent.session.list, {})
    console.log('\n[' + backend + '] modes:', JSON.stringify((ns.modes?.availableModes ?? []).map((m) => m.id)))
    console.log('[' + backend + '] configOptions:', JSON.stringify((ns.configOptions ?? []).map((o) => ({ id: o.id, name: o.name, cat: o.category, cur: o.currentValue, opts: (o.options ?? []).length }))))
    console.log('[' + backend + '] availableCommands count:', (res && 0) || 'see notif')
  })
} catch (e) { console.error('[probe] ERROR', String(e?.message ?? e).slice(0, 400)) }
clearTimeout(t)
try { child.kill() } catch {}
setTimeout(() => process.exit(0), 300)
