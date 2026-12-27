import { memo, useMemo } from 'react'
import { marked } from 'marked'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import go from 'highlight.js/lib/languages/go'
import ini from 'highlight.js/lib/languages/ini'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import php from 'highlight.js/lib/languages/php'
import powershell from 'highlight.js/lib/languages/powershell'
import python from 'highlight.js/lib/languages/python'
import ruby from 'highlight.js/lib/languages/ruby'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import { ChartBlock } from './ChartBlock'
import { CsvBlock } from './CsvTable'
import { LruCache } from '../lib/lru'

hljs.registerLanguage('bash', bash)
hljs.registerLanguage('c', c)
hljs.registerLanguage('cpp', cpp)
hljs.registerLanguage('csharp', csharp)
hljs.registerLanguage('css', css)
hljs.registerLanguage('diff', diff)
hljs.registerLanguage('go', go)
hljs.registerLanguage('ini', ini)
hljs.registerLanguage('java', java)
hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('json', json)
hljs.registerLanguage('markdown', markdown)
hljs.registerLanguage('php', php)
hljs.registerLanguage('powershell', powershell)
hljs.registerLanguage('python', python)
hljs.registerLanguage('ruby', ruby)
hljs.registerLanguage('rust', rust)
hljs.registerLanguage('sql', sql)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('xml', xml)
hljs.registerLanguage('yaml', yaml)

const MAX_HIGHLIGHT_CHARS = 20000

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const renderer = new marked.Renderer()
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(renderer as any).code = (token: any) => {
  const raw = typeof token === 'string' ? token : token.text
  const lang: string | undefined =
    typeof token === 'object' && typeof token.lang === 'string'
      ? token.lang.trim().split(/\s+/)[0].toLowerCase()
      : undefined
  const language = lang && hljs.getLanguage(lang) ? lang : undefined
  let html: string
  if (language && raw.length <= MAX_HIGHLIGHT_CHARS) {
    try {
      html = hljs.highlight(raw, { language, ignoreIllegals: true }).value
    } catch {
      html = escapeHtml(raw)
    }
  } else {
    html = escapeHtml(raw)
  }
  return `<pre class="md-code"><code class="hljs">${html}</code></pre>`
}
marked.use({ renderer, gfm: true, breaks: true })

// ---------- data-analysis fences (charts, CSV tables) ----------
const CHART_LANGS = new Set(['chart', 'data-chart', 'chart-json', 'graph', 'plot'])
const CSV_LANGS = new Set(['csv', 'data-table', 'datatable'])
const FENCE_OPEN_RE = /^\s*```(.*?)\s*$/
const FENCE_CLOSE_RE = /^\s*```\s*$/

type Segment = { kind: 'md'; text: string } | { kind: 'chart' | 'csv'; body: string }

const segmentsCache = new LruCache<string, Segment[]>(60)

function splitSegments(text: string): Segment[] {
  const hit = segmentsCache.get(text)
  if (hit !== undefined) return hit
  const segs = computeSegments(text)
  segmentsCache.set(text, segs)
  return segs
}

function computeSegments(text: string): Segment[] {
  const lines = text.split('\n')
  const segs: Segment[] = []
  let buf: string[] = []
  const flush = (): void => {
    if (buf.length > 0) {
      segs.push({ kind: 'md', text: buf.join('\n') })
      buf = []
    }
  }
  let i = 0
  while (i < lines.length) {
    const m = FENCE_OPEN_RE.exec(lines[i])
    if (m && lines[i].trim().startsWith('```')) {
      const lang = m[1].split(/\s+/)[0]?.toLowerCase() ?? ''
      let j = i + 1
      while (j < lines.length && !FENCE_CLOSE_RE.test(lines[j])) j++
      if (j < lines.length) {
        const special = CHART_LANGS.has(lang) ? 'chart' : CSV_LANGS.has(lang) ? 'csv' : null
        if (special) {
          flush()
          segs.push({ kind: special, body: lines.slice(i + 1, j).join('\n') })
        } else {
          // ordinary code fence: keep verbatim so its contents are never re-scanned
          for (let k = i; k <= j; k++) buf.push(lines[k])
        }
        i = j + 1
        continue
      }
    }
    buf.push(lines[i])
    i++
  }
  flush()
  return segs
}

// ---------- LaTeX (KaTeX) ----------
interface MathItem {
  token: string
  html: string
  display: boolean
}

const katexCache = new LruCache<string, string>(300)

function renderTex(tex: string, display: boolean): string {
  const key = `${display ? 'D' : 'I'}${tex}`
  const hit = katexCache.get(key)
  if (hit !== undefined) return hit
  let html: string
  try {
    html = katex.renderToString(tex, {
      displayMode: display,
      throwOnError: false,
      strict: 'ignore',
      trust: false
    })
  } catch (e) {
    html = `<span class="math-error">${escapeHtml(String((e as Error).message))}</span>`
  }
  katexCache.set(key, html)
  return html
}

