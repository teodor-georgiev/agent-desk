import type { WebSearchResult, WebSearchSource } from '../shared/types'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'

const SEARCH_TIMEOUT_MS = 7000
const PAGE_TIMEOUT_MS = 9000
const MAX_QUERIES = 4
const MAX_PER_ENGINE = 8
const MAX_SOURCES = 6
const MAX_EXCERPT_CHARS = 2800
const MAX_CONTEXT_CHARS = 14000
const MAX_SEARCH_BYTES = 500_000
const MAX_PAGE_BYTES = 700_000
const CACHE_TTL_MS = 10 * 60 * 1000
const CACHE_MAX = 80

const STOPWORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'all', 'also', 'am', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'because',
  'been', 'before', 'being', 'below', 'between', 'both', 'but', 'by', 'can', 'could', 'did', 'do', 'does', 'doing', 'down',
  'during', 'each', 'few', 'for', 'from', 'further', 'get', 'got', 'had', 'has', 'have', 'having', 'he', 'her', 'here',
  'hers', 'herself', 'him', 'himself', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'just', 'like',
  'me', 'more', 'most', 'my', 'myself', 'no', 'nor', 'not', 'now', 'of', 'off', 'on', 'once', 'only', 'or', 'other', 'our',
  'ours', 'ourselves', 'out', 'over', 'own', 'please', 'same', 'she', 'should', 'so', 'some', 'such', 'than', 'that', 'the',
  'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to', 'too', 'under',
  'until', 'up', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'whom', 'why', 'will', 'with',
  'would', 'you', 'your', 'yours', 'yourself', 'yourselves'
])

interface RawHit {
  title: string
  url: string
  snippet: string
  engine: string
  pos: number
  queryIndex: number
}

function compact(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s
}

function stripCode(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/<[^>\n]+>/g, ' ')
}

function cleanPrompt(text: string): string {
  let t = stripCode(text).replace(/\s+/g, ' ').trim()
  t = t.replace(/^(?:please\s+|hey\s+|hi\s+|ok\s+|okay\s+|so\s+)+/i, '')
  t = t.replace(/^(?:can you|could you|would you|will you|do you mind)\s+/i, '')
  t = t.replace(/^(?:search(?:\s+the)?\s+web|web\s*search|look\s+up|look\s+for)\s*[:\-–]?\s*/i, '')
  return t.trim()
}

function keywordsOf(cleaned: string): string {
  const words = cleaned
    .replace(/[^\p{L}\p{N}+#./:_-]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  const kept = words.filter((w) => w.length >= 2 && !STOPWORDS.has(w.toLowerCase()))
  return kept.slice(0, 10).join(' ')
}

export function buildQueries(promptText: string): string[] {
  const cleaned = cleanPrompt(promptText).slice(0, 220)
  if (!cleaned) return []
  const out: string[] = []
  const push = (q: string): void => {
    const v = q.replace(/\s+/g, ' ').trim()
    if (v.length < 2) return
    if (out.some((x) => x.toLowerCase() === v.toLowerCase())) return
    if (out.length < MAX_QUERIES) out.push(v.slice(0, 200))
  }
  push(cleaned)
  const kw = keywordsOf(cleaned).slice(0, 160)
  if (kw) push(kw)
  const parts = cleaned
    .split(/(?:\?+|(?<=[.!;])\s+|\s+(?:and|vs\.?|versus|compared to)\s+)/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 8 && s.split(/\s+/).length >= 2)
  for (const p of parts.slice(0, 2)) push(p.slice(0, 160))
  return out.slice(0, MAX_QUERIES)
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™'
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (m, code: string) => {
    if (code.startsWith('#')) {
      const n = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      if (Number.isFinite(n) && n > 0 && n <= 0x10ffff) {
        try {
          return String.fromCodePoint(n)
        } catch {
          return m
        }
      }
      return ' '
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? m
  })
}

function htmlToText(html: string): string {
  let t = html.replace(/<!--[\s\S]*?-->/g, ' ')
  t = t.replace(/<(script|style|noscript|svg|template|iframe|canvas|object)\b[\s\S]*?<\/\1>/gi, ' ')
  t = t.replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer|blockquote|pre)>/gi, '\n')
  t = t.replace(/<br\s*\/?>/gi, '\n')
  t = t.replace(/<[^>]*>/g, ' ')
  t = decodeEntities(t)
  return t
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\u00a0]+/g, ' ').trim())
    .filter((line, i, arr) => line.length > 0 || (i > 0 && arr[i - 1].length > 0))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function attr(tag: string, name: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
  const m = re.exec(tag)
  return m ? decodeEntities(m[1] ?? m[2] ?? '') : ''
}

