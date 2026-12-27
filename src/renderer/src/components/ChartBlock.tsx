import { memo, useMemo, useState } from 'react'
import { LruCache } from '../lib/lru'

const PALETTE = [
  '#4a7fe8',
  '#58c27d',
  '#e8a33d',
  '#d96b8f',
  '#9b7fe8',
  '#3fb8c9',
  '#c9c94a',
  '#e06262',
  '#8b9bb4',
  '#d98c4a'
]

interface Series {
  name: string
  values: number[]
  color: string
  pointColors?: (string | null)[]
}

interface Normalized {
  labels: string[]
  series: Series[]
}

interface ChartSpec {
  type?: string
  title?: string
  subtitle?: string
  unit?: string
  data?: unknown
  labels?: unknown
  values?: unknown
  series?: unknown
  colors?: unknown
  color?: string
  showValues?: boolean
}

function toNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string') {
    const s = v.trim().replace(/[,\s]/g, '')
    if (!s) return null
    const n = Number(s)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : []
}

function colorAt(colors: unknown, i: number): string | null {
  const arr = asArray(colors)
  const c = arr[i]
  return typeof c === 'string' && c.trim() ? c : null
}

function parseSpec(text: string): { spec: ChartSpec } | { error: string } {
  const trimmed = text.trim()
  if (!trimmed) return { error: 'Empty chart block (expected a JSON chart spec).' }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: 'Chart spec must be a JSON object.' }
    }
    return { spec: parsed as ChartSpec }
  } catch (e) {
    return { error: `Invalid chart JSON: ${(e as Error).message}` }
  }
}

function normalize(spec: ChartSpec): Normalized | { error: string } {
  const labelsFrom = (arr: unknown[], fallback: number): string[] =>
    arr.map((x, i) => (x == null ? String(i + 1) : String(x)))

  if (Array.isArray(spec.series) && spec.series.length > 0) {
    const series: Series[] = []
    let len = 0
    for (let si = 0; si < spec.series.length; si++) {
      const raw = spec.series[si] as Record<string, unknown> | null
      if (!raw || typeof raw !== 'object') continue
      const vals = asArray(raw.values).map((v) => toNum(v) ?? 0)
      len = Math.max(len, vals.length)
      const color =
        (typeof raw.color === 'string' && raw.color.trim()) ||
        colorAt(spec.colors, si) ||
        (typeof spec.color === 'string' && spec.color.trim()) ||
        PALETTE[si % PALETTE.length]
      series.push({
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : `series ${si + 1}`,
        values: vals,
        color
      })
    }
    if (series.length === 0) return { error: 'No valid series in chart spec.' }
    for (const s of series) {
      while (s.values.length < len) s.values.push(0)
    }
    const labels =
      Array.isArray(spec.labels) && spec.labels.length > 0
        ? labelsFrom(spec.labels, len)
        : Array.from({ length: len }, (_, i) => String(i + 1))
    while (labels.length < len) labels.push(String(labels.length + 1))
    return { labels: labels.slice(0, len), series }
  }

  const rawData = asArray(spec.data)
  if (rawData.length > 0) {
    const labels: string[] = []
    const values: number[] = []
    const pointColors: (string | null)[] = []
    rawData.forEach((item, i) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const o = item as Record<string, unknown>
        labels.push(o.label == null ? String(i + 1) : String(o.label))
        values.push(toNum(o.value) ?? 0)
        pointColors.push(typeof o.color === 'string' && o.color.trim() ? o.color : colorAt(spec.colors, i))
      } else {
        labels.push(String(i + 1))
        values.push(toNum(item) ?? 0)
        pointColors.push(colorAt(spec.colors, i))
      }
    })
    const color =
      (typeof spec.color === 'string' && spec.color.trim()) || PALETTE[0]
    return {
      labels,
      series: [{ name: spec.unit || 'value', values, color, pointColors }]
    }
  }

  if (Array.isArray(spec.values) && spec.values.length > 0) {
    const values = spec.values.map((v) => toNum(v) ?? 0)
    const labels =
      Array.isArray(spec.labels) && spec.labels.length > 0
        ? labelsFrom(spec.labels, values.length)
        : values.map((_, i) => String(i + 1))
    while (labels.length < values.length) labels.push(String(labels.length + 1))
    const color = (typeof spec.color === 'string' && spec.color.trim()) || PALETTE[0]
    return {
      labels: labels.slice(0, values.length),
      series: [{ name: spec.unit || 'value', values, color, pointColors: values.map((_, i) => colorAt(spec.colors, i)) }]
    }
  }

  return { error: 'Chart spec needs `data`, `values`, or `series`.' }
}

