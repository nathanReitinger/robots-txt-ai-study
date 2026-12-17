// Builders for the paper's figures and tables, in ink: black lines on light
// pages, white on dark. Used by the home page and figures.html (paperfigs.js).
import { el, css, fmtInt, fmtCompact, rankRange, esc, swatch, afterDraw, DASH } from "./core.js";

export const PAPER_HIGHLIGHT = ["GPTBot", "CCBot", "Google-Extended", "ChatGPT-User", "PetalBot"];
// Figure 2's five highlighted bots: black lines told apart by dash pattern.
export const DASHES = ["Solid", "ShortDash", "ShortDot", "DashDot", "LongDash"];

const rankLabel = function () { return this.value === 0 ? "1" : fmtCompact(this.value); };
const niceCeil = (x, step) => Math.max(step, Math.ceil(x / step) * step);

function rankAxis(W, lastX) {
  return {
    min: 0, max: lastX, tickInterval: lastX > 400000 ? 100000 : 50000,
    labels: { formatter: rankLabel },
    title: { text: `Tranco rank (bins of ${fmtInt(W)} sites)` },
  };
}

const ttRow = (color, name, value, extra = "", kind = "line", mono = false, dash = null) =>
  `<div class="tt-row">${swatch(color, kind, dash)}<span class="tt-name${mono ? " mono" : ""}">${esc(name)}</span><b>${value}</b>${extra ? `<span class="tt-muted">${extra}</span>` : ""}</div>`;

// Direct labels in the right margin: each with a short sample of its line
// (dashed like the series) and a hairline leader to where the line ends,
// pushed apart so they never overlap. Faded in once the lines have drawn.
function endLabels(chart, items, { gap = 15, fade = false } = {}) {
  if (chart._endLbl) { chart._endLbl.destroy(); chart._endLbl = null; }
  if (!items.length) return;
  const r = chart.renderer;
  const g = r.g("end-labels").attr({ zIndex: 8 }).add();
  chart._endLbl = g;
  const x0 = chart.plotLeft + chart.plotWidth;
  const top = chart.plotTop + 6, bottom = chart.plotTop + chart.plotHeight - 4;
  const L = items.map((d) => ({ ...d, ly: Math.min(bottom, Math.max(top, d.y)) })).sort((a, b) => a.ly - b.ly);
  for (let i = 1; i < L.length; i++) L[i].ly = Math.max(L[i].ly, L[i - 1].ly + gap);
  const over = L.length ? L[L.length - 1].ly - bottom : 0;
  if (over > 0) for (const d of L) d.ly -= over;
  for (let i = L.length - 2; i >= 0; i--) L[i].ly = Math.min(L[i].ly, L[i + 1].ly - gap);
  const ink = css("--ink"), faint = css("--axis");
  for (const d of L) {
    r.path(["M", x0 + 2, d.y, "C", x0 + 7, d.y, x0 + 5, d.ly, x0 + 10, d.ly]).attr({ stroke: faint, "stroke-width": 0.75, fill: "none" }).add(g);
    const sample = r.path(["M", x0 + 12, d.ly, "L", x0 + 28, d.ly]).attr({ stroke: d.color, "stroke-width": d.width || 1.6, fill: "none" });
    if (d.dash && DASH[d.dash]) sample.attr({ "stroke-dasharray": DASH[d.dash].map((x) => x * (d.width || 1.6)).join(",") });
    sample.add(g);
    r.text(esc(d.text), x0 + 32, d.ly + 4).css({ color: ink, fontSize: "11.5px", fontWeight: "600", fontFamily: d.mono ? css("--mono") : css("--font") }).add(g);
  }
  if (fade) { g.attr({ opacity: 0 }); g.animate({ opacity: 1 }, { duration: 450 }); }
}
// Highcharts' "Reset zoom" button sits inside the plot, and its click bubbles on to
// the chart's own click handler. Note such clicks in the capture phase, before the
// button's handler removes it, so the handler can skip them.
function guardResetZoom(chart) {
  chart.container.addEventListener("click", (e) => { chart._resetClick = !!e.target.closest?.(".highcharts-reset-zoom"); }, true);
}
// Width of a label in px, to size the margin the direct labels sit in.
let measureCtx = null;
const textWidth = (text, font) => {
  measureCtx = measureCtx || document.createElement("canvas").getContext("2d");
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
};
const meanTail = (arr, n = 40) => {
  const xs = arr.slice(-n).filter((x) => x !== null && x !== undefined);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
};