function protectMath(raw: string): { text: string; items: MathItem[] } {
  const items: MathItem[] = []
  const out: string[] = []
  let i = 0
  const n = raw.length
  const pushMath = (tex: string, display: boolean): void => {
    const token = `ACKMATHTOKEN${items.length}END`
    items.push({ token, display, html: renderTex(tex.trim(), display) })
    out.push(token)
  }

  while (i < n) {
    const lineStart = i === 0 || raw[i - 1] === '\n'
    if (lineStart && raw.startsWith('```', i)) {
      const eol = raw.indexOf('\n', i)
      if (eol === -1) {
        out.push(raw.slice(i))
        break
      }
      let j = eol + 1
      let done = false
      while (j < n) {
        const nl = raw.indexOf('\n', j)
        const line = raw.slice(j, nl === -1 ? n : nl)
        if (/^\s*```\s*$/.test(line)) {
          const end = nl === -1 ? n : nl + 1
          out.push(raw.slice(i, end))
          i = end
          done = true
          break
        }
        if (nl === -1) break
        j = nl + 1
      }
      if (done) continue
      out.push(raw.slice(i))
      break
    }

    const c = raw[i]
    if (c === '`') {
      let k = i
      while (k < n && raw[k] === '`') k++
      const ticks = raw.slice(i, k)
      const close = raw.indexOf(ticks, k)
      if (close !== -1) {
        out.push(raw.slice(i, close + ticks.length))
        i = close + ticks.length
        continue
      }
      out.push(ticks)
      i = k
      continue
    }

    if (c === '\\' && i + 1 < n) {
      const nx = raw[i + 1]
      if (nx === '[' || nx === '(') {
        const closer = nx === '[' ? '\\]' : '\\)'
        const close = raw.indexOf(closer, i + 2)
        if (close !== -1) {
          pushMath(raw.slice(i + 2, close), nx === '[')
          i = close + 2
          continue
        }
      }
      if (nx === '$' || nx === '\\') {
        out.push(raw.slice(i, i + 2))
        i += 2
        continue
      }
      out.push(c)
      i++
      continue
    }

    if (c === '$') {
      if (raw[i + 1] === '$') {
        const close = raw.indexOf('$$', i + 2)
        if (close !== -1) {
          pushMath(raw.slice(i + 2, close), true)
          i = close + 2
          continue
        }
      } else {
        const after = raw[i + 1] ?? ''
        if (after && after !== '\n' && !/\s/.test(after)) {
          let j = i + 1
          let found = -1
          while (j < n) {
            const cj = raw[j]
            if (cj === '\\') {
              j += 2
              continue
            }
            if (cj === '$') {
              const prev = raw[j - 1] ?? ''
              const next = raw[j + 1] ?? ''
              if (!/\s/.test(prev) && !/[0-9]/.test(next)) {
                found = j
                break
              }
              break
            }
            if (cj === '\n' && raw[j + 1] === '\n') break
            j++
          }
          if (found !== -1) {
            pushMath(raw.slice(i + 1, found), false)
            i = found + 1
            continue
          }
        }
      }
      out.push('$')
      i++
      continue
    }

    out.push(c)
    i++
  }
  return { text: out.join(''), items }
}

// ---------- markdown table enhancement ----------
const NUMERIC_TEXT_RE = /^[-+]?[$€£¥]?\s?\d[\d,._]*\s?(%|€|\$|£|¥)?$/

function isNumericText(s: string): boolean {
  const t = s.trim()
  return t.length > 0 && t.length <= 24 && NUMERIC_TEXT_RE.test(t)
}

function enhanceTables(html: string): string {
  if (!html.includes('<table')) return html
  try {
    const doc = new DOMParser().parseFromString(`<div id="__mdroot">${html}</div>`, 'text/html')
    const root = doc.getElementById('__mdroot')
    if (!root) return html
    root.querySelectorAll('table').forEach((table) => {
      const rows = Array.from(table.querySelectorAll('tr'))
      const cols = Math.max(...rows.map((r) => r.children.length), 0)
      const numericCols = Array.from({ length: cols }, (_, ci) => {
        const cells = rows
          .map((r) => r.children[ci])
          .filter((c): c is Element => !!c && c.tagName === 'TD')
        return cells.length > 0 && cells.every((c) => isNumericText(c.textContent ?? ''))
      })
      rows.forEach((r) => {
        Array.from(r.children).forEach((cell, ci) => {
          if (numericCols[ci]) cell.classList.add('num')
        })
      })
      const wrap = doc.createElement('div')
      wrap.className = 'md-table-wrap'
      table.parentNode?.insertBefore(wrap, table)
      wrap.appendChild(table)
    })
    return root.innerHTML
  } catch {
    return html
  }
}

const mdCache = new LruCache<string, string>(80)

function renderMd(raw: string): string {
  if (!raw.trim()) return ''
  const hit = mdCache.get(raw)
  if (hit !== undefined) return hit
  const html = renderMdUncached(raw)
  mdCache.set(raw, html)
  return html
}

function renderMdUncached(raw: string): string {
  let text = raw
  let items: MathItem[] = []
  if (raw.includes('$') || raw.includes('\\')) {
    const res = protectMath(raw)
    text = res.text
    items = res.items
  }
  let html: string
  try {
    html = marked.parse(text, { async: false }) as string
  } catch {
    return escapeHtml(raw).replace(/\n/g, '<br>')
  }
  html = enhanceTables(html)
  for (const it of items) {
    if (it.display) {
      const pRe = new RegExp(`<p>\\s*${it.token}\\s*</p>`)
      if (pRe.test(html)) {
        html = html.replace(pRe, `<div class="math-display">${it.html}</div>`)
        continue
      }
    }
    html = html.split(it.token).join(it.html)
  }
  return html
}

const MdChunk = memo(function MdChunk({ text }: { text: string }): React.JSX.Element {
  const html = useMemo(() => renderMd(text), [text])
  return <div className="md-chunk" dangerouslySetInnerHTML={{ __html: html }} />
})

export const Markdown = memo(function Markdown({ text }: { text: string }): React.JSX.Element {
  const segments = useMemo(() => splitSegments(text), [text])
  return (
    <div className="md">
      {segments.map((seg, i) =>
        seg.kind === 'md' ? (
          <MdChunk key={i} text={seg.text} />
        ) : seg.kind === 'chart' ? (
          <ChartBlock key={i} text={seg.body} />
        ) : (
          <CsvBlock key={i} text={seg.body} />
        )
      )}
    </div>
  )
})
