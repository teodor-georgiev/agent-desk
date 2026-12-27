import { spawn } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import path from 'node:path'
import fs from 'node:fs'
import { client, ndJsonStream, methods, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'

const root = 'C:/Users/Toni/agent-desk'
const backend = process.argv[2] ?? 'commandcode'
const promptArg = process.argv[3] ?? ''
const probeCwd = path.join(root, '.probe-cwd')
fs.mkdirSync(probeCwd, { recursive: true })

const specs = {
  commandcode: { command: process.execPath, args: ['C:/Users/Toni/AppData/Roaming/npm/node_modules/command-code/dist/index.mjs', 'acp'] },
  claude: { command: process.execPath, args: [path.join(root, 'node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js')] },
  codex: { command: process.execPath, args: [path.join(root, 'node_modules/@agentclientprotocol/codex-acp/dist/index.js')] },
  opencode: { command: 'C:/Users/Toni/AppData/Roaming/rune-opencode.stable/cli/2.6.7-x64-28499b3e75ea/opencode-cli.exe', args: ['acp'] }
}
const spec = specs[backend]
const child = spawn(spec.command, spec.args, { cwd: probeCwd, env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] })
child.stderr.on('data', (d) => process.stderr.write('[stderr] ' + d.toString().slice(0, 200)))

const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))
const app = client({ name: 'agent-desk-probe' }).onNotification(methods.client.session.update, async ({ params }) => {
  const u = params.update
  if (u.sessionUpdate === 'available_commands_update') {
    console.log('\nCOMMANDS:', u.availableCommands.map((c) => c.name).join(', '))
    console.log('RAW:', JSON.stringify(u.availableCommands.map((c) => ({ name: c.name, input: c.input, desc: (c.description || '').slice(0, 60) }))))
  } else if (u.sessionUpdate === 'agent_message_chunk') {
    process.stdout.write(String(u.content?.text ?? ''))
  }
}).onRequest(methods.client.session.requestPermission, async ({ params }) => {
  const opt = params.options?.find((o) => o.kind === 'allow_once') ?? params.options?.[0]
  return opt ? { outcome: { outcome: 'selected', optionId: opt.optionId } } : { outcome: { outcome: 'cancelled' } }
})

const t = setTimeout(() => { console.log('\nTIMEOUT'); child.kill(); process.exit(2) }, 45000)
try {
  await app.connectWith(stream, async (ctx) => {
    await ctx.request(methods.agent.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: { subagents: {} }, clientInfo: { name: 'agent-desk-probe', version: '0.1.0' } })
    const ns = await ctx.request(methods.agent.session.new, { cwd: probeCwd, mcpServers: [] })
    if (ns.availableCommands) console.log('NEW availableCommands:', ns.availableCommands.map((c) => c.name).join(', '))
    await new Promise((r) => setTimeout(r, 2500))
    if (promptArg) {
      console.log('\n>>> sending prompt:', promptArg)
      const res = await ctx.request(methods.agent.session.prompt, { sessionId: ns.sessionId, prompt: [{ type: 'text', text: promptArg }] })
      console.log('\n[prompt result]', JSON.stringify(res))
    }
  })
} catch (e) {
  console.error('[probe] ERROR', String(e?.message ?? e).slice(0, 600))
}
clearTimeout(t)
try { child.kill() } catch {}
setTimeout(() => process.exit(0), 400)
