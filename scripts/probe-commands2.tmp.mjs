import { spawn } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { client, ndJsonStream, methods, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'

const root = 'C:/Users/Toni/agent-desk'
const probeCwd = path.join(root, '.probe-cwd')
const cmdDir = path.join(probeCwd, '.commandcode', 'commands')
fs.mkdirSync(cmdDir, { recursive: true })
fs.writeFileSync(path.join(cmdDir, 'hello-world.md'), 'Say hello to $ARGUMENTS\n', 'utf8')

const child = spawn(process.execPath, ['C:/Users/Toni/AppData/Roaming/npm/node_modules/command-code/dist/index.mjs', 'acp'], { cwd: probeCwd, env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] })
child.stderr.on('data', (d) => process.stderr.write('[stderr] ' + d.toString().slice(0, 200)))
const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))
const app = client({ name: 'agent-desk-probe' }).onNotification(methods.client.session.update, async ({ params }) => {
  const u = params.update
  if (u.sessionUpdate === 'available_commands_update') {
    const names = u.availableCommands.map((c) => c.name)
    console.log('COMMANDS:', names.join(', '))
    console.log('HAS hello-world?', names.includes('hello-world'))
    const hw = u.availableCommands.find((c) => c.name.includes('hello'))
    if (hw) console.log('HW:', JSON.stringify(hw))
  }
})
const t = setTimeout(() => { console.log('TIMEOUT'); child.kill(); process.exit(2) }, 30000)
try {
  await app.connectWith(stream, async (ctx) => {
    await ctx.request(methods.agent.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: { subagents: {} }, clientInfo: { name: 'probe', version: '0.1' } })
    await ctx.request(methods.agent.session.new, { cwd: probeCwd, mcpServers: [] })
    await new Promise((r) => setTimeout(r, 2500))
  })
} catch (e) { console.error('[probe] ERROR', String(e?.message ?? e).slice(0, 400)) }
clearTimeout(t)
try { child.kill() } catch {}
setTimeout(() => process.exit(0), 300)