/* ----------------------------------------------------------- Figure 1 */
// fig1.rows: [bin_start, retrieved, sites_block, sites_permit, sites_mention]
export function fig1Values(fig1, { range = "full", smooth = 1 } = {}) {
  const W = fig1.width;
  const rows = range === "full" ? fig1.rows : fig1.rows.filter((r) => r[0] < fig1.published_last_edge);
  const share = (idx) => {
    if (smooth <= 1) return rows.map((r) => (r[1] ? (100 * r[idx]) / r[1] : null));
    // centred rolling share: pooled numerator / pooled retrieved files
    const half = Math.floor(smooth / 2);
    return rows.map((_, i) => {
      let num = 0, den = 0;
      for (let j = Math.max(0, i - half); j <= Math.min(rows.length - 1, i + half); j++) { num += rows[j][idx]; den += rows[j][1]; }
      return den ? (100 * num) / den : null;
    });
  };
  return { W, rows, smooth, x: rows.map((r) => r[0] + W / 2), block: share(2), permit: share(3), edge: fig1.published_last_edge };
}
export const fig1YMax = (vals) => niceCeil(Math.max(...vals.flatMap((v) => [...v.block, ...v.permit]).filter((x) => x !== null)), 2);

// spike: { start, label } marks the copied-blocklist spike; onBin(start) opens a bin.
export function fig1Options(v, { yMax = null, onBin = null, spike = null, labels = true } = {}) {
  const lastX = v.rows.length ? v.rows[v.rows.length - 1][0] + v.W : 1e6;
  const lw = v.smooth > 1 ? 1.3 : 0.85;
  const cBlock = css("--blocked"), cPermit = css("--permitted");
  const overlay = (chart, fade) => {
    // the bins in view: all of them, unless the chart is zoomed
    const xa = chart.xAxis[0];
    let lo = 0, hi = v.x.length;
    while (lo < hi && v.x[lo] < xa.min) lo++;
    while (hi > lo && v.x[hi - 1] > xa.max) hi--;
    const tailN = Math.min(40, Math.max(1, Math.ceil((hi - lo) / 10)));
    const y = (arr) => chart.yAxis[0].toPixels(meanTail(arr.slice(lo, hi), tailN), true) + chart.plotTop;
    const shown = (key) => chart.series.some((s) => s.options.custom?.key === key && s.visible);
    if (labels) {
      endLabels(chart, [
        shown("block") ? { text: "Block ≥1", y: y(v.block), color: cBlock, width: 1.6 } : null,
        shown("permit") ? { text: "Permit ≥1", y: y(v.permit), color: cPermit, width: 1.6 } : null,
      ].filter(Boolean), { fade });
    }
    if (chart._spk) { chart._spk.destroy(); chart._spk = null; }
    if (spike) {
      const i = v.rows.findIndex((r) => r[0] === spike.start);
      // only while the spike's bin is in view and its line is shown
      if (i < 0 || v.block[i] === null || i < lo || i >= hi || !shown("block")) return;
      const px = chart.xAxis[0].toPixels(v.x[i]), py = chart.yAxis[0].toPixels(v.block[i]);
      const r = chart.renderer, g = r.g("spike").attr({ zIndex: 9 }).add();
      chart._spk = g;
      // the short wording on narrow charts; measure the label so it never leaves the plot
      const text = chart.plotWidth < 460 && spike.short ? spike.short : spike.label;
      const t = r.label(text, 0, 0, "rect").attr({ padding: 5, r: 4, fill: css("--surface"), stroke: css("--border-strong"), "stroke-width": 1 })
        .css({ color: css("--ink"), fontSize: "11.5px", cursor: onBin ? "pointer" : "default" }).add(g);
      const w = t.width || t.getBBox().width;
      const lx = Math.max(chart.plotLeft, Math.min(px + 26, chart.plotLeft + chart.plotWidth - w)), ly = Math.max(chart.plotTop + 14, py - 26);
      t.attr({ x: lx, y: ly - 8 });
      r.path(["M", px + 3, py - 3, "L", lx - 4, ly + 4]).attr({ stroke: css("--ink-2"), "stroke-width": 0.75 }).add(g);
      r.circle(px, py, 3.5).attr({ fill: "none", stroke: css("--ink"), "stroke-width": 1 }).add(g);
      // stop the click here, or the chart's own click handler opens the bin under the label too
      if (onBin) t.on("click", (e) => { e.stopPropagation(); onBin(spike.start); });
      if (fade) { g.attr({ opacity: 0 }); g.animate({ opacity: 1 }, { duration: 450 }); }
    }
  };
  return {
    chart: {
      type: "line", zooming: { type: "x" }, marginRight: labels ? 96 : undefined,
      events: {
        load() { guardResetZoom(this); afterDraw(this, (ch) => { ch._ready = true; overlay(ch, true); }); },
        render() { if (this._ready) overlay(this, false); },
        // a click anywhere in the plot opens the bin under the pointer
        click(e) { if (onBin && e.xAxis && !this._resetClick) onBin(Math.min(Math.max(0, Math.floor(e.xAxis[0].value / v.W) * v.W), lastX - v.W)); },
      },
    },
    xAxis: rankAxis(v.W, lastX),
    yAxis: { min: 0, max: yMax, tickAmount: 6, title: { text: "Share of retrieved robots.txt files" }, labels: { format: "{value}%" } },
    legend: { enabled: true, align: "left", verticalAlign: "top", margin: 6, symbolWidth: 18 },
    tooltip: {
      shared: true,
      formatter() {
        const i = this.points[0].point.index;
        const r = v.rows[i];
        let s = `<div class="tt-h">Ranks ${rankRange(r[0], v.W)}</div><div class="tt-sub">${fmtInt(r[1])} robots.txt files retrieved</div>`;
        for (const p of this.points) {
          const n = p.series.options.custom.key === "block" ? r[2] : r[3];
          s += ttRow(p.series.options.custom.key === "block" ? cBlock : cPermit, p.series.name, `${p.y.toFixed(1)}%`, v.smooth > 1 ? "" : `${fmtInt(n)} sites`);
        }
        if (v.smooth > 1) s += `<div class="tt-sub" style="margin-top:4px">Rolling share over ${v.smooth} bins</div>`;
        if (onBin) s += `<div class="tt-sub" style="margin-top:6px">Click to open these ${fmtInt(v.W)} sites</div>`;
        return s;
      },
    },
    plotOptions: {
      series: {
        lineWidth: lw, states: { hover: { lineWidthPlus: 0.6 } }, cursor: onBin ? "pointer" : undefined,
        point: onBin ? { events: { click() { onBin(v.rows[this.index][0]); } } } : {},
      },
    },
    series: [
      { name: "Blocks at least one AI bot", custom: { key: "block" }, color: cBlock, data: v.x.map((x, i) => [x, v.block[i]]) },
      { name: "Permits at least one AI bot", custom: { key: "permit" }, color: cPermit, stagger: 260, data: v.x.map((x, i) => [x, v.permit[i]]) },
    ],
  };
}