function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return ''
  const a = Math.abs(v)
  if (a >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (a >= 100) return v.toLocaleString('en-US', { maximumFractionDigits: 1 })
  if (a >= 1) return v.toLocaleString('en-US', { maximumFractionDigits: 2 })
  return v.toLocaleString('en-US', { maximumFractionDigits: 4 })
}

function fmtUnit(v: number, unit?: string): string {
  const n = fmtNum(v)
  if (!unit) return n
  if (unit === '$' || unit === '€' || unit === '£' || unit === '¥') return `${unit}${n}`
  return `${n} ${unit}`
}

function niceTicks(lo: number, hi: number, want = 5): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1]
  if (lo === hi) {
    if (lo === 0) {
      hi = 1
    } else {
      const pad = Math.abs(lo) * 0.5
      lo = Math.min(0, lo - pad)
      hi = Math.max(0, hi + pad)
      if (hi === lo) hi = lo + 1
    }
  }
  const span = hi - lo
  const rawStep = span / want
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)))
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= rawStep) ?? 10) * mag
  const start = Math.floor(lo / step) * step
  const end = Math.ceil(hi / step) * step
  const ticks: number[] = []
  for (let v = start; v <= end + step * 1e-6 && ticks.length < 14; v += step) {
    ticks.push(Math.round(v / step) * step)
  }
  if (ticks.length === 0) ticks.push(start, end)
  return ticks
}

function trunc(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s
}

interface Tip {
  x: number
  y: number
  lines: string[]
}

function Tooltip({ tip, left, top, right, bottom, W, H }: {
  tip: Tip
  left: number
  top: number
  right: number
  bottom: number
  W: number
  H: number
}): React.JSX.Element {
  const lines = tip.lines
  const w = Math.min(300, Math.max(70, Math.max(...lines.map((l) => l.length), 4) * 6.7 + 18))
  const h = lines.length * 15 + 10
  let tx = tip.x + 10
  if (tx + w > W - right) tx = tip.x - w - 10
  tx = Math.max(left, Math.min(W - right - w, tx))
  const ty = Math.max(top, Math.min(H - bottom - h - 2, tip.y - h - 8))
  return (
    <g pointerEvents="none">
      <rect x={tx} y={ty} width={w} height={h} rx={6} fill="var(--bg-menu)" stroke="var(--border-strong)" />
      <text x={tx + 8} y={ty + 15} fill="var(--text-strong)" fontSize={11} fontWeight={600}>
        {lines[0]}
      </text>
      {lines.slice(1).map((l, i) => (
        <text key={i} x={tx + 8} y={ty + 30 + i * 15} fill="var(--text-soft)" fontSize={11}>
          {l}
        </text>
      ))}
    </g>
  )
}