interface FetchTextResult {
  status: number
  text: string
  contentType: string
  url: string
}

async function fetchText(
  url: string,
  opts: { timeoutMs: number; maxBytes?: number; headers?: Record<string, string> }
): Promise<FetchTextResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'en-US,en;q=0.9',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        ...opts.headers
      }
    })
    const max = opts.maxBytes ?? MAX_SEARCH_BYTES
    const chunks: Buffer[] = []
    let total = 0
    if (res.body) {
      const reader = res.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.length === 0) continue
        if (total + value.length > max) {
          chunks.push(Buffer.from(value.subarray(0, max - total)))
          total = max
          try {
            await reader.cancel()
          } catch {
            /* ignore */
          }
          break
        }
        chunks.push(Buffer.from(value))
        total += value.length
      }
    }
    let text = Buffer.concat(chunks).toString('utf8')
    if (!text && res.body) text = await res.text()
    return { status: res.status, text, contentType: res.headers.get('content-type') ?? '', url: res.url || url }
  } finally {
    clearTimeout(timer)
  }
}

function decodeDdgHref(href: string): string {
  let h = href.trim()
  if (h.startsWith('//')) h = `https:${h}`
  try {
    const u = new URL(h)
    if (/(^|\.)duckduckgo\.com$/.test(u.hostname)) {
      const uddg = u.searchParams.get('uddg')
      if (uddg) return uddg
      return ''
    }
    return u.toString()
  } catch {
    return ''
  }
}

function parseDdgHtml(html: string, queryIndex: number): RawHit[] {
  const out: RawHit[] = []
  const anchors: { url: string; title: string; end: number }[] = []
  const re = /<a\b([^>]*\bclass\s*=\s*"[^"]*\bresult__a\b[^"]*"[^>]*)>([\s\S]*?)<\/a>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    anchors.push({
      url: decodeDdgHref(attr(m[1], 'href')),
      title: compact(htmlToText(m[2])),
      end: re.lastIndex
    })
  }
  for (let i = 0; i < anchors.length && out.length < MAX_PER_ENGINE; i++) {
    const a = anchors[i]
    if (!a.url || !a.title) continue
    const sliceEnd = i + 1 < anchors.length ? anchors[i + 1].end : html.length
    const segment = html.slice(a.end, Math.min(sliceEnd, a.end + 6000))
    const sm = /<(?:a|div)\b[^>]*class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/i.exec(segment)
    const snippet = sm ? compact(htmlToText(sm[1])) : ''
    out.push({
      title: truncate(a.title, 140),
      url: a.url,
      snippet: truncate(snippet, 400),
      engine: 'duckduckgo',
      pos: out.length,
      queryIndex
    })
  }
  return out
}