export function fig1Table(valsByWave) {
  // valsByWave: [[waveId, v], ...] -> one row per rank bin, columns per wave
  const W = valsByWave[0][1].W;
  const starts = [...new Set(valsByWave.flatMap(([, v]) => v.rows.map((r) => r[0])))].sort((a, b) => a - b);
  const multi = valsByWave.length > 1;
  const columns = ["rank_from", "rank_to"];
  for (const [w] of valsByWave) {
    const sfx = multi ? `_${w}` : "";
    columns.push(`retrieved${sfx}`, `blocking_any${sfx}`, `pct_blocking${sfx}`, `permitting_any${sfx}`, `pct_permitting${sfx}`);
  }
  const maps = valsByWave.map(([, v]) => new Map(v.rows.map((r) => [r[0], r])));
  const rows = starts.map((s) => {
    const out = [s + 1, s + W];
    for (const m of maps) {
      const r = m.get(s);
      if (!r) { out.push(null, null, null, null, null); continue; }
      out.push(r[1], r[2], r[1] ? +((100 * r[2]) / r[1]).toFixed(3) : null, r[3], r[1] ? +((100 * r[3]) / r[1]).toFixed(3) : null);
    }
    return out;
  });
  const format = columns.map((c) => (c.startsWith("pct") ? (x) => (x === null ? "–" : `${x.toFixed(2)}%`) : (x) => (x === null ? "–" : fmtInt(x))));
  return { columns, rows, format };
}