function Cartesian({
  kind,
  labels,
  series,
  unit,
  showValues
}: {
  kind: string
  labels: string[]
  series: Series[]
  unit?: string
  showValues?: boolean
}): React.JSX.Element {
  const [tip, setTip] = useState<Tip | null>(null)

  const isHBar = kind === 'hbar' || kind === 'horizontal' || kind === 'horizontal-bar'
  const isStacked = kind === 'stacked' || kind === 'stacked-bar'
  const isLine = kind === 'line' || kind === 'area'
  const isArea = kind === 'area'
  const isGrouped = (kind === 'grouped' || kind === 'grouped-bar') || (!isLine && !isStacked && series.length > 1)

  const n = labels.length
  const showBarValues = !!showValues && !isStacked && !isLine && n * series.length <= 26
  const W = 640
  const H = isHBar ? Math.max(160, n * 26 + 48) : 240
  const left = isHBar ? Math.min(170, 26 + Math.max(...labels.map((l) => l.length), 1) * 6.4) : 50
  const right = showBarValues && isHBar ? 54 : 16
  const top = showBarValues && !isHBar ? 20 : 10
  const bottom = 26
  const plotW = Math.max(10, W - left - right)
  const plotH = Math.max(10, H - top - bottom)

  const allVals = series.flatMap((s) => s.values)
  let lo: number
  let hi: number
  if (isStacked) {
    const totals = labels.map((_, i) => {
      let t = 0
      for (const s of series) t += s.values[i] ?? 0
      return t
    })
    lo = Math.min(0, ...totals)
    hi = Math.max(0, ...totals)
  } else if (isLine) {
    lo = Math.min(...allVals)
    hi = Math.max(...allVals)
    const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.15 || 1
    lo -= pad
    hi += pad
  } else {
    lo = Math.min(0, ...allVals)
    hi = Math.max(0, ...allVals)
  }
  const ticks = niceTicks(lo, hi, 5)
  lo = ticks[0]
  hi = ticks[ticks.length - 1]
  if (hi === lo) hi = lo + 1

  const yScale = (v: number): number => top + plotH * (1 - (v - lo) / (hi - lo))
  const xScaleH = (v: number): number => left + plotW * ((v - lo) / (hi - lo))
  const bandV = n > 0 ? plotW / n : plotW
  const centerX = (i: number): number => left + bandV * (i + 0.5)
  const lineX = (i: number): number =>
    n > 1 ? left + (plotW * i) / (n - 1) : left + plotW / 2
  const bandH = n > 0 ? plotH / n : plotH
  const centerY = (i: number): number => top + bandH * (i + 0.5)

  const labelStride = Math.max(1, Math.ceil(n / (isHBar ? 40 : 14)))

  return (
    <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="chart">
      {/* grid + axis labels */}
      {isHBar
        ? ticks.map((t, i) => {
            const x = xScaleH(t)
            return (
              <g key={i}>
                <line x1={x} y1={top} x2={x} y2={top + plotH} stroke="var(--chart-grid)" />
                <text x={x} y={H - 10} textAnchor="middle" fill="var(--text-faint)" fontSize={10.5}>
                  {fmtNum(t)}
                </text>
              </g>
            )
          })
        : ticks.map((t, i) => {
            const y = yScale(t)
            return (
              <g key={i}>
                <line x1={left} y1={y} x2={left + plotW} y2={y} stroke="var(--chart-grid)" />
                <text x={left - 7} y={y + 3.5} textAnchor="end" fill="var(--text-faint)" fontSize={10.5}>
                  {fmtNum(t)}
                </text>
              </g>
            )
          })}

      {/* category labels */}
      {isHBar
        ? labels.map((l, i) => (
            <text
              key={i}
              x={left - 8}
              y={centerY(i) + 3.5}
              textAnchor="end"
              fill="var(--text-soft)"
              fontSize={11}
            >
              {trunc(l, 24)}
            </text>
          ))
        : labels.map((l, i) =>
            i % labelStride === 0 ? (
              <text
                key={i}
                x={isLine ? lineX(i) : centerX(i)}
                y={H - 9}
                textAnchor="middle"
                fill="var(--text-faint)"
                fontSize={10.5}
              >
                {trunc(l, 13)}
              </text>
            ) : null
          )}

      {/* horizontal bar chart */}
      {isHBar
        ? labels.map((l, i) => {
            const s = series[0]
            const v = s.values[i] ?? 0
            const zeroX = xScaleH(0)
            const x1 = xScaleH(v)
            const bx = Math.min(zeroX, x1)
            const bw = Math.abs(x1 - zeroX)
            const bh = Math.min(22, bandH * 0.62)
            const color = s.pointColors?.[i] || s.color
            return (
              <g
                key={i}
                onMouseEnter={() => setTip({ x: Math.max(x1, zeroX), y: centerY(i), lines: [l, fmtUnit(v, unit)] })}
                onMouseLeave={() => setTip(null)}
              >
                <rect
                  x={bx}
                  y={centerY(i) - bh / 2}
                  width={Math.max(1, bw)}
                  height={bh}
                  rx={3}
                  fill={color}
                  className="chart-bar"
                />
                {showBarValues ? (
                  <text
                    x={v >= 0 ? Math.max(x1, zeroX) + 5 : Math.min(x1, zeroX) - 5}
                    y={centerY(i) + 3.5}
                    textAnchor={v >= 0 ? 'start' : 'end'}
                    fill="var(--text-soft)"
                    fontSize={10.5}
                  >
                    {fmtUnit(v, unit)}
                  </text>
                ) : null}
              </g>
            )
          })
        : null}

      {/* vertical bars */}
      {!isHBar && !isLine ? (
        (() => {
          const groupW = bandV * 0.74
          const simple = series.length === 1 && !isStacked
          const barW = simple ? Math.min(46, groupW) : isGrouped ? groupW / series.length : Math.min(46, groupW)
          const nodes: React.JSX.Element[] = []
          for (let i = 0; i < n; i++) {
            let acc = 0
            for (let si = 0; si < series.length; si++) {
              const s = series[si]
              const v = s.values[i] ?? 0
              let x: number
              let yTop: number
              let yBot: number
              if (isStacked) {
                const y0 = yScale(acc)
                acc += v
                const y1 = yScale(acc)
                x = centerX(i) - barW / 2
                yTop = Math.min(y0, y1)
                yBot = Math.max(y0, y1)
              } else if (isGrouped) {
                x = centerX(i) - groupW / 2 + si * barW
                const yv = yScale(v)
                const yz = yScale(0)
                yTop = Math.min(yv, yz)
                yBot = Math.max(yv, yz)
              } else {
                x = centerX(i) - barW / 2
                const yv = yScale(v)
                const yz = yScale(0)
                yTop = Math.min(yv, yz)
                yBot = Math.max(yv, yz)
              }
              const h = Math.max(1, yBot - yTop)
              const color = simple ? s.pointColors?.[i] || s.color : s.color
              const lines =
                series.length > 1 && !isStacked
                  ? [labels[i], `${s.name}: ${fmtUnit(v, unit)}`]
                  : [labels[i], fmtUnit(isStacked ? acc : v, unit)]
              nodes.push(
                <g
                  key={`${i}-${si}`}
                  onMouseEnter={() =>
                    setTip({
                      x: simple || isStacked ? centerX(i) : x + barW / 2,
                      y: yTop,
                      lines
                    })
                  }
                  onMouseLeave={() => setTip(null)}
                >
                  <rect x={x} y={yTop} width={Math.max(1, barW)} height={h} rx={3} fill={color} className="chart-bar" />
                  {showBarValues && series.length === 1 ? (
                    <text
                      x={centerX(i)}
                      y={yTop - 4}
                      textAnchor="middle"
                      fill="var(--text-soft)"
                      fontSize={10.5}
                    >
                      {fmtUnit(v, unit)}
                    </text>
                  ) : null}
                </g>
              )
            }
          }
          return nodes
        })()
      ) : null}

      {/* line / area */}
      {!isHBar && isLine
        ? series.map((s, si) => {
            const pts = s.values.map((v, i) => [lineX(i), yScale(v)] as const)
            if (pts.length === 0) return null
            const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
            const baseY = top + plotH
            const areaD = `${d} L${pts[pts.length - 1][0].toFixed(1)},${baseY} L${pts[0][0].toFixed(1)},${baseY} Z`
            return (
              <g key={si}>
                {isArea ? <path d={areaD} fill={s.color} fillOpacity={0.13} /> : null}
                <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {n <= 40
                  ? pts.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={2.6} fill={s.color} />)
                  : null}
              </g>
            )
          })
        : null}

      {/* line hover zones */}
      {!isHBar && isLine
        ? labels.map((l, i) => (
            <rect
              key={i}
              x={lineX(i) - Math.max(8, plotW / Math.max(1, n * 2))}
              y={top}
              width={Math.max(16, plotW / Math.max(1, n))}
              height={plotH}
              fill="transparent"
              onMouseEnter={() =>
                setTip({
                  x: lineX(i),
                  y: top + 14,
                  lines: [l, ...series.map((s) => `${s.name}: ${fmtUnit(s.values[i] ?? 0, unit)}`)]
                })
              }
              onMouseLeave={() => setTip(null)}
            />
          ))
        : null}

      {tip ? (
        <Tooltip tip={tip} left={left} top={top} right={right} bottom={bottom} W={W} H={H} />
      ) : null}
    </svg>
  )
}

