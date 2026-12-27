import type { AvailableCommand } from '../../../shared/types'

export interface SlashInput {
  name: string
  args: string
  raw: string
}

export interface SlashItem {
  name: string
  description: string
  hint?: string
  aliases?: string[]
  local?: boolean
  preferAgent?: boolean
}

export type SlashDispatch =
  | { kind: 'local'; item: SlashItem }
  | { kind: 'agent'; name: string; agentMatch: boolean }

export const LOCAL_SLASH_COMMANDS: SlashItem[] = [
  { name: 'new', aliases: ['clear'], description: 'Start a new session', local: true },
  { name: 'mode', hint: '[mode]', description: 'Show or switch the permission mode', local: true },
  { name: 'model', hint: '[model]', description: 'Switch the model', local: true },
  { name: 'effort', hint: '[level]', description: 'Set reasoning effort for the current model', local: true },
  { name: 'plan', hint: '[task]', description: 'Enter plan mode, optionally starting on a task', local: true },
  { name: 'rename', hint: '[name]', description: 'Rename the current session', local: true, preferAgent: true },
  { name: 'theme', hint: '[dark|light]', description: 'Switch the theme', local: true },
  { name: 'copy', description: 'Copy the last reply to the clipboard', local: true },
  { name: 'help', description: 'Show available slash commands', local: true }
]

export function parseSlashInput(text: string): SlashInput | null {
  const t = text.trim()
  if (!t.startsWith('/') || t.includes('\n')) return null
  const m = /^\/([A-Za-z0-9_:-]+)(?:\s+([\s\S]*))?$/.exec(t)
  if (!m) return null
  return { name: m[1], args: (m[2] ?? '').trim(), raw: t }
}

export function slashQuery(text: string): string | null {
  if (!text.startsWith('/') || text.includes('\n')) return null
  const rest = text.slice(1)
  if (/\s/.test(rest)) return null
  return rest
}

export function slashCommandText(name: string, args: string): string {
  return args ? `/${name} ${args}` : `/${name}`
}

export function findLocalCommand(name: string): SlashItem | null {
  const q = name.toLowerCase()
  for (const item of LOCAL_SLASH_COMMANDS) {
    if (item.name.toLowerCase() === q) return item
    if ((item.aliases ?? []).some((a) => a.toLowerCase() === q)) return item
  }
  return null
}

export function resolveAgentCommand(name: string, commands: AvailableCommand[]): AvailableCommand | undefined {
  const q = name.toLowerCase()
  const find = (n: string): AvailableCommand | undefined => commands.find((c) => c.name.toLowerCase() === n)
  return find(q) ?? find(`skill:${q}`) ?? find(`$${q}`)
}

export function resolveSlashDispatch(name: string, agentCommands: AvailableCommand[]): SlashDispatch {
  const local = findLocalCommand(name)
  const agent = resolveAgentCommand(name, agentCommands)
  const agentOwnsName = !!agent && local !== null && agent.name.toLowerCase() === local.name.toLowerCase()
  if (local && !(local.preferAgent && agentOwnsName)) {
    return { kind: 'local', item: local }
  }
  return { kind: 'agent', name: agent?.name ?? name, agentMatch: !!agent }
}

export function mergeSlashCommands(agent: AvailableCommand[] | undefined): SlashItem[] {
  const list = agent ?? []
  const agentByName = new Map(list.map((c) => [c.name.toLowerCase(), c]))
  const shadowed = new Set<string>()
  const out: SlashItem[] = []
  for (const item of LOCAL_SLASH_COMMANDS) {
    shadowed.add(item.name.toLowerCase())
    for (const a of item.aliases ?? []) shadowed.add(a.toLowerCase())
    const match = item.preferAgent ? agentByName.get(item.name.toLowerCase()) : undefined
    if (match) {
      out.push({ name: match.name, description: match.description, hint: match.inputHint })
    } else {
      out.push(item)
    }
  }
  for (const c of list) {
    if (shadowed.has(c.name.toLowerCase())) continue
    out.push({ name: c.name, description: c.description, hint: c.inputHint })
  }
  return out
}

export function rankSlashCommands(items: SlashItem[], query: string): SlashItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return items
  const scored: { item: SlashItem; score: number }[] = []
  for (const item of items) {
    const name = item.name.toLowerCase()
    const aliases = (item.aliases ?? []).map((a) => a.toLowerCase())
    const desc = item.description.toLowerCase()
    let score = 0
    if (name.startsWith(q)) score = 100
    else if (aliases.some((a) => a.startsWith(q))) score = 90
    else if (name.includes(q)) score = 70
    else if (aliases.some((a) => a.includes(q))) score = 60
    else if (desc.includes(q)) score = 30
    if (score > 0) scored.push({ item, score })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.map((s) => s.item)
}