/* ----------------------------------------------------------- Figure 2 */
// fig2.series[ua] = { b: [...], p: [...] } counts per 10,000-rank bin
export function fig2Values(fig2, { range = "paper", status = "b" } = {}) {
  const n = range === "full" ? fig2.starts.length : fig2.starts.filter((s) => s < fig2.published_last_edge).length;
  const W = fig2.width;
  const starts = fig2.starts.slice(0, n);
  const series = {};
  for (const ua of fig2.order) series[ua] = fig2.series[ua][status].slice(0, n);
  return { W, n, starts, x: starts.map((s) => s + W / 2), series, order: fig2.order, status, edge: fig2.published_last_edge };
}
export const fig2YMax = (vals) => niceCeil(Math.max(...vals.flatMap((v) => Object.values(v.series).flat())), 50);

// highlight: Map(ua -> dash style). Clicking a gray line highlights it (onPick);
// clicking a highlighted line opens the bin's sites for that bot (onBin).
export function fig2Options(v, { highlight = new Map(), yMax = null, onPick = null, onBin = null, labels = true } = {}) {
  const ctx = css("--context-line"), ink = css("--blocked");
  const lastX = v.starts.length ? v.starts[v.starts.length - 1] + v.W : 1e6;
  const order = [...highlight.keys()];
  const series = v.order.map((ua) => {
    const dash = highlight.get(ua);
    const hl = dash !== undefined;
    return {
      name: ua, color: hl ? ink : ctx, lineWidth: hl ? 1.6 : 0.8, dashStyle: hl ? dash : "Solid", zIndex: hl ? 3 : 1,
      custom: { hl, dash }, cursor: hl ? (onBin ? "pointer" : undefined) : (onPick ? "pointer" : undefined),
      showInLegend: hl, legendIndex: hl ? order.indexOf(ua) : undefined,
      stagger: hl ? 420 + 150 * order.indexOf(ua) : undefined,
      data: v.series[ua].map((y, i) => [v.x[i], y]),
      states: { hover: { lineWidthPlus: hl ? 0.6 : 0.9 } },
      events: {
        click(e) {
          if (hl && onBin) onBin(v.starts[e.point.index], ua);
          else if (!hl && onPick) onPick(ua);
        },
      },
    };
  });
  series.sort((a, b) => a.custom.hl - b.custom.hl);
  const verb = v.status === "b" ? "blocking" : "permitting";
  const overlay = (chart, fade) => {
    if (!labels) return;
    const xa = chart.xAxis[0];
    const items = chart.series.filter((s) => s.options.custom.hl && s.visible).map((s) => {
      const pts = s.points.filter((p) => p.plotY != null && p.x >= xa.min && p.x <= xa.max);
      const last = pts[pts.length - 1];
      return { text: s.name, y: last ? last.plotY + chart.plotTop : chart.plotTop, color: ink, dash: s.options.custom.dash, width: 1.6, mono: true };
    });
    endLabels(chart, items, { fade, gap: 14 });
  };
  // labels start 32px into the right margin: make it wide enough for the longest name
  const longest = Math.max(0, ...order.map((ua) => textWidth(ua, `600 11.5px ${css("--mono")}`)));
  return {
    chart: {
      type: "line", zooming: { type: "x" }, marginRight: labels ? Math.max(150, Math.ceil(32 + longest + 12)) : undefined,
      events: {
        load() { guardResetZoom(this); afterDraw(this, (ch) => { ch._ready = true; overlay(ch, true); }); },
        render() { if (this._ready) overlay(this, false); },
        // a click off the lines opens every site in the bin under the pointer
        click(e) { if (onBin && e.xAxis && !this._resetClick) onBin(Math.min(Math.max(0, Math.floor(e.xAxis[0].value / v.W) * v.W), lastX - v.W), null); },
      },
    },
    xAxis: rankAxis(v.W, lastX),
    yAxis: { min: 0, max: yMax, maxPadding: 0, allowDecimals: false, title: { text: `Sites ${verb} the bot` } },
    // too narrow for direct labels: a legend of the highlighted bots instead, so the
    // chart (and its PNG) still says which dash pattern is which bot
    legend: labels ? { enabled: false } : { enabled: true, align: "left", verticalAlign: "top", margin: 6, symbolWidth: 24, alignColumns: false, itemDistance: 14, itemStyle: { fontFamily: css("--mono") } },
    tooltip: {
      shared: true,
      formatter() {
        const i = this.points[0].point.index;
        const chart = this.points[0].series.chart;
        const pts = [...this.points].sort((a, b) => b.y - a.y);
        const hl = pts.filter((p) => p.series.options.custom.hl);
        const others = pts.filter((p) => !p.series.options.custom.hl).slice(0, 3);
        let s = `<div class="tt-h">Ranks ${rankRange(v.starts[i], v.W)}</div><div class="tt-sub">Sites ${verb} each bot</div>`;
        for (const p of hl) s += ttRow(ink, p.series.name, fmtInt(p.y), "", "line", true, p.series.options.custom.dash);
        if (others.length) {
          s += `<div class="tt-sub" style="margin-top:6px">Highest other bots</div>`;
          for (const p of others) s += ttRow(css("--context"), p.series.name, fmtInt(p.y), "", "line", true);
        }
        const hov = chart.hoverSeries;
        if (hov && hov.options.custom) {
          s += `<div class="tt-sub" style="margin-top:6px">${hov.options.custom.hl
            ? `Click to open the sites ${verb} ${esc(hov.name)} here`
            : `Click to highlight ${esc(hov.name)}`}</div>`;
        }
        return s;
      },
    },
    plotOptions: { series: { states: { inactive: { enabled: false } }, stickyTracking: true, marker: { enabled: false } } },
    series,
  };
}

