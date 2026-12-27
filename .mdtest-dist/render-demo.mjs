import fs from 'node:fs'
import path from 'node:path'
import { React, renderToStaticMarkup, Markdown } from './entry.mjs'

const ROOT = 'C:/Users/Toni/agent-desk'
const assetsDir = path.join(ROOT, 'out/renderer/assets')
const cssFile = fs
  .readdirSync(assetsDir)
  .filter((f) => /^index-.*\.css$/.test(f))
  .sort((a, b) => fs.statSync(path.join(assetsDir, b)).mtimeMs - fs.statSync(path.join(assetsDir, a)).mtimeMs)[0]
let css = fs.readFileSync(path.join(assetsDir, cssFile), 'utf8')

let inlined = 0
css = css.replace(/url\(\.\/([^)]+)\)/g, (m, f) => {
  const name = String(f || '').trim().replace(/^["']|["']$/g, '')
  if (!name || name.startsWith('data:')) return m
  const p = path.join(assetsDir, name)
  if (!fs.existsSync(p)) return m
  const ext = path.extname(name).toLowerCase()
  const mime =
    ext === '.woff2'
      ? 'font/woff2'
      : ext === '.woff'
        ? 'font/woff'
        : ext === '.ttf'
          ? 'font/ttf'
          : ext === '.png'
            ? 'image/png'
            : 'application/octet-stream'
  inlined++
  return `url(data:${mime};base64,${fs.readFileSync(p).toString('base64')})`
})
console.log('css file', cssFile, 'fonts inlined', inlined, 'css size', css.length)

const sample = [
  '# Data analysis preview',
  '',
  'This is how agent-desk renders data replies: **colored charts**, styled tables and LaTeX formulas inline in the chat.',
  '',
  '## CV robust cost (lower is better)',
  '',
  '```chart',
  JSON.stringify({
    type: 'grouped',
    title: 'VN2 CV robust cost',
    subtitle: 'formula: mean + 0.45·std + 0.15·(worst − mean)',
    labels: ['dev', 'hold-144', 'full-10'],
    series: [
      { name: 'baseline v3', values: [0.40962, 0.40282, 0.41137], color: '#8b9bb4' },
      { name: 'chronos-3 blend', values: [0.40863, 0.40074, 0.41009], color: '#4a7fe8' }
    ]
  }),
  '```',
  '',
  '```chart',
  JSON.stringify({
    type: 'bar',
    title: 'Monthly spend by tool',
    subtitle: 'colored per-bar, values labeled',
    unit: '€',
    showValues: true,
    data: [
      { label: 'Claude', value: 124.5, color: '#d96b8f' },
      { label: 'Codex', value: 79.0, color: '#58c27d' },
      { label: 'OpenCode', value: 31.2, color: '#e8a33d' },
      { label: 'Chronos', value: 18.4, color: '#9b7fe8' }
    ]
  }),
  '```',
  '',
  '```chart',
  JSON.stringify({
    type: 'stacked',
    title: 'WAPE by horizon (stacked)',
    labels: ['h1', 'h2', 'h3'],
    series: [
      { name: 'v3 poisson', values: [58.0, 57.1, 59.9] },
      { name: 'seasonal', values: [20.5, 18.2, 21.3] }
    ]
  }),
  '```',
  '',
  '```chart',
  JSON.stringify({
    type: 'hbar',
    title: 'Ranking margin vs published winner',
    unit: 'EUR',
    showValues: true,
    data: [
      { label: 'v3 champion', value: 252.2, color: '#58c27d' },
      { label: 'chronos candidate', value: 239.0, color: '#4a7fe8' },
      { label: 'hold-144 delta', value: 21.9, color: '#e8a33d' }
    ]
  }),
  '```',
  '',
  '```chart',
  JSON.stringify({
    type: 'line',
    title: 'Fold normalized cost',
    labels: ['63', '72', '81', '90', '99', '108', '117', '126', '135', '144'],
    series: [
      { name: 'baseline v3', values: [0.4051, 0.3701, 0.3599, 0.475, 0.399, 0.3137, 0.335, 0.3541, 0.3592, 0.4028] },
      { name: 'chronos blend', values: [0.4046, 0.3674, 0.3723, 0.4793, 0.401, 0.3156, 0.3376, 0.3546, 0.3722, 0.4007], color: '#58c27d' }
    ]
  }),
  '```',
  '',
  '```chart',
  JSON.stringify({
    type: 'area',
    title: 'Trailing demand index',
    labels: ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'],
    series: [{ name: 'chain index', values: [1.0, 1.06, 1.11, 1.04, 0.97, 1.02], color: '#3fb8c9' }]
  }),
  '```',
  '',
  '```chart',
  JSON.stringify({
    type: 'donut',
    title: 'Model mix in the blend',
    data: [
      { label: 'LightGBM v3', value: 6 },
      { label: 'Chronos-3', value: 3 },
      { label: 'Seasonal', value: 2 },
      { label: 'XGBoost', value: 1 }
    ]
  }),
  '```',
  '',
  '```chart',
  JSON.stringify({
    type: 'pie',
    title: 'Error budget by horizon',
    data: [
      { label: 'h1', value: 34 },
      { label: 'h2', value: 39 },
      { label: 'h3', value: 27 }
    ]
  }),
  '```',
  '',
  '## Tables',
  '',
  '| Candidate | dev robust | hold-144 | full-10 | gates |',
  '|---|---:|---:|---:|---|',
  '| baseline v3 | 0.40962 | 0.40282 | 0.41137 | ref |',
  '| chronos-3 blend | 0.40863 | 0.40074 | 0.41009 | pass |',
  '| bag5 (5-seed LGBM) | 0.40941 | 0.40605 | 0.41145 | fail |',
  '| xgb | 0.41313 | 0.40124 | 0.41438 | fail |',
  '',
  '```csv',
  'model,dev,hold-144,full-10,monthly cost €\nflash,0.40962,0.40282,0.41137,1245\nflash-fast,0.40863,0.40074,0.41009,1189\nchronos-3,0.40941,0.40605,0.41145,0\ncatboost,0.41222,0.40114,0.41337,0',
  '```',
  '',
  '## Formulas',
  '',
  'Normalized cost and robust metric:',
  '',
  '$$',
  '\\mathrm{robust} = \\bar{x} + 0.45\\,\\sigma + 0.15\\,(\\max x - \\bar{x}), \\qquad x_i = \\frac{\\text{cost}_i}{\\text{demand}_i}',
  '$$',
  '',
  'Inline: the critical ratio is $\\frac{1}{1 + h} = \\frac{1}{1.2} \\approx 0.833$, and the inventory position updates as \\(I_{t+1} = I_t + o_{t-2} - d_t\\).',
  '',
  'A code block still shows the raw dollar syntax untouched:',
  '',
  '```python',
  'print("cost is $5 and $6, not math")',
  '```',
  '',
  '```chart',
  '{ this is not valid json }',
  '```'
].join('\n')

let inner = renderToStaticMarkup(React.createElement('div', null, React.createElement(Markdown, { text: sample })))

// Emulate the browser-side enhanceTables (DOMParser is unavailable during SSR):
// wrap markdown tables and right-align numeric columns.
function enhanceTablesSimple(html) {
  const numRe = /^[-+]?[$€£¥]?\s?\d[\d,._]*\s?(%|€|\$|£|¥)?$/
  return html.replace(/<table>[\s\S]*?<\/table>/g, (tbl) => {
    const rows = tbl.split(/(?=<tr>)/).filter((s) => s.includes('<td') || s.includes('<th'))
    const parsed = rows.map((r) => [...r.matchAll(/<(t[dh])>([\s\S]*?)<\/\1>/g)].map((m) => ({ tag: m[1], text: m[2], raw: m[0] })))
    const ncols = Math.max(0, ...parsed.map((r) => r.length))
    const numeric = Array.from({ length: ncols }, (_, ci) => {
      const tds = parsed.map((r) => r[ci]).filter((c) => c && c.tag === 'td')
      return tds.length > 0 && tds.every((c) => numRe.test(c.text.trim()))
    })
    let out = tbl
    parsed.forEach((row) => {
      row.forEach((c, ci) => {
        if (!numeric[ci]) return
        const repl = c.raw.replace(/^<(t[dh])>/, '<$1 class="num">')
        out = out.replace(c.raw, repl)
      })
    })
    return `<div class="md-table-wrap">${out}</div>`
  })
}
inner = enhanceTablesSimple(inner)

const page = `<!doctype html>
<html data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>agent-desk · data analysis preview</title>
<style>${css}</style>
<style>
html, body { height: auto; overflow: auto; }
body { padding: 26px 14px 56px; }
.demo { max-width: 860px; margin: 0 auto; }
.demo-label { font-size: 11px; text-transform: uppercase; letter-spacing: .7px; color: var(--text-faint); margin: 0 0 10px 4px; }
.demo-frame { background: var(--bg); border: 1px solid var(--border); border-radius: 12px; padding: 16px 22px 22px; }
.demo-footer { color: var(--text-faint); font-size: 11px; text-align: center; margin-top: 16px; }
</style>
</head>
<body>
<div class="demo">
  <div class="demo-label">agent-desk · chat rendering preview · dark theme</div>
  <div class="demo-frame">${inner}</div>
  <div class="demo-footer">screenshot generated from the real Markdown / ChartBlock / CsvTable components + built styles</div>
</div>
</body>
</html>`

const outPath = 'C:/Users/Toni/agent-desk-data-viz-preview.html'
fs.writeFileSync(outPath, page)
console.log('wrote', outPath, 'bytes', page.length)
