import { spawn } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import { client, ndJsonStream, methods, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'

const ccCli = 'C:/Users/Toni/AppData/Roaming/npm/node_modules/command-code/dist/index.mjs'
const child = spawn(process.execPath, [ccCli, 'acp'], { cwd: 'C:/Users/Toni', env: { ...process.env }, stdio: ['pipe', 'pipe', 'pipe'] })
child.stderr.on('data', (d) => process.stderr.write('[stderr] ' + d.toString()))
const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))
const app = client({ name: 'agent-desk-ls-test' })
const t = setTimeout(() => { console.log('TIMEOUT waiting'); child.kill(); process.exit(2) }, 30000)
await app.connectWith(stream, async (ctx) => {
  const t0 = Date.now()
  await ctx.request(methods.agent.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
  console.log('initialized in', Date.now() - t0, 'ms')
  try {
    const r = await ctx.request(methods.agent.session.list, {})
    console.log('list in', Date.now() - t0, 'ms; sessions=', r?.sessions?.length)
  } catch (e) {
    console.log('list error:', String(e?.message ?? e))
  }
})
clearTimeout(t)
child.kill()
process.exit(0)
