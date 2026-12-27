import * as React from "react";
import { memo, useMemo, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { marked } from "marked";
import katex from "katex";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
// src/renderer/src/lib/lru.ts
/** Bounded least-recently-used cache for expensive pure render computations. */
var LruCache = class {
	max;
	map = /* @__PURE__ */ new Map();
	constructor(max) {
		this.max = max;
	}
	get(key) {
		const v = this.map.get(key);
		if (v === void 0) return void 0;
		this.map.delete(key);
		this.map.set(key, v);
		return v;
	}
	set(key, value) {
		if (this.map.has(key)) this.map.delete(key);
		this.map.set(key, value);
		if (this.map.size > this.max) {
			const oldest = this.map.keys().next().value;
			if (oldest !== void 0) this.map.delete(oldest);
		}
	}
};
// src/renderer/src/components/ChartBlock.tsx
var PALETTE = [
	"#4a7fe8",
	"#58c27d",
	"#e8a33d",
	"#d96b8f",
	"#9b7fe8",
	"#3fb8c9",
	"#c9c94a",
	"#e06262",
	"#8b9bb4",
	"#d98c4a"
];
function toNum(v) {
	if (typeof v === "number" && Number.isFinite(v)) return v;
	if (typeof v === "string") {
		const s = v.trim().replace(/[,\s]/g, "");
		if (!s) return null;
		const n = Number(s);
		return Number.isFinite(n) ? n : null;
	}
	return null;
}
function asArray(v) {
	return Array.isArray(v) ? v : [];
}
function colorAt(colors, i) {
	const c = asArray(colors)[i];
	return typeof c === "string" && c.trim() ? c : null;
}
function parseSpec(text) {
	const trimmed = text.trim();
	if (!trimmed) return { error: "Empty chart block (expected a JSON chart spec)." };
	try {
		const parsed = JSON.parse(trimmed);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "Chart spec must be a JSON object." };
		return { spec: parsed };
	} catch (e) {
		return { error: `Invalid chart JSON: ${e.message}` };
	}
}
function normalize(spec) {
	const labelsFrom = (arr, fallback) => arr.map((x, i) => x == null ? String(i + 1) : String(x));
	if (Array.isArray(spec.series) && spec.series.length > 0) {
		const series = [];
		let len = 0;
		for (let si = 0; si < spec.series.length; si++) {
			const raw = spec.series[si];
			if (!raw || typeof raw !== "object") continue;
			const vals = asArray(raw.values).map((v) => toNum(v) ?? 0);
			len = Math.max(len, vals.length);
			const color = typeof raw.color === "string" && raw.color.trim() || colorAt(spec.colors, si) || typeof spec.color === "string" && spec.color.trim() || PALETTE[si % PALETTE.length];
			series.push({
				name: typeof raw.name === "string" && raw.name.trim() ? raw.name : `series ${si + 1}`,
				values: vals,
				color
			});
		}
		if (series.length === 0) return { error: "No valid series in chart spec." };
		for (const s of series) while (s.values.length < len) s.values.push(0);
		const labels = Array.isArray(spec.labels) && spec.labels.length > 0 ? labelsFrom(spec.labels, len) : Array.from({ length: len }, (_, i) => String(i + 1));
		while (labels.length < len) labels.push(String(labels.length + 1));
		return {
			labels: labels.slice(0, len),
			series
		};
	}
	const rawData = asArray(spec.data);
	if (rawData.length > 0) {
		const labels = [];
		const values = [];
		const pointColors = [];
		rawData.forEach((item, i) => {
			if (item && typeof item === "object" && !Array.isArray(item)) {
				const o = item;
				labels.push(o.label == null ? String(i + 1) : String(o.label));
				values.push(toNum(o.value) ?? 0);
				pointColors.push(typeof o.color === "string" && o.color.trim() ? o.color : colorAt(spec.colors, i));
			} else {
				labels.push(String(i + 1));
				values.push(toNum(item) ?? 0);
				pointColors.push(colorAt(spec.colors, i));
			}
		});
		const color = typeof spec.color === "string" && spec.color.trim() || PALETTE[0];
		return {
			labels,
			series: [{
				name: spec.unit || "value",
				values,
				color,
				pointColors
			}]
		};
	}
	if (Array.isArray(spec.values) && spec.values.length > 0) {
		const values = spec.values.map((v) => toNum(v) ?? 0);
		const labels = Array.isArray(spec.labels) && spec.labels.length > 0 ? labelsFrom(spec.labels, values.length) : values.map((_, i) => String(i + 1));
		while (labels.length < values.length) labels.push(String(labels.length + 1));
		const color = typeof spec.color === "string" && spec.color.trim() || PALETTE[0];
		return {
			labels: labels.slice(0, values.length),
			series: [{
				name: spec.unit || "value",
				values,
				color,
				pointColors: values.map((_, i) => colorAt(spec.colors, i))
			}]
		};
	}
	return { error: "Chart spec needs `data`, `values`, or `series`." };
}
function fmtNum(v) {
	if (!Number.isFinite(v)) return "";
	const a = Math.abs(v);
	if (a >= 1e3) return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
	if (a >= 100) return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
	if (a >= 1) return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
	return v.toLocaleString("en-US", { maximumFractionDigits: 4 });
}
function fmtUnit(v, unit) {
	const n = fmtNum(v);
	if (!unit) return n;
	if (unit === "$" || unit === "€" || unit === "£" || unit === "¥") return `${unit}${n}`;
	return `${n} ${unit}`;
}
function niceTicks(lo, hi, want = 4) {
	if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1];
	if (lo === hi) {
		if (lo === 0) hi = 1;
		else {
			const pad = Math.abs(lo) * .5;
			lo = Math.min(0, lo - pad);
			hi = Math.max(0, hi + pad);
			if (hi === lo) hi = lo + 1;
		}
	}
	const rawStep = (hi - lo) / want;
	const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
	const step = ([
		1,
		2,
		2.5,
		5,
		10
	].find((m) => m * mag >= rawStep) ?? 10) * mag;
	const start = Math.floor(lo / step) * step;
	const ticks = [];
	for (let v = start; v <= hi + step * .5 && ticks.length < 12; v += step) ticks.push(Math.round(v / step) * step);
	if (ticks.length === 0) ticks.push(lo, hi);
	return ticks;
}
function trunc(s, max) {
	return s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s;
}
function Tooltip({ tip, left, top, right, bottom, W, H }) {
	const lines = tip.lines;
	const w = Math.min(300, Math.max(70, Math.max(...lines.map((l) => l.length), 4) * 6.7 + 18));
	const h = lines.length * 15 + 10;
	let tx = tip.x + 10;
	if (tx + w > W - right) tx = tip.x - w - 10;
	tx = Math.max(left, Math.min(W - right - w, tx));
	const ty = Math.max(top, Math.min(H - bottom - h - 2, tip.y - h - 8));
	return /* @__PURE__ */ jsxs("g", {
		pointerEvents: "none",
		children: [
			/* @__PURE__ */ jsx("rect", {
				x: tx,
				y: ty,
				width: w,
				height: h,
				rx: 6,
				fill: "var(--bg-menu)",
				stroke: "var(--border-strong)"
			}),
			/* @__PURE__ */ jsx("text", {
				x: tx + 8,
				y: ty + 15,
				fill: "var(--text-strong)",
				fontSize: 11,
				fontWeight: 600,
				children: lines[0]
			}),
			lines.slice(1).map((l, i) => /* @__PURE__ */ jsx("text", {
				x: tx + 8,
				y: ty + 30 + i * 15,
				fill: "var(--text-soft)",
				fontSize: 11,
				children: l
			}, i))
		]
	});
}
function Cartesian({ kind, labels, series, unit, showValues }) {
	const [tip, setTip] = useState(null);
	const isHBar = kind === "hbar" || kind === "horizontal" || kind === "horizontal-bar";
	const isStacked = kind === "stacked" || kind === "stacked-bar";
	const isLine = kind === "line" || kind === "area";
	const isArea = kind === "area";
	const isGrouped = kind === "grouped" || kind === "grouped-bar" || !isLine && !isStacked && series.length > 1;
	const n = labels.length;
	const W = 640;
	const H = isHBar ? Math.max(160, n * 26 + 48) : 240;
	const left = isHBar ? Math.min(170, 26 + Math.max(...labels.map((l) => l.length), 1) * 6.4) : 50;
	const right = 16;
	const top = 10;
	const bottom = 26;
	const plotW = Math.max(10, W - left - right);
	const plotH = Math.max(10, H - top - bottom);
	const allVals = series.flatMap((s) => s.values);
	let lo;
	let hi;
	if (isStacked) {
		const totals = labels.map((_, i) => {
			let t = 0;
			for (const s of series) t += s.values[i] ?? 0;
			return t;
		});
		lo = Math.min(0, ...totals);
		hi = Math.max(0, ...totals);
	} else if (isLine) {
		lo = Math.min(...allVals);
		hi = Math.max(...allVals);
		const pad = (hi - lo) * .06 || Math.abs(hi) * .15 || 1;
		lo -= pad;
		hi += pad;
	} else {
		lo = Math.min(0, ...allVals);
		hi = Math.max(0, ...allVals);
	}
	const ticks = niceTicks(lo, hi, 4);
	lo = ticks[0];
	hi = ticks[ticks.length - 1];
	if (hi === lo) hi = lo + 1;
	const yScale = (v) => top + plotH * (1 - (v - lo) / (hi - lo));
	const xScaleH = (v) => left + plotW * ((v - lo) / (hi - lo));
	const bandV = n > 0 ? plotW / n : plotW;
	const centerX = (i) => left + bandV * (i + .5);
	const lineX = (i) => n > 1 ? left + plotW * i / (n - 1) : left + plotW / 2;
	const bandH = n > 0 ? plotH / n : plotH;
	const centerY = (i) => top + bandH * (i + .5);
	const labelStride = Math.max(1, Math.ceil(n / (isHBar ? 40 : 14)));
	const showBarValues = !!showValues && !isStacked && !isLine && n * series.length <= 26;
	return /* @__PURE__ */ jsxs("svg", {
		className: "chart-svg",
		viewBox: `0 0 ${W} ${H}`,
		role: "img",
		"aria-label": "chart",
		children: [
			isHBar ? ticks.map((t, i) => {
				const x = xScaleH(t);
				return /* @__PURE__ */ jsxs("g", { children: [/* @__PURE__ */ jsx("line", {
					x1: x,
					y1: top,
					x2: x,
					y2: top + plotH,
					stroke: "var(--chart-grid)"
				}), /* @__PURE__ */ jsx("text", {
					x,
					y: H - 10,
					textAnchor: "middle",
					fill: "var(--text-faint)",
					fontSize: 10.5,
					children: fmtNum(t)
				})] }, i);
			}) : ticks.map((t, i) => {
				const y = yScale(t);
				return /* @__PURE__ */ jsxs("g", { children: [/* @__PURE__ */ jsx("line", {
					x1: left,
					y1: y,
					x2: left + plotW,
					y2: y,
					stroke: "var(--chart-grid)"
				}), /* @__PURE__ */ jsx("text", {
					x: left - 7,
					y: y + 3.5,
					textAnchor: "end",
					fill: "var(--text-faint)",
					fontSize: 10.5,
					children: fmtNum(t)
				})] }, i);
			}),
			isHBar ? labels.map((l, i) => /* @__PURE__ */ jsx("text", {
				x: left - 8,
				y: centerY(i) + 3.5,
				textAnchor: "end",
				fill: "var(--text-soft)",
				fontSize: 11,
				children: trunc(l, 24)
			}, i)) : labels.map((l, i) => i % labelStride === 0 ? /* @__PURE__ */ jsx("text", {
				x: isLine ? lineX(i) : centerX(i),
				y: H - 9,
				textAnchor: "middle",
				fill: "var(--text-faint)",
				fontSize: 10.5,
				children: trunc(l, 13)
			}, i) : null),
			isHBar ? labels.map((l, i) => {
				const s = series[0];
				const v = s.values[i] ?? 0;
				const zeroX = xScaleH(0);
				const x1 = xScaleH(v);
				const bx = Math.min(zeroX, x1);
				const bw = Math.abs(x1 - zeroX);
				const bh = Math.min(22, bandH * .62);
				const color = s.pointColors?.[i] || s.color;
				return /* @__PURE__ */ jsxs("g", {
					onMouseEnter: () => setTip({
						x: Math.max(x1, zeroX),
						y: centerY(i),
						lines: [l, fmtUnit(v, unit)]
					}),
					onMouseLeave: () => setTip(null),
					children: [/* @__PURE__ */ jsx("rect", {
						x: bx,
						y: centerY(i) - bh / 2,
						width: Math.max(1, bw),
						height: bh,
						rx: 3,
						fill: color,
						className: "chart-bar"
					}), showBarValues ? /* @__PURE__ */ jsx("text", {
						x: v >= 0 ? Math.max(x1, zeroX) + 5 : Math.min(x1, zeroX) - 5,
						y: centerY(i) + 3.5,
						textAnchor: v >= 0 ? "start" : "end",
						fill: "var(--text-soft)",
						fontSize: 10.5,
						children: fmtUnit(v, unit)
					}) : null]
				}, i);
			}) : null,
			!isHBar && !isLine ? (() => {
				const groupW = bandV * .74;
				const simple = series.length === 1 && !isStacked;
				const barW = simple ? Math.min(46, groupW) : isGrouped ? groupW / series.length : Math.min(46, groupW);
				const nodes = [];
				for (let i = 0; i < n; i++) {
					let acc = 0;
					for (let si = 0; si < series.length; si++) {
						const s = series[si];
						const v = s.values[i] ?? 0;
						let x;
						let yTop;
						let yBot;
						if (isStacked) {
							const y0 = yScale(acc);
							acc += v;
							const y1 = yScale(acc);
							x = centerX(i) - barW / 2;
							yTop = Math.min(y0, y1);
							yBot = Math.max(y0, y1);
						} else if (isGrouped) {
							x = centerX(i) - groupW / 2 + si * barW;
							const yv = yScale(v);
							const yz = yScale(0);
							yTop = Math.min(yv, yz);
							yBot = Math.max(yv, yz);
						} else {
							x = centerX(i) - barW / 2;
							const yv = yScale(v);
							const yz = yScale(0);
							yTop = Math.min(yv, yz);
							yBot = Math.max(yv, yz);
						}
						const h = Math.max(1, yBot - yTop);
						const color = simple ? s.pointColors?.[i] || s.color : s.color;
						const lines = series.length > 1 && !isStacked ? [labels[i], `${s.name}: ${fmtUnit(v, unit)}`] : [labels[i], fmtUnit(isStacked ? acc : v, unit)];
						nodes.push(/* @__PURE__ */ jsxs("g", {
							onMouseEnter: () => setTip({
								x: simple || isStacked ? centerX(i) : x + barW / 2,
								y: yTop,
								lines
							}),
							onMouseLeave: () => setTip(null),
							children: [/* @__PURE__ */ jsx("rect", {
								x,
								y: yTop,
								width: Math.max(1, barW),
								height: h,
								rx: 3,
								fill: color,
								className: "chart-bar"
							}), showBarValues && series.length === 1 ? /* @__PURE__ */ jsx("text", {
								x: centerX(i),
								y: yTop - 4,
								textAnchor: "middle",
								fill: "var(--text-soft)",
								fontSize: 10.5,
								children: fmtUnit(v, unit)
							}) : null]
						}, `${i}-${si}`));
					}
				}
				return nodes;
			})() : null,
			!isHBar && isLine ? series.map((s, si) => {
				const pts = s.values.map((v, i) => [lineX(i), yScale(v)]);
				if (pts.length === 0) return null;
				const d = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
				const baseY = top + plotH;
				const areaD = `${d} L${pts[pts.length - 1][0].toFixed(1)},${baseY} L${pts[0][0].toFixed(1)},${baseY} Z`;
				return /* @__PURE__ */ jsxs("g", { children: [
					isArea ? /* @__PURE__ */ jsx("path", {
						d: areaD,
						fill: s.color,
						fillOpacity: .13
					}) : null,
					/* @__PURE__ */ jsx("path", {
						d,
						fill: "none",
						stroke: s.color,
						strokeWidth: 2,
						strokeLinejoin: "round",
						strokeLinecap: "round"
					}),
					n <= 40 ? pts.map(([x, y], i) => /* @__PURE__ */ jsx("circle", {
						cx: x,
						cy: y,
						r: 2.6,
						fill: s.color
					}, i)) : null
				] }, si);
			}) : null,
			!isHBar && isLine ? labels.map((l, i) => /* @__PURE__ */ jsx("rect", {
				x: lineX(i) - Math.max(8, plotW / Math.max(1, n * 2)),
				y: top,
				width: Math.max(16, plotW / Math.max(1, n)),
				height: plotH,
				fill: "transparent",
				onMouseEnter: () => setTip({
					x: lineX(i),
					y: 24,
					lines: [l, ...series.map((s) => `${s.name}: ${fmtUnit(s.values[i] ?? 0, unit)}`)]
				}),
				onMouseLeave: () => setTip(null)
			}, i)) : null,
			tip ? /* @__PURE__ */ jsx(Tooltip, {
				tip,
				left,
				top,
				right,
				bottom,
				W,
				H
			}) : null
		]
	});
}
function polar(cx, cy, r, a) {
	return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}