function parseDdgLite(html: string, queryIndex: number): RawHit[] {
  const out: RawHit[] = []
  const anchors: { url: string; title: string; end: number }[] = []
  const re = /<a\b([^>]*\bclass\s*=\s*['"][^'"]*\bresult-link\b[^'"]*['"][^>]*)>([\s\S]*?)<\/a>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    anchors.push({
      url: decodeDdgHref(attr(m[1], 'href')),
      title: compact(htmlToText(m[2])),
      end: re.lastIndex
    })
  }
  for (let i = 0; i < anchors.length && out.length < MAX_PER_ENGINE; i++) {
    const a = anchors[i]
    if (!a.url || !a.title) continue
    const sliceEnd = i + 1 < anchors.length ? anchors[i + 1].end : html.length
    const segment = html.slice(a.end, Math.min(sliceEnd, a.end + 5000))
    const sm = /<td\b[^>]*class=['"][^'"]*\bresult-snippet\b[^'"]*['"][^>]*>([\s\S]*?)<\/td>/i.exec(segment)
    const snippet = sm ? compact(htmlToText(sm[1])) : ''
    out.push({
      title: truncate(a.title, 140),
      url: a.url,
      snippet: truncate(snippet, 400),
      engine: 'duckduckgo-lite',
      pos: out.length,
      queryIndex
    })
  }
  return out
}

function decodeBingHref(href: string): string {
  let h = href.trim()
  if (h.startsWith('//')) h = `https:${h}`
  try {
    const u = new URL(h)
    if (/(^|\.)bing\.com$/.test(u.hostname) && u.pathname.startsWith('/ck/')) {
      const raw = u.searchParams.get('u') ?? ''
      if (raw.startsWith('a1')) {
        const b64 = raw.slice(2).replace(/-/g, '+').replace(/_/g, '/')
        const decoded = Buffer.from(b64, 'base64').toString('utf8')
        if (/^https?:\/\//.test(decoded)) return decoded
      }
      return ''
    }
    return u.toString()
  } catch {
    return ''
  }
}

function parseBing(html: string, queryIndex: number): RawHit[] {
  const out: RawHit[] = []
  const parts = html.split(/<li\b[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>/i).slice(1)
  for (let i = 0; i < parts.length && out.length < MAX_PER_ENGINE; i++) {
    const block = parts[i].split(/<li\b[^>]*class="[^"]*\bb_algo\b/i)[0]
    const hm = /<h2\b[^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(block)
    if (!hm) continue
    const url = decodeBingHref(attr(hm[1], 'href'))
    const title = compact(htmlToText(hm[2]))
    if (!url || !title) continue
    let snippet = ''
    const sm = /<(?:p|div)\b[^>]*class="[^"]*\bb_(?:lineclamp\d*|caption)\b[^"]*"[^>]*>([\s\S]*?)<\/(?:p|div)>/i.exec(block)
    if (sm) {
      const cleanedBlock = sm[1].replace(/<a\b[^>]*class="[^"]*b_algoReadMore[^"]*"[\s\S]*?<\/a>/gi, ' ')
      snippet = compact(htmlToText(cleanedBlock))
    }
    out.push({
      title: truncate(title, 140),
      url,
      snippet: truncate(snippet, 400),
      engine: 'bing',
      pos: out.length,
      queryIndex
    })
  }
  return out
}

async function runSearchQuery(query: string, queryIndex: number): Promise<RawHit[]> {
  const encoded = encodeURIComponent(query)
  const [ddg, bing] = await Promise.allSettled([
    fetchText(`https://html.duckduckgo.com/html/?q=${encoded}`, { timeoutMs: SEARCH_TIMEOUT_MS }),
    fetchText(`https://www.bing.com/search?q=${encoded}&setlang=en`, { timeoutMs: SEARCH_TIMEOUT_MS })
  ])
  const hits: RawHit[] = []
  if (ddg.status === 'fulfilled' && ddg.value.status === 200) {
    hits.push(...parseDdgHtml(ddg.value.text, queryIndex))
  }
  if (!hits.some((h) => h.engine.startsWith('duckduckgo'))) {
    try {
      const lite = await fetchText(`https://lite.duckduckgo.com/lite/?q=${encoded}`, {
        timeoutMs: SEARCH_TIMEOUT_MS,
        maxBytes: 300_000
      })
      if (lite.status === 200) hits.push(...parseDdgLite(lite.text, queryIndex))
    } catch {
      /* ignore fallback failure */
    }
  }
  if (bing.status === 'fulfilled' && bing.value.status === 200) {
    hits.push(...parseBing(bing.value.text, queryIndex))
  }
  return hits
}

const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
  'gclid', 'fbclid', 'msclkid', 'yclid', 'mc_cid', 'mc_eid', 'igshid', 'ref', 'ref_src'
])

