import { spawn } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { client, ndJsonStream, methods, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const backend = process.argv[2] ?? 'commandcode'
const promptText = process.argv[3] ?? 'Reply with exactly one word: PONG'

const probeCwd = path.join(root, '.probe-cwd')
fs.mkdirSync(probeCwd, { recursive: true })

const specs = {
  commandcode: {
    command: process.execPath,
    args: ['C:/Users/Toni/AppData/Roaming/npm/node_modules/command-code/dist/index.mjs', 'acp'],
    env: {}
  },
  opencode: {
    command: 'C:/Users/Toni/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe',
    args: ['acp'],
    env: {}
  },
  opencode2: {
    command: 'C:/Users/Toni/AppData/Roaming/rune-opencode.stable/cli/2.6.7-x64-28499b3e75ea/opencode-cli.exe',
    args: ['acp'],
    env: {}
  },
  claude: {
    command: process.execPath,
    args: [path.join(root, 'node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js')],
    env: {}
  },
  codex: {
    command: process.execPath,
    args: [path.join(root, 'node_modules/@agentclientprotocol/codex-acp/dist/index.js')],
    env: {}
  }
}

const spec = specs[backend]
if (!spec) {
  console.error('unknown backend', backend)
  process.exit(1)
}

console.log(`[probe] backend=${backend} cwd=${probeCwd}`)
console.log(`[probe] spawn: ${spec.command} ${spec.args.join(' ')}`)

const child = spawn(spec.command, spec.args, {
  cwd: probeCwd,
  env: { ...process.env, ...spec.env },
  stdio: ['pipe', 'pipe', 'pipe']
})
child.on('exit', (code, signal) => console.log('[child exit]', code, signal))
let stderrBuf = ''
child.stderr.on('data', (d) => {
  stderrBuf += d.toString()
  process.stderr.write('[agent stderr] ' + d.toString())
})

const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))

let updateCount = 0
const updateKinds = new Map()

const app = client({ name: 'agent-desk-probe' })
  .onNotification(methods.client.session.update, async ({ params }) => {
    updateCount++
    const kind = params?.update?.sessionUpdate ?? 'unknown'
    updateKinds.set(kind, (updateKinds.get(kind) ?? 0) + 1)
    const upd = params.update
    let brief = ''
    try {
      if (upd.sessionUpdate === 'agent_message_chunk' || upd.sessionUpdate === 'agent_thought_chunk' || upd.sessionUpdate === 'user_message_chunk') {
        brief = JSON.stringify(upd.content)?.slice(0, 160)
      } else if (upd.sessionUpdate === 'tool_call' || upd.sessionUpdate === 'tool_call_update') {
        brief = JSON.stringify({
          toolCallId: upd.toolCallId,
          title: upd.title,
          kind: upd.kind,
          status: upd.status,
          keys: Object.keys(upd)
        }).slice(0, 400)
      } else {
        brief = JSON.stringify(upd).slice(0, 500)
      }
    } catch { brief = '?' }
    console.log(`[update #${updateCount}] ${kind} :: ${brief}`)
  })
  .onRequest(methods.client.session.requestPermission, async ({ params }) => {
    console.log('[permission request]', JSON.stringify(params).slice(0, 1200))
    const opt = params.options?.find((o) => o.kind === 'allow_once') ?? params.options?.[0]
    if (opt) return { outcome: { outcome: 'selected', optionId: opt.optionId } }
    return { outcome: { outcome: 'cancelled' } }
  })

const timeout = setTimeout(() => {
  console.error('[probe] TIMEOUT')
  try { child.kill() } catch {}
  process.exit(2)
}, 180000)

try {
  await app.connectWith(stream, async (ctx) => {
    console.log('\n[1] initialize...')
    const init = await ctx.request(methods.agent.initialize, {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {},
      clientInfo: { name: 'agent-desk-probe', version: '0.1.0' }
    })
    console.log('[init]', JSON.stringify(init, null, 2).slice(0, 3000))

    console.log('\n[2] session/new...')
    const ns = await ctx.request(methods.agent.session.new, { cwd: probeCwd, mcpServers: [] })
    console.log('[session/new]', JSON.stringify(ns, null, 2).slice(0, 4000))

    const sessionId = ns.sessionId

    console.log('\n[3] session/prompt...')
    const started = Date.now()
    const res = await ctx.request(methods.agent.session.prompt, {
      sessionId,
      prompt: [{ type: 'text', text: promptText }]
    })
    console.log(`[prompt result] (${Date.now() - started}ms)`, JSON.stringify(res, null, 2).slice(0, 1000))
    console.log('[update kinds]', JSON.stringify([...updateKinds.entries()]))

    console.log('\n[4] session/list...')
    try {
      const listed = await ctx.request(methods.agent.session.list, {})
      console.log('[session/list]', JSON.stringify(listed).slice(0, 1500))
    } catch (e) {
      console.log('[session/list] error:', String(e?.message ?? e).slice(0, 500))
    }

    console.log('\n[5] session/set_mode probe (skip if no modes)')
    if (ns.modes?.availableModes?.length) {
      console.log('[modes]', JSON.stringify(ns.modes))
      const target = ns.modes.availableModes[0]
      try {
        const r = await ctx.request(methods.agent.session.set_mode, { sessionId, modeId: target.id })
        console.log('[set_mode]', JSON.stringify(r))
        await ctx.request(methods.agent.session.set_mode, { sessionId, modeId: ns.modes.currentModeId })
      } catch (e) {
        console.log('[set_mode] error:', String(e?.message ?? e).slice(0, 300))
      }
    } else {
      console.log('(no modes in session/new response)')
    }

    console.log('\n[6] configOptions probe')
    if (ns.configOptions?.length) {
      console.log('[configOptions]', JSON.stringify(ns.configOptions).slice(0, 2000))
    } else {
      console.log('(no configOptions in session/new response)')
    }
  })
} catch (e) {
  console.error('[probe] ERROR', e)
}

clearTimeout(timeout)
try { child.kill() } catch {}
setTimeout(() => process.exit(0), 500)