function polar(cx: number, cy: number, r: number, a: number): [number, number] {
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
}

function arcPath(cx: number, cy: number, r: number, ir: number, a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0
  const [x0, y0] = polar(cx, cy, r, a0)
  const [x1, y1] = polar(cx, cy, r, a1)
  const [ix1, iy1] = polar(cx, cy, ir, a1)
  const [ix0, iy0] = polar(cx, cy, ir, a0)
  return [
    `M${x0.toFixed(2)},${y0.toFixed(2)}`,
    `A${r},${r} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`,
    `L${ix1.toFixed(2)},${iy1.toFixed(2)}`,
    `A${ir},${ir} 0 ${large} 0 ${ix0.toFixed(2)},${iy0.toFixed(2)}`,
    'Z'
  ].join(' ')
}

function Pie({
  donut,
  labels,
  series,
  unit
}: {
  donut: boolean
  labels: string[]
  series: Series
  unit?: string
}): React.JSX.Element {
  const [active, setActive] = useState<number | null>(null)
  const items = labels.map((l, i) => ({
    label: l,
    value: Math.max(0, series.values[i] ?? 0),
    color: series.pointColors?.[i] || PALETTE[i % PALETTE.length]
  }))
  const total = items.reduce((a, b) => a + b.value, 0)
  if (total <= 0) {
    return <div className="chart-empty">No positive values to plot.</div>
  }
  const cx = 92
  const cy = 92
  const r = 82
  const ir = donut ? 48 : 0
  let a = -Math.PI / 2
  const slices = items.map((it, i) => {
    const sweep = (it.value / total) * Math.PI * 2
    const a0 = a
    const a1 = a + sweep
    a = a1
    return { ...it, a0, a1, i }
  })
  return (
    <div className="pie-wrap">
      <svg className="pie-svg" viewBox="0 0 184 184" role="img" aria-label="pie chart">
        {slices.map((s) => {
          const full = s.a1 - s.a0 >= Math.PI * 2 - 1e-4
          const opacity = active == null || active === s.i ? 1 : 0.35
          if (full) {
            if (donut) {
              const rr = (r + ir) / 2
              return (
                <circle
                  key={s.i}
                  cx={cx}
                  cy={cy}
                  r={rr}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={r - ir}
                  opacity={opacity}
                  onMouseEnter={() => setActive(s.i)}
                  onMouseLeave={() => setActive(null)}
                />
              )
            }
            return (
              <circle
                key={s.i}
                cx={cx}
                cy={cy}
                r={r}
                fill={s.color}
                opacity={opacity}
                onMouseEnter={() => setActive(s.i)}
                onMouseLeave={() => setActive(null)}
              />
            )
          }
          return (
            <path
              key={s.i}
              d={arcPath(cx, cy, r, ir, s.a0, s.a1)}
              fill={s.color}
              opacity={opacity}
              stroke="var(--bg)"
              strokeWidth={1}
              onMouseEnter={() => setActive(s.i)}
              onMouseLeave={() => setActive(null)}
            />
          )
        })}
        {donut ? (
          <>
            <text x={cx} y={cy - 2} textAnchor="middle" fill="var(--text-strong)" fontSize={16} fontWeight={700}>
              {fmtNum(total)}
            </text>
            <text x={cx} y={cy + 15} textAnchor="middle" fill="var(--text-faint)" fontSize={10.5}>
              {unit ? `total (${unit})` : 'total'}
            </text>
          </>
        ) : null}
      </svg>
      <div className="pie-legend">
        {slices.map((s) => (
          <div
            key={s.i}
            className={`pie-row${active === s.i ? ' active' : ''}`}
            onMouseEnter={() => setActive(s.i)}
            onMouseLeave={() => setActive(null)}
          >
            <span className="legend-swatch" style={{ background: s.color }} />
            <span className="pie-name" title={s.label}>
              {s.label}
            </span>
            <span className="pie-val">
              {fmtUnit(s.value, unit)} · {((s.value / total) * 100).toFixed(1)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

type ParsedChart =
  | { error: string }
  | { spec: ChartSpec; labels: string[]; series: Series[] }

const chartCache = new LruCache<string, ParsedChart>(60)

function parseChart(text: string): ParsedChart {
  const hit = chartCache.get(text)
  if (hit !== undefined) return hit
  const r = parseSpec(text)
  let out: ParsedChart
  if ('error' in r) {
    out = r
  } else {
    const norm = normalize(r.spec)
    out = 'error' in norm ? norm : { spec: r.spec, ...norm }
  }
  chartCache.set(text, out)
  return out
}

export const ChartBlock = memo(function ChartBlock({ text }: { text: string }): React.JSX.Element {
  const parsed = useMemo(() => parseChart(text), [text])

  if ('error' in parsed) {
    return (
      <div className="data-card data-card-error">
        <div className="data-title">Chart</div>
        <pre className="data-error">{parsed.error}</pre>
      </div>
    )
  }

  const { spec, labels, series } = parsed
  const kind = (spec.type ?? (series.length > 1 ? 'grouped' : 'bar')).toLowerCase()
  const isPie = kind === 'pie' || kind === 'donut'
  const title = spec.title || spec.subtitle || ''

  return (
    <div className="data-card">
      {title || spec.subtitle ? (
        <div className="data-head">
          {spec.title ? <div className="data-title">{spec.title}</div> : null}
          {spec.subtitle ? <div className="data-sub">{spec.subtitle}</div> : null}
        </div>
      ) : null}
      {isPie ? (
        <Pie donut={kind === 'donut'} labels={labels} series={series[0]} unit={spec.unit} />
      ) : (
        <>
          {series.length > 1 ? (
            <div className="chart-legend">
              {series.map((s, i) => (
                <span key={i} className="legend-item">
                  <span className="legend-swatch" style={{ background: s.color }} />
                  {s.name}
                </span>
              ))}
            </div>
          ) : null}
          {labels.length === 0 ? (
            <div className="chart-empty">No data.</div>
          ) : (
            <Cartesian
              kind={kind}
              labels={labels}
              series={series}
              unit={spec.unit}
              showValues={spec.showValues}
            />
          )}
        </>
      )}
    </div>
  )
})
