// Builders for the paper's figures and tables. Used by figures.html.
import { el, css, fmtInt, fmtCompact, rankRange, esc, swatch } from "./core.js";

export const PAPER_HIGHLIGHT = ["GPTBot", "CCBot", "Google-Extended", "ChatGPT-User", "PetalBot"];

const rankLabel = function () { return this.value === 0 ? "1" : fmtCompact(this.value); };
const niceCeil = (x, step) => Math.max(step, Math.ceil(x / step) * step);

function rankAxis(W, lastX, edge) {
  return {
    min: 0, max: lastX, tickInterval: lastX > 400000 ? 100000 : 50000,
    labels: { formatter: rankLabel },
    title: { text: `Tranco rank (bins of ${fmtInt(W)} sites)` },
    plotLines: edge ? [{
      value: edge, color: css("--ink-3"), dashStyle: "ShortDash", width: 1, zIndex: 4,
      label: { text: "paper's last bin", rotation: 0, align: "right", x: -6, y: 14, style: { color: css("--ink-2"), fontSize: "11px" } },
    }] : [],
  };
}

const ttRow = (color, name, value, extra = "", kind = "line", mono = false) =>
  `<div class="tt-row">${swatch(color, kind)}<span class="tt-name${mono ? " mono" : ""}">${esc(name)}</span><b>${value}</b>${extra ? `<span class="tt-muted">${extra}</span>` : ""}</div>`;

/* ----------------------------------------------------------- Figure 1 */
// fig1.rows: [bin_start, retrieved, sites_block, sites_permit, sites_mention]
export function fig1Values(fig1, { range = "paper", smooth = 1 } = {}) {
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

export function fig1Options(v, { yMax = null, showEdge = false } = {}) {
  const lastX = v.rows.length ? v.rows[v.rows.length - 1][0] + v.W : 1e6;
  const lw = v.smooth > 1 ? 2 : 1.25;
  return {
    chart: { type: "line", zooming: { type: "x" } },
    xAxis: rankAxis(v.W, lastX, showEdge ? v.edge : null),
    yAxis: { min: 0, max: yMax, tickAmount: 6, title: { text: "Share of retrieved robots.txt files" }, labels: { format: "{value}%" } },
    legend: { enabled: true, align: "left", verticalAlign: "top", margin: 6, symbolWidth: 16 },
    tooltip: {
      shared: true,
      formatter() {
        const i = this.points[0].point.index;
        const r = v.rows[i];
        let s = `<div class="tt-h">Ranks ${rankRange(r[0], v.W)}</div><div class="tt-sub">${fmtInt(r[1])} robots.txt files retrieved</div>`;
        for (const p of this.points) {
          const n = p.series.options.custom.key === "block" ? r[2] : r[3];
          s += ttRow(p.color, p.series.name, `${p.y.toFixed(1)}%`, v.smooth > 1 ? "" : `${fmtInt(n)} sites`);
        }
        if (v.smooth > 1) s += `<div class="tt-sub" style="margin-top:4px">Rolling share over ${v.smooth} bins</div>`;
        return s;
      },
    },
    plotOptions: { series: { lineWidth: lw, states: { hover: { lineWidthPlus: 0.5 } } } },
    series: [
      { name: "Blocks at least one AI bot", custom: { key: "block" }, color: css("--blocked"), data: v.x.map((x, i) => [x, v.block[i]]) },
      { name: "Permits at least one AI bot", custom: { key: "permit" }, color: css("--permitted"), data: v.x.map((x, i) => [x, v.permit[i]]) },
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

export function fig2Options(v, { highlight = new Map(), yMax = null, showEdge = false, onPick = null } = {}) {
  const ctx = css("--context-line");
  const lastX = v.starts.length ? v.starts[v.starts.length - 1] + v.W : 1e6;
  const series = v.order.map((ua) => {
    const color = highlight.get(ua);
    return {
      name: ua, color: color || ctx, lineWidth: color ? 2.5 : 1, zIndex: color ? 3 : 1,
      custom: { hl: Boolean(color) }, cursor: onPick && !color ? "pointer" : undefined,
      data: v.series[ua].map((y, i) => [v.x[i], y]),
      states: { hover: { lineWidthPlus: color ? 0.5 : 1 } },
      events: onPick ? { click() { onPick(ua); } } : {},
    };
  });
  series.sort((a, b) => a.custom.hl - b.custom.hl);
  const verb = v.status === "b" ? "blocking" : "permitting";
  return {
    chart: { type: "line", zooming: { type: "x" } },
    xAxis: rankAxis(v.W, lastX, showEdge ? v.edge : null),
    yAxis: { min: 0, max: yMax, allowDecimals: false, title: { text: `Sites ${verb} the bot` } },
    legend: { enabled: false },
    tooltip: {
      shared: true,
      formatter() {
        const i = this.points[0].point.index;
        const pts = [...this.points].sort((a, b) => b.y - a.y);
        const hl = pts.filter((p) => p.series.options.custom.hl);
        const others = pts.filter((p) => !p.series.options.custom.hl).slice(0, 3);
        let s = `<div class="tt-h">Ranks ${rankRange(v.starts[i], v.W)}</div><div class="tt-sub">Sites ${verb} each bot</div>`;
        for (const p of hl) s += ttRow(p.color, p.series.name, fmtInt(p.y), "", "line", true);
        if (others.length) {
          s += `<div class="tt-sub" style="margin-top:6px">Highest other bots</div>`;
          for (const p of others) s += ttRow(css("--context"), p.series.name, fmtInt(p.y), "", "line", true);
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

/* ----------------------------------------------------------- Figure 2 color slots */
// Up to six highlighted bots. A bot keeps its slot while it stays selected, so
// adding or removing one never repaints the others.
export class Slots {
  constructor(n = 6) { this.slots = new Array(n).fill(null); }
  set(list) { this.slots.fill(null); list.slice(0, this.slots.length).forEach((ua, i) => { this.slots[i] = ua; }); }
  add(ua) { if (this.has(ua)) return true; const i = this.slots.indexOf(null); if (i < 0) return false; this.slots[i] = ua; return true; }
  remove(ua) { const i = this.slots.indexOf(ua); if (i >= 0) this.slots[i] = null; }
  has(ua) { return this.slots.includes(ua); }
  full() { return !this.slots.includes(null); }
  entries() { return this.slots.map((ua, i) => [ua, i]).filter(([ua]) => ua); }
  colorMap() { return new Map(this.entries().map(([ua, i]) => [ua, css(`--id-${i + 1}`)])); }
}