function normalizeUrl(raw: string): { url: string; key: string; domain: string } | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    for (const k of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(k.toLowerCase())) u.searchParams.delete(k)
    }
    u.hash = ''
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '')
    if (!u.hostname.includes('.') || /(^|\.)(duckduckgo|bing)\.com$/.test(u.hostname)) return null
    const path = u.pathname.replace(/\/+$/, '') || '/'
    return { url: u.toString(), key: `${u.hostname}${path}${u.search}`, domain: u.hostname }
  } catch {
    return null
  }
}

function aggregate(hits: RawHit[]): WebSearchSource[] {
  interface Agg extends WebSearchSource {
    score: number
    bestPos: number
    seenQueries: Set<number>
    seenEngines: Set<string>
  }
  const map = new Map<string, Agg>()
  for (const h of hits) {
    const norm = normalizeUrl(h.url)
    if (!norm) continue
    let a = map.get(norm.key)
    if (!a) {
      a = {
        ...norm,
        title: h.title,
        snippet: h.snippet,
        excerpt: undefined,
        score: 0,
        bestPos: h.pos,
        seenQueries: new Set(),
        seenEngines: new Set()
      }
      map.set(norm.key, a)
    }
    if (!a.seenQueries.has(h.queryIndex)) {
      a.seenQueries.add(h.queryIndex)
      const qWeight = h.queryIndex === 0 ? 1 : 0.75
      const posScore = Math.max(0.5, 10 - Math.min(h.pos, 9)) * 0.6 * qWeight
      a.score += posScore + 2.5
      a.bestPos = Math.min(a.bestPos, h.pos)
    }
    a.seenEngines.add(h.engine)
    if (h.pos < 3) a.score += 0.8
    if (h.title.length > a.title.length && h.title.length <= 140) a.title = h.title
    if (h.snippet.length > a.snippet.length) a.snippet = h.snippet
  }
  for (const a of map.values()) a.score += Math.max(0, a.seenEngines.size - 1) * 1.5
  return [...map.values()]
    .sort((x, y) => y.score - x.score || x.bestPos - y.bestPos)
    .slice(0, MAX_SOURCES)
    .map((a) => ({
      title: a.title,
      url: a.url,
      domain: a.domain,
      snippet: a.snippet,
      ...(a.excerpt ? { excerpt: a.excerpt } : {})
    }))
}

function extractReadable(html: string): string {
  let body = html
  const art = /<article\b[\s\S]*?<\/article>/i.exec(html)
  const main = /<main\b[\s\S]*?<\/main>/i.exec(html)
  if (art && htmlToText(art[0]).length > 500) body = art[0]
  else if (main && htmlToText(main[0]).length > 500) body = main[0]
  else {
    const bm = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)
    if (bm) body = bm[1]
  }
  body = body.replace(/<(nav|header|footer|aside|form|dialog)\b[\s\S]*?<\/\1>/gi, ' ')
  let text = htmlToText(body).replace(/\n{2,}/g, '\n')
  if (text.length > MAX_EXCERPT_CHARS) text = text.slice(0, MAX_EXCERPT_CHARS)
  return text.trim()
}