export function fig2Table(valsByWave, uas) {
  const W = valsByWave[0][1].W;
  const starts = [...new Set(valsByWave.flatMap(([, v]) => v.starts))].sort((a, b) => a - b);
  const multi = valsByWave.length > 1;
  const build = (list) => {
    const columns = ["rank_from", "rank_to"];
    for (const [w] of valsByWave) for (const ua of list) columns.push(multi ? `${ua}_${w}` : ua);
    const idx = valsByWave.map(([, v]) => new Map(v.starts.map((s, i) => [s, i])));
    const rows = starts.map((s) => {
      const out = [s + 1, s + W];
      valsByWave.forEach(([, v], k) => {
        const i = idx[k].get(s);
        for (const ua of list) out.push(i === undefined ? null : v.series[ua][i]);
      });
      return out;
    });
    return { columns, rows };
  };
  const shown = build(uas);
  return { ...shown, format: shown.columns.map(() => (x) => (x === null ? "–" : fmtInt(x))), csv: build(valsByWave[0][1].order) };
}

/* ----------------------------------------------------------- Table 1 */
// rows: [{tranche, list, position, user_agent, count}]; flags: Map("list|tranche|ua" -> note)
export function table1Element(rows, tranches, { leastAll = false, flags = new Map() } = {}) {
  const get = (t, list) => rows.filter((r) => r.tranche === t && r.list === list).sort((a, b) => a.position - b.position);
  const table = el("table", { class: "paper t1" });
  table.append(el("thead", {},
    el("tr", {}, el("th", { rowspan: "2", text: "Tranche" }), el("th", { colspan: "2", class: "c", text: "Most blocked" }), el("th", { colspan: "2", class: "c", text: "Most permitted" })),
    el("tr", { class: "sub" }, el("th", { text: "user-agent" }), el("th", { class: "n", text: "count" }), el("th", { text: "user-agent" }), el("th", { class: "n", text: "count" }))));
  const tbody = el("tbody");
  const group = (t, la, lb) => {
    const a = get(t, la), b = get(t, lb);
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const tr = el("tr", { class: i === 0 ? "group-start" : null });
      if (i === 0) tr.append(el("td", { class: "tranche", rowspan: String(n), text: t }));
      for (const [list, x] of [[la, a[i]], [lb, b[i]]]) {
        const note = x ? flags.get(`${list}|${t}|${x.user_agent}`) : null;
        tr.append(
          el("td", { class: "ua" }, x ? x.user_agent : "", note ? el("span", { class: "flag", title: note, "aria-label": note, role: "img" }) : null),
          el("td", { class: "n", text: x ? fmtInt(x.count) : "" }));
      }
      tbody.append(tr);
    }
  };
  for (const t of tranches) group(t, "most_blocked", "most_permitted");
  tbody.append(el("tr", { class: "band" }, el("td", { colspan: "5", text: "Least blocked and least permitted" })));
  for (const t of leastAll ? tranches : tranches.slice(-1)) group(t, "least_blocked", "least_permitted");
  table.append(tbody);
  return el("div", { class: "table-wrap fit" }, table);
}

