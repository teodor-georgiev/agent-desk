import { spawn } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { client, ndJsonStream, methods, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const mode = process.argv[2] ?? 'config'
const probeCwd = path.join(root, '.probe-cwd')
fs.mkdirSync(probeCwd, { recursive: true })

const ccCli = 'C:/Users/Toni/AppData/Roaming/npm/node_modules/command-code/dist/index.mjs'
const extraArgs = mode === 'bypass' ? ['--permission-mode', 'bypass'] : mode === 'flags' ? ['-m', 'deepseek/deepseek-v4.1-flash-fast', '--effort', 'high'] : mode === 'permshort' ? ['--permission-mode', 'yolo'] : []
const child = spawn(process.execPath, [ccCli, ...extraArgs, 'acp'], {
  cwd: probeCwd,
  env: { ...process.env },
  stdio: ['pipe', 'pipe', 'pipe']
})
child.stderr.on('data', (d) => process.stderr.write('[stderr] ' + d.toString()))

const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))
const app = client({ name: 'agent-desk-probe2' }).onNotification(methods.client.session.update, async ({ params }) => {
  const u = params.update
  const k = u.sessionUpdate
  if (k === 'config_option_update' || k === 'current_mode_update' || k === 'session_info_update') {
    console.log('[update]', k, JSON.stringify(u).slice(0, 800))
  }
})

const t = setTimeout(() => { console.log('TIMEOUT'); child.kill(); process.exit(2) }, 90000)

try {
  await app.connectWith(stream, async (ctx) => {
    await ctx.request(methods.agent.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    const nsReq = { cwd: probeCwd, mcpServers: [] }
    if (mode === 'newopt') {
      nsReq.configOptions = [
        { configId: 'model', value: 'deepseek/deepseek-v4.1-flash-fast' },
        { configId: 'effort', value: 'high' }
      ]
    }
    let ns
    try {
      ns = await ctx.request(methods.agent.session.new, nsReq)
    } catch (e) {
      console.log('[session/new error]', String(e?.message ?? e).slice(0, 500))
      throw e
    }
    console.log('[session/new] modes.currentModeId =', ns.modes?.currentModeId, ' config current =', JSON.stringify(ns.configOptions?.map((o) => [o.id, o.currentValue])))
    if (mode === 'config') {
      console.log('[set_config_option] -> deepseek/deepseek-v4.1-flash-fast')
      try {
        const r = await ctx.request(methods.agent.session.setConfigOption, {
          sessionId: ns.sessionId, configId: 'model', value: 'deepseek/deepseek-v4.1-flash-fast'
        })
        console.log('[set_config_option result]', JSON.stringify(r).slice(0, 600))
      } catch (e) {
        console.log('[set_config_option error]', String(e?.message ?? e).slice(0, 300))
      }
      console.log('[set_mode] -> bypass')
      try {
        const r = await ctx.request(methods.agent.session.setMode, { sessionId: ns.sessionId, modeId: 'bypass' })
        console.log('[set_mode result]', JSON.stringify(r).slice(0, 300))
      } catch (e) {
        console.log('[set_mode error]', String(e?.message ?? e).slice(0, 300))
      }
    }
    if (mode === 'bypass') {
      console.log('[bypass spawn] modes =', JSON.stringify(ns.modes?.currentModeId))
    }
    const res = await ctx.request(methods.agent.session.prompt, { sessionId: ns.sessionId, prompt: [{ type: 'text', text: 'Reply OK' }] })
    console.log('[prompt]', JSON.stringify(res).slice(0, 300))
  })
} catch (e) {
  console.error('[probe2] ERROR', e?.message ?? e)
}
clearTimeout(t)
child.kill()
setTimeout(() => process.exit(0), 300)