async function enrichSources(sources: WebSearchSource[]): Promise<void> {
  await Promise.all(
    sources.map(async (s) => {
      if (/\.(pdf|zip|rar|7z|gz|tar|exe|msi|dmg|png|jpe?g|gif|webp|mp4|mp3|wav|docx?|xlsx?|pptx?)(\?|$)/i.test(s.url)) return
      try {
        const r = await fetchText(s.url, {
          timeoutMs: PAGE_TIMEOUT_MS,
          maxBytes: MAX_PAGE_BYTES,
          headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' }
        })
        if (r.status < 200 || r.status >= 400) return
        if (r.contentType && !/text\/html|application\/xhtml|text\/plain/i.test(r.contentType)) return
        const titleM = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(r.text)
        const pageTitle = titleM ? compact(decodeEntities(titleM[1])) : ''
        if ((!s.title || s.title.length < 6) && pageTitle) s.title = truncate(pageTitle, 140)
        const excerpt = extractReadable(r.text)
        if (excerpt) s.excerpt = excerpt
      } catch {
        /* keep snippet-only source */
      }
    })
  )
}

function buildWebSearchContext(result: WebSearchResult): string {
  const { queries, sources } = result
  if (sources.length === 0) return ''
  const lines: string[] = []
  lines.push('[agent-desk · web search]')
  lines.push(
    `agent-desk ran live web searches (${queries.map((q) => `"${q}"`).join(', ')}) and found the sources below. ` +
      'Use them the way ChatGPT web search does: ground your answer in these sources where relevant, and cite them inline with bracketed numbers like [1], [2] matching the numbered list. ' +
      'Never invent a citation number that is not listed. If the sources do not answer the question, say so plainly instead of guessing.'
  )
  lines.push('')
  let used = 0
  for (let i = 0; i < sources.length; i++) {
    const s = sources[i]
    const block: string[] = [`[${i + 1}] ${s.title} — ${s.url}`]
    if (s.snippet) block.push(`    ${s.snippet}`)
    if (s.excerpt) block.push(`    Page excerpt: ${s.excerpt}`)
    block.push('')
    const addition = block.join('\n').length
    if (used + addition > MAX_CONTEXT_CHARS) break
    lines.push(...block)
    used += addition
  }
  return lines.join('\n').trim()
}

async function performSearch(promptText: string): Promise<WebSearchResult> {
  const started = Date.now()
  const queries = buildQueries(promptText)
  if (queries.length === 0) {
    return { queries, sources: [], tookMs: Date.now() - started, error: 'Nothing to search for' }
  }
  const settled = await Promise.allSettled(queries.map((q, i) => runSearchQuery(q, i)))
  const hits: RawHit[] = []
  for (const r of settled) if (r.status === 'fulfilled') hits.push(...r.value)
  if (hits.length === 0) {
    return { queries, sources: [], tookMs: Date.now() - started, error: 'Web search returned no results' }
  }
  const sources = aggregate(hits)
  await enrichSources(sources)
  const result: WebSearchResult = { queries, sources, tookMs: Date.now() - started }
  result.context = buildWebSearchContext(result)
  return result
}

const cache = new Map<string, { at: number; result: WebSearchResult }>()
const inflight = new Map<string, Promise<WebSearchResult>>()

function cacheKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 400)
}

export async function webSearch(promptText: string): Promise<WebSearchResult> {
  const key = cacheKey(promptText)
  if (!key) return { queries: [], sources: [], tookMs: 0, error: 'Nothing to search for' }
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { ...hit.result, cached: true }
  const pending = inflight.get(key)
  if (pending) return pending
  const p = performSearch(promptText)
    .then((res) => {
      if (res.sources.length > 0) {
        cache.set(key, { at: Date.now(), result: res })
        if (cache.size > CACHE_MAX) {
          const first = cache.keys().next().value
          if (first) cache.delete(first)
        }
      }
      return res
    })
    .catch(
      (e): WebSearchResult => ({
        queries: buildQueries(promptText),
        sources: [],
        tookMs: 0,
        error: String((e as Error)?.message ?? e)
      })
    )
    .finally(() => {
      inflight.delete(key)
    })
  inflight.set(key, p)
  return p
}