/* ----------------------------------------------------------- Table 2 */
export function table2Element(t2) {
  const pct = (x) => `(${x.toFixed(1)}%)`;
  const table = el("table", { class: "paper t2" });
  table.append(el("thead", {}, el("tr", {},
    el("th", { text: "Tranche" }),
    ...["# Files", "Mention", "Block", "Permit"].map((h) => el("th", { colspan: "2", class: "c", text: h })))));
  const tbody = el("tbody");
  for (const r of t2) {
    const sum = r.tranche === "Sum";
    tbody.append(el("tr", { class: sum ? "sum" : null },
      el("td", { class: "tranche", text: r.tranche }),
      ...[["files", "files_pct"], ["mention", "mention_pct"], ["block", "block_pct"], ["permit", "permit_pct"]].flatMap(([k, kp]) => [
        el("td", { class: "n", text: fmtInt(r[k]) }),
        el("td", { class: "n pct", text: pct(r[kp]) }),
      ])));
  }
  table.append(tbody);
  return el("div", { class: "table-wrap fit" }, table);
}

/* ----------------------------------------------------------- Figure 2 slots */
// Up to five highlighted bots, each with a fixed dash pattern. A bot keeps its
// slot while it stays selected, so adding or removing one never restyles the others.
export class Slots {
  constructor(n = 5) { this.slots = new Array(n).fill(null); }
  set(list) { this.slots.fill(null); list.slice(0, this.slots.length).forEach((ua, i) => { this.slots[i] = ua; }); }
  add(ua) { if (this.has(ua)) return true; const i = this.slots.indexOf(null); if (i < 0) return false; this.slots[i] = ua; return true; }
  remove(ua) { const i = this.slots.indexOf(ua); if (i >= 0) this.slots[i] = null; }
  has(ua) { return this.slots.includes(ua); }
  full() { return !this.slots.includes(null); }
  entries() { return this.slots.map((ua, i) => [ua, i]).filter(([ua]) => ua); }
  styleMap() { return new Map(this.entries().map(([ua, i]) => [ua, DASHES[i]])); }
}