function arcPath(cx, cy, r, ir, a0, a1) {
	const large = a1 - a0 > Math.PI ? 1 : 0;
	const [x0, y0] = polar(cx, cy, r, a0);
	const [x1, y1] = polar(cx, cy, r, a1);
	const [ix1, iy1] = polar(cx, cy, ir, a1);
	const [ix0, iy0] = polar(cx, cy, ir, a0);
	return [
		`M${x0.toFixed(2)},${y0.toFixed(2)}`,
		`A${r},${r} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`,
		`L${ix1.toFixed(2)},${iy1.toFixed(2)}`,
		`A${ir},${ir} 0 ${large} 0 ${ix0.toFixed(2)},${iy0.toFixed(2)}`,
		"Z"
	].join(" ");
}
function Pie({ donut, labels, series, unit }) {
	const [active, setActive] = useState(null);
	const items = labels.map((l, i) => ({
		label: l,
		value: Math.max(0, series.values[i] ?? 0),
		color: series.pointColors?.[i] || PALETTE[i % PALETTE.length]
	}));
	const total = items.reduce((a, b) => a + b.value, 0);
	if (total <= 0) return /* @__PURE__ */ jsx("div", {
		className: "chart-empty",
		children: "No positive values to plot."
	});
	const cx = 92;
	const cy = 92;
	const r = 82;
	const ir = donut ? 48 : 0;
	let a = -Math.PI / 2;
	const slices = items.map((it, i) => {
		const sweep = it.value / total * Math.PI * 2;
		const a0 = a;
		const a1 = a + sweep;
		a = a1;
		return {
			...it,
			a0,
			a1,
			i
		};
	});
	return /* @__PURE__ */ jsxs("div", {
		className: "pie-wrap",
		children: [/* @__PURE__ */ jsxs("svg", {
			className: "pie-svg",
			viewBox: "0 0 184 184",
			role: "img",
			"aria-label": "pie chart",
			children: [slices.map((s) => {
				const full = s.a1 - s.a0 >= Math.PI * 2 - 1e-4;
				const opacity = active == null || active === s.i ? 1 : .35;
				if (full) {
					if (donut) {
						const rr = (r + ir) / 2;
						return /* @__PURE__ */ jsx("circle", {
							cx,
							cy,
							r: rr,
							fill: "none",
							stroke: s.color,
							strokeWidth: r - ir,
							opacity,
							onMouseEnter: () => setActive(s.i),
							onMouseLeave: () => setActive(null)
						}, s.i);
					}
					return /* @__PURE__ */ jsx("circle", {
						cx,
						cy,
						r,
						fill: s.color,
						opacity,
						onMouseEnter: () => setActive(s.i),
						onMouseLeave: () => setActive(null)
					}, s.i);
				}
				return /* @__PURE__ */ jsx("path", {
					d: arcPath(cx, cy, r, ir, s.a0, s.a1),
					fill: s.color,
					opacity,
					stroke: "var(--bg)",
					strokeWidth: 1,
					onMouseEnter: () => setActive(s.i),
					onMouseLeave: () => setActive(null)
				}, s.i);
			}), donut ? /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx("text", {
				x: cx,
				y: 90,
				textAnchor: "middle",
				fill: "var(--text-strong)",
				fontSize: 16,
				fontWeight: 700,
				children: fmtNum(total)
			}), /* @__PURE__ */ jsx("text", {
				x: cx,
				y: 107,
				textAnchor: "middle",
				fill: "var(--text-faint)",
				fontSize: 10.5,
				children: unit ? `total (${unit})` : "total"
			})] }) : null]
		}), /* @__PURE__ */ jsx("div", {
			className: "pie-legend",
			children: slices.map((s) => /* @__PURE__ */ jsxs("div", {
				className: `pie-row${active === s.i ? " active" : ""}`,
				onMouseEnter: () => setActive(s.i),
				onMouseLeave: () => setActive(null),
				children: [
					/* @__PURE__ */ jsx("span", {
						className: "legend-swatch",
						style: { background: s.color }
					}),
					/* @__PURE__ */ jsx("span", {
						className: "pie-name",
						title: s.label,
						children: s.label
					}),
					/* @__PURE__ */ jsxs("span", {
						className: "pie-val",
						children: [
							fmtUnit(s.value, unit),
							" · ",
							(s.value / total * 100).toFixed(1),
							"%"
						]
					})
				]
			}, s.i))
		})]
	});
}
var chartCache = new LruCache(60);
function parseChart(text) {
	const hit = chartCache.get(text);
	if (hit !== void 0) return hit;
	const r = parseSpec(text);
	let out;
	if ("error" in r) out = r;
	else {
		const norm = normalize(r.spec);
		out = "error" in norm ? norm : {
			spec: r.spec,
			...norm
		};
	}
	chartCache.set(text, out);
	return out;
}
var ChartBlock = memo(function ChartBlock({ text }) {
	const parsed = useMemo(() => parseChart(text), [text]);
	if ("error" in parsed) return /* @__PURE__ */ jsxs("div", {
		className: "data-card data-card-error",
		children: [/* @__PURE__ */ jsx("div", {
			className: "data-title",
			children: "Chart"
		}), /* @__PURE__ */ jsx("pre", {
			className: "data-error",
			children: parsed.error
		})]
	});
	const { spec, labels, series } = parsed;
	const kind = (spec.type ?? (series.length > 1 ? "grouped" : "bar")).toLowerCase();
	const isPie = kind === "pie" || kind === "donut";
	const title = spec.title || spec.subtitle || "";
	return /* @__PURE__ */ jsxs("div", {
		className: "data-card",
		children: [title || spec.subtitle ? /* @__PURE__ */ jsxs("div", {
			className: "data-head",
			children: [spec.title ? /* @__PURE__ */ jsx("div", {
				className: "data-title",
				children: spec.title
			}) : null, spec.subtitle ? /* @__PURE__ */ jsx("div", {
				className: "data-sub",
				children: spec.subtitle
			}) : null]
		}) : null, isPie ? /* @__PURE__ */ jsx(Pie, {
			donut: kind === "donut",
			labels,
			series: series[0],
			unit: spec.unit
		}) : /* @__PURE__ */ jsxs(Fragment, { children: [series.length > 1 ? /* @__PURE__ */ jsx("div", {
			className: "chart-legend",
			children: series.map((s, i) => /* @__PURE__ */ jsxs("span", {
				className: "legend-item",
				children: [/* @__PURE__ */ jsx("span", {
					className: "legend-swatch",
					style: { background: s.color }
				}), s.name]
			}, i))
		}) : null, labels.length === 0 ? /* @__PURE__ */ jsx("div", {
			className: "chart-empty",
			children: "No data."
		}) : /* @__PURE__ */ jsx(Cartesian, {
			kind,
			labels,
			series,
			unit: spec.unit,
			showValues: spec.showValues
		})] })]
	});
});
// src/renderer/src/components/CsvTable.tsx
function detectDelimiter(header) {
	const counts = {
		",": 0,
		";": 0,
		"	": 0,
		"|": 0
	};
	let inQuote = false;
	for (let i = 0; i < header.length; i++) {
		const c = header[i];
		if (c === "\"") inQuote = !inQuote;
		else if (!inQuote && c in counts) counts[c]++;
	}
	let best = null;
	let bestN = 0;
	for (const d of [
		",",
		";",
		"	",
		"|"
	]) if (counts[d] > bestN) {
		best = d;
		bestN = counts[d];
	}
	return best ?? ",";
}
function parseDelimited(text, delim) {
	const rows = [];
	let row = [];
	let field = "";
	let inQuote = false;
	let i = 0;
	const n = text.length;
	const pushField = () => {
		row.push(field);
		field = "";
	};
	const pushRow = () => {
		pushField();
		rows.push(row);
		row = [];
	};
	while (i < n) {
		const c = text[i];
		if (inQuote) {
			if (c === "\"") {
				if (i + 1 < n && text[i + 1] === "\"") {
					field += "\"";
					i += 2;
					continue;
				}
				inQuote = false;
				i++;
				continue;
			}
			field += c;
			i++;
			continue;
		}
		if (c === "\"" && field.length === 0) {
			inQuote = true;
			i++;
			continue;
		}
		if (c === delim) {
			pushField();
			i++;
			continue;
		}
		if (c === "\r") {
			if (i + 1 < n && text[i + 1] === "\n") i++;
			pushRow();
			i++;
			continue;
		}
		if (c === "\n") {
			pushRow();
			i++;
			continue;
		}
		field += c;
		i++;
	}
	if (field.length > 0 || row.length > 0) pushRow();
	return rows.filter((r) => r.some((c) => c.trim().length > 0));
}
function isNumericCell(v) {
	const s = v.trim();
	if (!s || s.length > 24) return false;
	return /^[-+]?[$€£¥]?\s?\d[\d,._]*\s?(%|€|\$|£)?$/.test(s) || /^[-+]?\d+(\.\d+)?e[-+]?\d+$/i.test(s);
}
var csvCache = new LruCache(60);
function parseTable(text) {
	const hit = csvCache.get(text);
	if (hit !== void 0) return hit;
	let out = null;
	const trimmed = text.replace(/^\s+/, "");
	if (trimmed.trim()) {
		const rows = parseDelimited(text, detectDelimiter(trimmed.split(/\r?\n/, 1)[0]));
		if (rows.length > 0) {
			const [head, ...body] = rows;
			out = {
				head,
				body,
				numericCols: head.map((_, ci) => {
					const vals = body.map((r) => r[ci] ?? "").filter((v) => v.trim().length > 0);
					return vals.length > 0 && vals.every(isNumericCell);
				})
			};
		}
	}
	csvCache.set(text, out);
	return out;
}
var CsvBlock = memo(function CsvBlock({ text }) {
	const table = useMemo(() => parseTable(text), [text]);
	if (!table) return null;
	const { head, body, numericCols } = table;
	return /* @__PURE__ */ jsx("div", {
		className: "data-card data-card-table",
		children: /* @__PURE__ */ jsx("div", {
			className: "md-table-wrap",
			children: /* @__PURE__ */ jsxs("table", {
				className: "data-table",
				children: [/* @__PURE__ */ jsx("thead", { children: /* @__PURE__ */ jsx("tr", { children: head.map((c, i) => /* @__PURE__ */ jsx("th", {
					className: numericCols[i] ? "num" : void 0,
					children: c
				}, i)) }) }), /* @__PURE__ */ jsx("tbody", { children: body.map((r, ri) => /* @__PURE__ */ jsx("tr", { children: head.map((_, ci) => /* @__PURE__ */ jsx("td", {
					className: numericCols[ci] ? "num" : void 0,
					children: r[ci] ?? ""
				}, ci)) }, ri)) })]
			})
		})
	});
});
// src/renderer/src/components/Markdown.tsx
hljs.registerLanguage("bash", bash);
hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("csharp", csharp);
hljs.registerLanguage("css", css);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("go", go);
hljs.registerLanguage("ini", ini);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("php", php);
hljs.registerLanguage("powershell", powershell);
hljs.registerLanguage("python", python);
hljs.registerLanguage("ruby", ruby);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("yaml", yaml);
var MAX_HIGHLIGHT_CHARS = 2e4;
function escapeHtml(s) {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
var renderer = new marked.Renderer();
renderer.code = (token) => {
	const raw = typeof token === "string" ? token : token.text;
	const lang = typeof token === "object" && typeof token.lang === "string" ? token.lang.trim().split(/\s+/)[0].toLowerCase() : void 0;
	const language = lang && hljs.getLanguage(lang) ? lang : void 0;
	let html;
	if (language && raw.length <= MAX_HIGHLIGHT_CHARS) try {
		html = hljs.highlight(raw, {
			language,
			ignoreIllegals: true
		}).value;
	} catch {
		html = escapeHtml(raw);
	}
	else html = escapeHtml(raw);
	return `<pre class="md-code"><code class="hljs">${html}</code></pre>`;
};
marked.use({
	renderer,
	gfm: true,
	breaks: true
});
var CHART_LANGS = /* @__PURE__ */ new Set([
	"chart",
	"data-chart",
	"chart-json",
	"graph",
	"plot"
]);
var CSV_LANGS = /* @__PURE__ */ new Set([
	"csv",
	"data-table",
	"datatable"
]);
var FENCE_OPEN_RE = /^\s*```(.*?)\s*$/;
var FENCE_CLOSE_RE = /^\s*```\s*$/;
var segmentsCache = new LruCache(60);
function splitSegments(text) {
	const hit = segmentsCache.get(text);
	if (hit !== void 0) return hit;
	const segs = computeSegments(text);
	segmentsCache.set(text, segs);
	return segs;
}
function computeSegments(text) {
	const lines = text.split("\n");
	const segs = [];
	let buf = [];
	const flush = () => {
		if (buf.length > 0) {
			segs.push({
				kind: "md",
				text: buf.join("\n")
			});
			buf = [];
		}
	};
	let i = 0;
	while (i < lines.length) {
		const m = FENCE_OPEN_RE.exec(lines[i]);
		if (m && lines[i].trim().startsWith("```")) {
			const lang = m[1].split(/\s+/)[0]?.toLowerCase() ?? "";
			let j = i + 1;
			while (j < lines.length && !FENCE_CLOSE_RE.test(lines[j])) j++;
			if (j < lines.length) {
				const special = CHART_LANGS.has(lang) ? "chart" : CSV_LANGS.has(lang) ? "csv" : null;
				if (special) {
					flush();
					segs.push({
						kind: special,
						body: lines.slice(i + 1, j).join("\n")
					});
				} else for (let k = i; k <= j; k++) buf.push(lines[k]);
				i = j + 1;
				continue;
			}
		}
		buf.push(lines[i]);
		i++;
	}
	flush();
	return segs;
}
var katexCache = new LruCache(300);
function renderTex(tex, display) {
	const key = `${display ? "D" : "I"}${tex}`;
	const hit = katexCache.get(key);
	if (hit !== void 0) return hit;
	let html;
	try {
		html = katex.renderToString(tex, {
			displayMode: display,
			throwOnError: false,
			strict: "ignore",
			trust: false
		});
	} catch (e) {
		html = `<span class="math-error">${escapeHtml(String(e.message))}</span>`;
	}
	katexCache.set(key, html);
	return html;
}
function protectMath(raw) {
	const items = [];
	const out = [];
	let i = 0;
	const n = raw.length;
	const pushMath = (tex, display) => {
		const token = `ACKMATHTOKEN${items.length}END`;
		items.push({
			token,
			display,
			html: renderTex(tex.trim(), display)
		});
		out.push(token);
	};
	while (i < n) {
		if ((i === 0 || raw[i - 1] === "\n") && raw.startsWith("```", i)) {
			const eol = raw.indexOf("\n", i);
			if (eol === -1) {
				out.push(raw.slice(i));
				break;
			}
			let j = eol + 1;
			let done = false;
			while (j < n) {
				const nl = raw.indexOf("\n", j);
				const line = raw.slice(j, nl === -1 ? n : nl);
				if (/^\s*```\s*$/.test(line)) {
					const end = nl === -1 ? n : nl + 1;
					out.push(raw.slice(i, end));
					i = end;
					done = true;
					break;
				}
				if (nl === -1) break;
				j = nl + 1;
			}
			if (done) continue;
			out.push(raw.slice(i));
			break;
		}
		const c = raw[i];
		if (c === "`") {
			let k = i;
			while (k < n && raw[k] === "`") k++;
			const ticks = raw.slice(i, k);
			const close = raw.indexOf(ticks, k);
			if (close !== -1) {
				out.push(raw.slice(i, close + ticks.length));
				i = close + ticks.length;
				continue;
			}
			out.push(ticks);
			i = k;
			continue;
		}
		if (c === "\\" && i + 1 < n) {
			const nx = raw[i + 1];
			if (nx === "[" || nx === "(") {
				const closer = nx === "[" ? "\\]" : "\\)";
				const close = raw.indexOf(closer, i + 2);
				if (close !== -1) {
					pushMath(raw.slice(i + 2, close), nx === "[");
					i = close + 2;
					continue;
				}
			}
			if (nx === "$" || nx === "\\") {
				out.push(raw.slice(i, i + 2));
				i += 2;
				continue;
			}
			out.push(c);
			i++;
			continue;
		}
		if (c === "$") {
			if (raw[i + 1] === "$") {
				const close = raw.indexOf("$$", i + 2);
				if (close !== -1) {
					pushMath(raw.slice(i + 2, close), true);
					i = close + 2;
					continue;
				}
			} else {
				const after = raw[i + 1] ?? "";
				if (after && after !== "\n" && !/\s/.test(after)) {
					let j = i + 1;
					let found = -1;
					while (j < n) {
						const cj = raw[j];
						if (cj === "\\") {
							j += 2;
							continue;
						}
						if (cj === "$") {
							const prev = raw[j - 1] ?? "";
							const next = raw[j + 1] ?? "";
							if (!/\s/.test(prev) && !/[0-9]/.test(next)) {
								found = j;
								break;
							}
							break;
						}
						if (cj === "\n" && raw[j + 1] === "\n") break;
						j++;
					}
					if (found !== -1) {
						pushMath(raw.slice(i + 1, found), false);
						i = found + 1;
						continue;
					}
				}
			}
			out.push("$");
			i++;
			continue;
		}
		out.push(c);
		i++;
	}
	return {
		text: out.join(""),
		items
	};
}
var NUMERIC_TEXT_RE = /^[-+]?[$€£¥]?\s?\d[\d,._]*\s?(%|€|\$|£|¥)?$/;
function isNumericText(s) {
	const t = s.trim();
	return t.length > 0 && t.length <= 24 && NUMERIC_TEXT_RE.test(t);
}
function enhanceTables(html) {
	if (!html.includes("<table")) return html;
	try {
		const doc = new DOMParser().parseFromString(`<div id="__mdroot">${html}</div>`, "text/html");
		const root = doc.getElementById("__mdroot");
		if (!root) return html;
		root.querySelectorAll("table").forEach((table) => {
			const rows = Array.from(table.querySelectorAll("tr"));
			const cols = Math.max(...rows.map((r) => r.children.length), 0);
			const numericCols = Array.from({ length: cols }, (_, ci) => {
				const cells = rows.map((r) => r.children[ci]).filter((c) => !!c && c.tagName === "TD");
				return cells.length > 0 && cells.every((c) => isNumericText(c.textContent ?? ""));
			});
			rows.forEach((r) => {
				Array.from(r.children).forEach((cell, ci) => {
					if (numericCols[ci]) cell.classList.add("num");
				});
			});
			const wrap = doc.createElement("div");
			wrap.className = "md-table-wrap";
			table.parentNode?.insertBefore(wrap, table);
			wrap.appendChild(table);
		});
		return root.innerHTML;
	} catch {
		return html;
	}
}
var mdCache = new LruCache(80);
function renderMd(raw) {
	if (!raw.trim()) return "";
	const hit = mdCache.get(raw);
	if (hit !== void 0) return hit;
	const html = renderMdUncached(raw);
	mdCache.set(raw, html);
	return html;
}
function renderMdUncached(raw) {
	let text = raw;
	let items = [];
	if (raw.includes("$") || raw.includes("\\")) {
		const res = protectMath(raw);
		text = res.text;
		items = res.items;
	}
	let html;
	try {
		html = marked.parse(text, { async: false });
	} catch {
		return escapeHtml(raw).replace(/\n/g, "<br>");
	}
	html = enhanceTables(html);
	for (const it of items) {
		if (it.display) {
			const pRe = new RegExp(`<p>\\s*${it.token}\\s*</p>`);
			if (pRe.test(html)) {
				html = html.replace(pRe, `<div class="math-display">${it.html}</div>`);
				continue;
			}
		}
		html = html.split(it.token).join(it.html);
	}
	return html;
}
var MdChunk = memo(function MdChunk({ text }) {
	const html = useMemo(() => renderMd(text), [text]);
	return /* @__PURE__ */ jsx("div", {
		className: "md-chunk",
		dangerouslySetInnerHTML: { __html: html }
	});
});
var Markdown = memo(function Markdown({ text }) {
	const segments = useMemo(() => splitSegments(text), [text]);
	return /* @__PURE__ */ jsx("div", {
		className: "md",
		children: segments.map((seg, i) => seg.kind === "md" ? /* @__PURE__ */ jsx(MdChunk, { text: seg.text }, i) : seg.kind === "chart" ? /* @__PURE__ */ jsx(ChartBlock, { text: seg.body }, i) : /* @__PURE__ */ jsx(CsvBlock, { text: seg.body }, i))
	});
});
export { Markdown, React, renderToStaticMarkup };
