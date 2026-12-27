import { memo, useMemo } from 'react'
import { LruCache } from '../lib/lru'

function detectDelimiter(header: string): string {
  const counts: Record<string, number> = {
    ',': 0,
    ';': 0,
    '\t': 0,
    '|': 0
  }
  let inQuote = false
  for (let i = 0; i < header.length; i++) {
    const c = header[i]
    if (c === '"') inQuote = !inQuote
    else if (!inQuote && c in counts) counts[c]++
  }
  let best: string | null = null
  let bestN = 0
  for (const d of [',', ';', '\t', '|']) {
    if (counts[d] > bestN) {
      best = d
      bestN = counts[d]
    }
  }
  return best ?? ','
}

function parseDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuote = false
  let i = 0
  const n = text.length
  const pushField = (): void => {
    row.push(field)
    field = ''
  }
  const pushRow = (): void => {
    pushField()
    rows.push(row)
    row = []
  }
  while (i < n) {
    const c = text[i]
    if (inQuote) {
      if (c === '"') {
        if (i + 1 < n && text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuote = false
        i++
        continue
      }
      field += c
      i++
      continue
    }
    if (c === '"' && field.length === 0) {
      inQuote = true
      i++
      continue
    }
    if (c === delim) {
      pushField()
      i++
      continue
    }
    if (c === '\r') {
      if (i + 1 < n && text[i + 1] === '\n') i++
      pushRow()
      i++
      continue
    }
    if (c === '\n') {
      pushRow()
      i++
      continue
    }
    field += c
    i++
  }
  if (field.length > 0 || row.length > 0) pushRow()
  return rows.filter((r) => r.some((c) => c.trim().length > 0))
}

function isNumericCell(v: string): boolean {
  const s = v.trim()
  if (!s || s.length > 24) return false
  return /^[-+]?[$€£¥]?\s?\d[\d,._]*\s?(%|€|\$|£)?$/.test(s) || /^[-+]?\d+(\.\d+)?e[-+]?\d+$/i.test(s)
}

interface ParsedCsv {
  head: string[]
  body: string[][]
  numericCols: boolean[]
}

const csvCache = new LruCache<string, ParsedCsv | null>(60)

function parseTable(text: string): ParsedCsv | null {
  const hit = csvCache.get(text)
  if (hit !== undefined) return hit
  let out: ParsedCsv | null = null
  const trimmed = text.replace(/^\s+/, '')
  if (trimmed.trim()) {
    const firstLine = trimmed.split(/\r?\n/, 1)[0]
    const delim = detectDelimiter(firstLine)
    const rows = parseDelimited(text, delim)
    if (rows.length > 0) {
      const [head, ...body] = rows
      const numericCols = head.map((_, ci) => {
        const vals = body.map((r) => r[ci] ?? '').filter((v) => v.trim().length > 0)
        return vals.length > 0 && vals.every(isNumericCell)
      })
      out = { head, body, numericCols }
    }
  }
  csvCache.set(text, out)
  return out
}

export const CsvBlock = memo(function CsvBlock({ text }: { text: string }): React.JSX.Element | null {
  const table = useMemo(() => parseTable(text), [text])

  if (!table) return null
  const { head, body, numericCols } = table
  return (
    <div className="data-card data-card-table">
      <div className="md-table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              {head.map((c, i) => (
                <th key={i} className={numericCols[i] ? 'num' : undefined}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((r, ri) => (
              <tr key={ri}>
                {head.map((_, ci) => (
                  <td key={ci} className={numericCols[ci] ? 'num' : undefined}>
                    {r[ci] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
})
