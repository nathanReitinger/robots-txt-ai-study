// Shared utilities for every page: theme, header/footer, data loading,
// formatting, Highcharts base theme, table views, CSV export, wave state.

const NAV = [
  ["index.html", "Overview"],
  ["explore.html", "Explore"],
  ["findings.html", "Findings"],
  ["data.html", "Data"],
  ["methods.html", "Methods"],
];

/* ------------------------------------------------------------------ DOM */
// The one dataset on this site: the article's scan. Its dates are shown in the
// header, under every page heading, on every chart, in every exported image and
// in the footer, so nobody mistakes these numbers for current ones.
export const SCAN = {
  year: "2024",
  short: "Nov–Dec 2024",
  window: "November–December 2024",
  list: "Tranco top-million list 93JZ2 (22 Oct 2024)",
};

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "html") node.innerHTML = v; // only ever used with static, trusted markup
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* ------------------------------------------------------------ format */
const nf0 = new Intl.NumberFormat("en-US");
export const fmtInt = (n) => (n === null || n === undefined || Number.isNaN(n) ? "–" : nf0.format(Math.round(n)));
export function fmtPct(x, digits = 1) {
  if (x === null || x === undefined || Number.isNaN(x)) return "–";
  return (x * 100).toFixed(digits) + "%";
}
export function fmtCompact(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(n % 1e3 === 0 ? 0 : 0) + "K";
  return String(n);
}
export function rankRange(start, width) {
  return `${fmtInt(start + 1)}–${fmtInt(start + width)}`;
}

/* ------------------------------------------------------------ data */
const cache = new Map();
export function fetchJSON(url) {
  if (!cache.has(url)) {
    cache.set(url, fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      return r.json();
    }));
  }
  return cache.get(url);
}
// .json.gz files are stored pre-compressed; decompress in the browser unless the
// server already did (Content-Encoding), detected by the gzip magic bytes.
export function fetchGz(url) {
  if (!cache.has(url)) {
    cache.set(url, (async () => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      const buf = new Uint8Array(await r.arrayBuffer());
      let text;
      if (buf[0] === 0x1f && buf[1] === 0x8b) {
        const ds = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
        text = await new Response(ds).text();
      } else {
        text = new TextDecoder().decode(buf);
      }
      return JSON.parse(text);
    })());
  }
  return cache.get(url);
}
export const loadSite = () => fetchJSON("data/site.json");
export async function loadUA() {
  const u = await fetchJSON("data/user_agents.json");
  const byName = new Map(u.rows.map((r) => [r.user_agent, r]));
  return { order: u.order, rows: u.rows, byName };
}
// Raw bytes of a file, gunzipped if it is gzipped.
export function fetchBytes(url) {
  const key = `bytes:${url}`;
  if (!cache.has(key)) {
    cache.set(key, (async () => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      const buf = new Uint8Array(await r.arrayBuffer());
      if (buf[0] === 0x1f && buf[1] === 0x8b) {
        return new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
      }
      return buf;
    })());
  }
  return cache.get(key);
}

/* ------------------------------------------------- per-rank data */
// One byte per Tranco rank (index = rank - 1): 0 no robots.txt retrieved,
// 1 names no AI bot, 2 names AI bots only to permit them, 2 + k blocks k of the
// 56 user-agent strings.
export const loadStatus = (wave) => fetchBytes(`data/${wave}/status.bin.gz`);
export const blocksOf = (s) => (s > 2 ? s - 2 : 0);
export function statusText(s, short = false) {
  if (s === 0) return short ? "no robots.txt" : "no robots.txt retrieved";
  if (s === 1) return "names no AI bot";
  if (s === 2) return short ? "permits only" : "names AI bots only to permit them";
  const k = s - 2;
  return `blocks ${k} AI user-agent string${k === 1 ? "" : "s"}`;
}
// Domains in rank order, 10,000 per file.
export async function rankChunk(wave, rank) {
  const k = Math.floor((rank - 1) / 10000);
  return fetchGz(`data/ranks/${wave}/${String(k).padStart(2, "0")}.json.gz`);
}
export async function domainAt(wave, rank) {
  const c = await rankChunk(wave, rank);
  return c.d[rank - c.start];
}
// Every site whose robots.txt names an AI bot: rows [rank, domain, blocked, permitted]
// (indexes into the user-agent order), sorted by rank.
const explorerCache = new Map();
export function loadExplorer(wave) {
  if (!explorerCache.has(wave)) {
    explorerCache.set(wave, fetchGz(`data/${wave}/explorer.json.gz`).then((x) => ({ rows: x.rows, byRank: new Map(x.rows.map((r) => [r[0], r])) })));
  }
  return explorerCache.get(wave);
}
// Rows with lo <= rank <= hi (rows sorted by rank).
export function rowsInRange(rows, lo, hi) {
  let a = 0, b = rows.length;
  while (a < b) { const m = (a + b) >> 1; if (rows[m][0] < lo) a = m + 1; else b = m; }
  const out = [];
  for (let i = a; i < rows.length && rows[i][0] <= hi; i++) out.push(rows[i]);
  return out;
}
// A domain's lookup entry: [rank, robots.txt URL (code or string), blocked, permitted].
export const shardOf = (d) => (fnv1a(d) >>> 24).toString(16).padStart(2, "0");
export async function lookupEntry(wave, domain) {
  const shard = (await fetchGz(`data/lookup/${wave}/${shardOf(domain)}.json.gz`)).e;
  return Object.prototype.hasOwnProperty.call(shard, domain) ? shard[domain] : null;
}
const URL_TPL = { 1: (d) => `https://www.${d}/robots.txt`, 2: (d) => `https://${d}/robots.txt`, 3: (d) => `http://www.${d}/robots.txt`, 4: (d) => `http://${d}/robots.txt` };
export const robotsUrl = (domain, u) => (typeof u === "number" ? URL_TPL[u](domain) : u || null);
export const waybackUrl = (url, ts = "20241201") => `https://web.archive.org/web/${ts}/${url}`;
// "20241201" → "1 Dec 2024": the date a Wayback link asks for. The archive opens whichever capture is nearest it.
export const waybackDate = (ts = "20241201") => {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(ts);
  return m ? `${+m[3]} ${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[+m[2] - 1]} ${m[1]}` : ts;
};
export const WAYBACK_NOTE = "Opens the Internet Archive's capture nearest this date, which may differ from the file the scan read.";
export const TRANCHES = ["[1,100)", "[100,1K)", "[1K,10K)", "[10K,100K)", "[100K,1M)"];
export const trancheOf = (r) => (r < 100 ? TRANCHES[0] : r < 1000 ? TRANCHES[1] : r < 10000 ? TRANCHES[2] : r < 100000 ? TRANCHES[3] : TRANCHES[4]);

/* ------------------------------------------------------------ waves */
export function availableWaves(site) {
  return site.waves.filter((w) => w.available);
}
export function getWave(site, { allowBoth = false } = {}) {
  const params = new URLSearchParams(location.search);
  const avail = availableWaves(site).map((w) => w.id);
  let w = params.get("wave") || localStorage.getItem("wave") || avail[0];
  if (w === "both" && (!allowBoth || avail.length < 2)) w = avail[0];
  if (w !== "both" && !avail.includes(w)) w = avail[0];
  return w;
}
export function setWave(w) {
  localStorage.setItem("wave", w);
  const params = new URLSearchParams(location.search);
  params.set("wave", w);
  history.replaceState(null, "", `${location.pathname}?${params}${location.hash}`);
}
export function waveLabel(site, id) {
  const w = site.waves.find((x) => x.id === id);
  return w ? w.short_label : id;
}

/* ------------------------------------------------------------ theme */
const charts = new Map();
export function currentTheme() {
  const t = document.documentElement.getAttribute("data-theme");
  if (t) return t;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function applyStoredTheme() {
  const t = localStorage.getItem("theme");
  if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
}
applyStoredTheme();
export function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
// "#rrggbb" or "rgb(a)(…)" -> [r, g, b]; null for anything else
export function rgbOf(c) {
  const s = String(c || "").trim();
  let m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) { const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  return m ? [+m[1], +m[2], +m[3]] : null;
}
export function alpha(c, a) {
  const rgb = rgbOf(c);
  return rgb ? `rgba(${rgb.join(", ")}, ${a})` : c;
}
// Register a render function under a key (replacing any earlier one for that key)
// and run it; every registered function is re-run when the theme changes, so
// charts pick up the new CSS colors.
export function registerRender(key, fn) {
  charts.set(key, fn);
  fn();
  return fn;
}
// Theme changes re-run every registered render without animation ("quiet"), and
// tell canvas visuals (onThemeChange) to repaint.
let quiet = false;
const themeListeners = new Set();
export const onThemeChange = (fn) => { themeListeners.add(fn); return () => themeListeners.delete(fn); };
function rerenderAll() {
  quiet = true;
  try {
    for (const fn of charts.values()) {
      try { fn(); } catch (e) { console.error(e); }
    }
    for (const fn of themeListeners) {
      try { fn(); } catch (e) { console.error(e); }
    }
  } finally { quiet = false; }
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (!localStorage.getItem("theme")) rerenderAll();
});

/* ---------------------------------------------------- motion */
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let printing = false;
export const motionOK = () => !reducedMotion.matches && !printing;
export const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const DRAW = { duration: 1400, easing: easeOut };   // first draw, when scrolled into view
const REDRAW = { duration: 600, easing: easeOut };  // after a control changes the chart

// Run fn once, the first time `node` is mostly on screen.
const seen = new Map(); // a Map, not a WeakMap: the print hook below walks it
const io = "IntersectionObserver" in window ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    io.unobserve(e.target);
    const fn = seen.get(e.target);
    seen.delete(e.target);
    if (fn) fn();
  }
}, { rootMargin: "0px 0px -8% 0px", threshold: 0.18 }) : null;
export function whenVisible(node, fn) {
  if (!io || !motionOK()) { fn(); return; }
  seen.set(node, fn);
  io.unobserve(node);
  io.observe(node);
}
// Printing (or saving a PDF) before scrolling down: draw everything still waiting for
// the reader to reach it, in its final state.
addEventListener("beforeprint", () => {
  printing = true;
  for (const [node, fn] of [...seen]) {
    if (io) io.unobserve(node);
    seen.delete(node);
    try { fn(); } catch (e) { console.error(e); }
  }
});
addEventListener("afterprint", () => { printing = false; });

// Count a number up from zero (hero and KPI values).
export function countUp(node, to, format, { duration = 1100 } = {}) {
  if (!motionOK()) { node.textContent = format(to); return; }
  const t0 = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - t0) / duration);
    node.textContent = format(to * easeOut(t));
    if (t < 1) requestAnimationFrame(step);
  };
  node.textContent = format(0);
  requestAnimationFrame(step);
}

/* ---------------------------------------------------- Highcharts base */
export function hcBase(extra = {}, anim = false) {
  const ink = css("--ink"), ink2 = css("--ink-2"), grid = css("--grid"), axis = css("--axis");
  const surface = css("--surface");
  const base = {
    chart: {
      backgroundColor: "transparent",
      style: { fontFamily: css("--font") || "system-ui, sans-serif" },
      spacing: [10, 6, 10, 2],
      animation: anim ? REDRAW : false,
    },
    title: { text: null },
    credits: { enabled: false },
    exporting: { enabled: false },
    legend: { enabled: false, itemStyle: { color: ink2, fontWeight: "400" }, itemHoverStyle: { color: ink } },
    xAxis: {
      lineColor: axis, tickColor: axis, gridLineColor: grid, gridLineWidth: 0,
      labels: { style: { color: ink2, fontSize: "12px" } },
      title: { style: { color: ink2, fontWeight: "400" } },
      crosshair: { color: axis, width: 1 },
    },
    yAxis: {
      gridLineColor: grid, gridLineWidth: 1, lineColor: axis,
      labels: { style: { color: ink2, fontSize: "12px" } },
      title: { style: { color: ink2, fontWeight: "400" } },
    },
    tooltip: {
      backgroundColor: surface, borderColor: css("--border-strong"), borderRadius: 8,
      shadow: false, style: { color: ink, fontSize: "13px" }, useHTML: true, outside: true,
      padding: 10,
    },
    plotOptions: {
      series: {
        animation: anim || false,
        states: { inactive: { opacity: 0.28 } },
      },
      // markers off for lines only: heatmap cells are drawn as markers
      line: { lineWidth: 1.5, linecap: "round", marker: { enabled: false, radius: 4, lineColor: surface, lineWidth: 2 } },
      column: { borderWidth: 0, borderRadius: { radius: 4, where: "end" }, pointPadding: 0.08, groupPadding: 0.12, maxPointWidth: 24 },
      bar: { borderWidth: 0, borderRadius: { radius: 4, where: "end" }, pointPadding: 0.08, groupPadding: 0.1, maxPointWidth: 24 },
      scatter: { marker: { enabled: true, radius: 5, symbol: "circle" } },
    },
    accessibility: { enabled: true },
    lang: { thousandsSep: "," },
  };
  return Highcharts.merge(base, extra);
}

// Ink marks, applied to every chart. A series in the primary ink (blocked) is
// drawn solid; one in a gray (permitted, mention, context) is drawn hollow, a
// faint fill inside a crisp edge, so the two differ by shape as well as tone.
// Nothing glows. A series can force either look with hollow: true/false.
const isHollow = (c) => [css("--permitted"), css("--mention"), css("--context")].includes(c);
function inkMarks(options) {
  const type0 = (options.chart && options.chart.type) || "line";
  const surface = css("--surface");
  const series = (options.series || []).map((s) => {
    const c = s.color;
    if (typeof c !== "string" || !c.startsWith("#")) return s;
    const t = s.type || type0;
    const h = s.hollow ?? isHollow(c);
    if (t === "column" || t === "bar") {
      return h ? { ...s, color: alpha(c, 0.16), borderColor: c, borderWidth: 1 } : { ...s, color: alpha(c, 0.9), borderWidth: 0 };
    }
    if (t === "area" || t === "areaspline") return { fillColor: alpha(c, 0.07), lineColor: c, ...s };
    if (t === "scatter") {
      const m = h ? { fillColor: surface, lineColor: c, lineWidth: 1.75 } : { fillColor: c, lineColor: surface, lineWidth: 1.5 };
      return { ...s, marker: { ...m, ...(s.marker || {}) } };
    }
    return s;
  });
  return { ...options, series };
}

// Draw a chart into a container. The first time a card draws, it waits until it
// is on screen and then animates in (lines trace left to right, bars grow).
// Later redraws in the same card, after a control changes it, animate briefly;
// redraws for a theme change do not animate.
const pendingDraw = new WeakMap();
export function renderChart(container, options) {
  const card = container.closest(".chart-card") || container;
  const build = (anim) => {
    if (container._hc) {
      try { container._hc.destroy(); } catch (e) { /* ignore */ }
    }
    // series.stagger (ms) delays a series' entrance so lines draw one after another
    let lastMs = anim ? anim.duration : 0;
    const series = (options.series || []).map((s) => {
      const { stagger, ...rest } = s;
      if (!anim) return { ...rest, animation: false };
      if (stagger == null) return rest;
      const defer = Math.round(stagger * (anim === DRAW ? 1 : 0.35));
      lastMs = Math.max(lastMs, defer + anim.duration);
      return { ...rest, animation: { ...anim, defer } };
    });
    container._animMs = lastMs;
    container._hc = Highcharts.chart(container, hcBase(inkMarks({ ...options, series }), anim));
    card._drawn = true;
  };
  pendingDraw.delete(container);
  if (quiet || !motionOK() || !io) { build(false); return; }
  if (card._drawn) { build(REDRAW); return; }
  pendingDraw.set(container, () => build(printing ? false : DRAW));
  whenVisible(container, () => { const go = pendingDraw.get(container); pendingDraw.delete(container); if (go) go(); });
}
// Draw a waiting chart now (before exporting it, say).
export function flushChart(container) {
  const go = pendingDraw.get(container);
  if (go) { pendingDraw.delete(container); go(); }
}
// After a chart's entrance animation: fn(chart), for labels drawn on top.
export function afterDraw(chart, fn) {
  const ms = chart.renderTo._animMs || 0;
  if (!ms) { fn(chart); return; }
  setTimeout(() => { if (chart.renderer && !chart.renderer.forExport && chart.series) fn(chart); }, ms * 0.85);
}

/* --------------------------------------------------- table views & CSV */
export function tableFrom(columns, rows, { numeric = [] } = {}) {
  const table = el("table");
  const thead = el("thead", {}, el("tr", {}, columns.map((c, i) => el("th", { class: numeric.includes(i) ? "n" : null, scope: "col", text: c }))));
  const tbody = el("tbody");
  for (const r of rows) {
    tbody.append(el("tr", {}, r.map((v, i) => el("td", { class: numeric.includes(i) ? "n" : null, text: v }))));
  }
  table.append(thead, tbody);
  return table;
}
// Wire a "Table" button to a container whose content is built lazily.
export function tableToggle(button, container, build) {
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", () => {
    const open = !container.classList.contains("open");
    if (open) {
      container.replaceChildren(build());
    }
    container.classList.toggle("open", open);
    button.setAttribute("aria-expanded", String(open));
    button.textContent = open ? "Hide table" : "Table";
  });
}
export function toCSV(header, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(esc).join(",")).join("\n") + "\n";
}
export function downloadText(filename, text, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}
// The image carries the chart's title and the scan dates, so it still says
// when the data are from once it is pasted somewhere else.
export function downloadPNG(container, filename, { title = null } = {}) {
  flushChart(container);
  const chart = container._hc;
  if (!chart) return;
  chart.exportChartLocal({ type: "image/png", filename, scale: 2,
    chartOptions: {
      chart: { backgroundColor: css("--surface"), spacingTop: 14, spacingBottom: 30 },
      title: title ? { text: title, align: "left", margin: 18, style: { color: css("--ink"), fontSize: "15px", fontWeight: "600" } } : { text: null },
      credits: { enabled: true, href: "", text: `robots.txt · data collected ${SCAN.short} · ${SCAN.list}`,
        position: { align: "left", x: 10, y: -9 }, style: { color: css("--ink-2"), fontSize: "11px", cursor: "default" } },
    } });
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
// Tooltip key, matching the chart: a line sample (optionally dashed), a solid
// ink square, or a hollow gray one.
export function swatch(color, kind = "", dash = null) {
  const rgb = rgbOf(color);
  if (!rgb) return `<span class="key ${kind}" style="background:${color}"></span>`;
  const solid = `rgb(${rgb.join(",")})`;
  if (kind === "line") {
    // 24px wide so every dash pattern shows at least two dashes (LongDash needs ~18px);
    // no viewBox, which Highcharts' HTML filter would drop from tooltips anyway
    return dash ? `<svg class="key dash" width="24" height="4">${dashLine(24, 2, dash, solid, 1.6)}</svg>`
      : `<span class="key ${kind}" style="background:${solid}"></span>`;
  }
  if (isHollow(color)) return `<span class="key ${kind}" style="background:rgba(${rgb.join(",")},0.16);box-shadow:inset 0 0 0 1.5px ${solid}"></span>`;
  return `<span class="key ${kind}" style="background:${solid}"></span>`;
}
// Highcharts dash styles as SVG stroke-dasharray (multiples of the line width).
export const DASH = { Solid: null, ShortDash: [3, 1], ShortDot: [1, 1], DashDot: [4, 1.5, 1, 1.5], LongDash: [8, 3], Dot: [1, 3] };
// The dashes are drawn as separate path segments: Highcharts' HTML filter (used for
// tooltips) drops both <line> and stroke-dasharray.
export function dashLine(w, y, style, color, width = 1.5) {
  const d = DASH[style];
  let path = `M0 ${y}H${w}`;
  if (d) {
    path = "";
    for (let x = 0, i = 0; x < w; i++) {
      const len = d[i % d.length] * width;
      if (i % 2 === 0) path += `M${+x.toFixed(2)} ${y}H${+Math.min(w, x + len).toFixed(2)}`;
      x += len;
    }
  }
  return `<path d="${path}" stroke="${color}" stroke-width="${width}" fill="none" stroke-linecap="butt"/>`;
}

/* --------------------------------------------------- sortable table */
// columns: [{ key, label, numeric, format(value,row) -> string|Node, sortValue(row), sortable, title, class }]
export function sortableTable({ columns, rows, sortKey = null, sortDir = "desc", rowClass = null, className = "" }) {
  const table = el("table", { class: className || null });
  const thead = el("thead");
  const tbody = el("tbody");
  const state = { key: sortKey, dir: sortDir, rows };
  const cmp = (a, b) => {
    if (a === b) return 0;
    if (a === null || a === undefined || Number.isNaN(a)) return 1;
    if (b === null || b === undefined || Number.isNaN(b)) return -1;
    return typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "en", { sensitivity: "base" });
  };
  function render() {
    const col = columns.find((c) => c.key === state.key);
    let data = state.rows;
    if (col) {
      const sv = col.sortValue || ((r) => r[col.key]);
      const sign = state.dir === "asc" ? 1 : -1;
      data = [...data].sort((a, b) => {
        const va = sv(a), vb = sv(b);
        const nullA = va === null || va === undefined, nullB = vb === null || vb === undefined;
        if (nullA || nullB) return nullA - nullB; // missing values last either way
        return sign * cmp(va, vb);
      });
    }
    tbody.replaceChildren(...data.map((r) => el("tr", { class: rowClass ? rowClass(r) : null },
      columns.map((c) => {
        const raw = r[c.key];
        const v = c.format ? c.format(raw, r) : raw;
        return el("td", { class: [c.numeric ? "n" : "", c.class || ""].join(" ").trim() || null },
          v instanceof Node ? v : (v === null || v === undefined || v === "" ? "–" : v));
      }))));
    for (const th of thead.querySelectorAll("th.sortable")) {
      th.setAttribute("aria-sort", th.dataset.key === state.key ? (state.dir === "asc" ? "ascending" : "descending") : "none");
    }
  }
  thead.append(el("tr", {}, columns.map((c) => {
    const sortable = c.sortable !== false;
    const th = el("th", {
      scope: "col", class: [c.numeric ? "n" : "", sortable ? "sortable" : ""].join(" ").trim() || null,
      "data-key": c.key, title: c.title || (sortable ? "Sort" : null), tabindex: sortable ? "0" : null, text: c.label,
    });
    if (sortable) {
      const go = () => {
        if (state.key === c.key) state.dir = state.dir === "asc" ? "desc" : "asc";
        else { state.key = c.key; state.dir = c.numeric ? "desc" : "asc"; }
        render();
      };
      th.addEventListener("click", go);
      th.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    }
    return th;
  })));
  table.append(thead, tbody);
  render();
  return { table, setRows(r) { state.rows = r; render(); } };
}

/* --------------------------------------------------- chart card */
// A card with title, tools (Table / CSV / PNG), one or two chart panes, a lazily
// built table view and a caption. setData({columns, rows, format, numeric, filename})
// feeds both the table view and the CSV download.
export function chartCard({ id, title, subtitle, caption, height = 380, controls = null }) {
  const body = el("div", { class: "chart-body" });
  const tableView = el("div", { class: "table-view" });
  const tools = el("div", { class: "tools" });
  const capEl = el("p", { class: "caption" });
  if (caption instanceof Node) capEl.append(caption); else if (caption) capEl.textContent = caption;
  const subEl = el("p", { class: "subtitle" });
  if (subtitle instanceof Node) subEl.append(subtitle); else if (subtitle) subEl.textContent = subtitle;
  const head = el("header", {},
    el("div", {},
      el("div", { class: "card-title" }, el("h3", { text: title }),
        el("span", { class: "year-tag", title: `Data collected ${SCAN.window}`, text: `${SCAN.year} scan` })),
      subEl),
    tools);
  const card = el("section", { class: "chart-card", id: id || null }, head, controls, body, tableView, capEl);
  let data = null, panes = [];
  const bTable = el("button", { class: "btn small", type: "button", text: "Table", "aria-expanded": "false" });
  const bCSV = el("button", { class: "btn small", type: "button", text: "CSV", title: "Download the plotted values" });
  const bPNG = el("button", { class: "btn small", type: "button", text: "PNG", title: "Download the chart as an image" });
  tools.append(bTable, bCSV, bPNG);
  const buildTable = () => {
    if (!data) return el("p", { class: "muted", text: "No data." });
    const fmt = data.format || [];
    const rows = data.rows.map((r) => r.map((v, i) => (fmt[i] ? fmt[i](v) : v === null || v === undefined ? "–" : v)));
    const numeric = data.numeric || data.columns.map((_, i) => i).filter((i) => typeof data.rows[0]?.[i] === "number");
    return el("div", { class: "table-scroll" }, tableFrom(data.columns, rows, { numeric }));
  };
  bTable.addEventListener("click", () => {
    const open = !tableView.classList.contains("open");
    if (open) tableView.replaceChildren(buildTable());
    tableView.classList.toggle("open", open);
    bTable.setAttribute("aria-expanded", String(open));
    bTable.textContent = open ? "Hide table" : "Table";
  });
  bCSV.addEventListener("click", () => {
    if (!data) return;
    const src = data.csv || data; // optional wider export than the on-screen table
    downloadText(data.filename || `${id || "chart"}.csv`, toCSV(src.columns, src.rows));
  });
  bPNG.addEventListener("click", () => {
    const t = card.querySelector("h3").textContent;
    panes.forEach((p, i) => downloadPNG(p.chart, `${id || "chart"}${panes.length > 1 ? "-" + (p.key || i + 1) : ""}`,
      { title: p.label ? `${t} (${p.label})` : t }));
  });
  return {
    card, body, tools, capEl, subEl,
    // Create n chart panes (n = 1 or 2, side by side) and return their containers.
    setPanes(defs) {
      for (const p of panes) if (p.chart._hc) { try { p.chart._hc.destroy(); } catch (e) { /* ignore */ } }
      panes = defs.map((d) => ({ key: d.key, chart: el("div", { class: "chart", style: { height: `${d.height || height}px` } }), label: d.label }));
      body.className = `chart-body${panes.length > 1 ? " split" : ""}`;
      body.replaceChildren(...panes.map((p) => el("div", { class: "pane" },
        p.label ? el("div", { class: "pane-label", text: p.label }) : null, p.chart)));
      return panes.map((p) => p.chart);
    },
    setData(d) {
      data = d;
      if (tableView.classList.contains("open")) tableView.replaceChildren(buildTable());
    },
    hidePNG(h = true) { bPNG.hidden = h; },
  };
}

/* --------------------------------------------------- segmented control */
export function segmented(container, options, value, onChange, { label } = {}) {
  container.replaceChildren();
  const group = el("div", { class: "seg", role: "group", "aria-label": label || null });
  for (const o of options) {
    const b = el("button", {
      type: "button", "aria-pressed": String(o.value === value), disabled: o.disabled || null,
      title: o.title || null, text: o.label,
    });
    b.addEventListener("click", () => {
      if (o.disabled) return;
      for (const x of group.children) x.setAttribute("aria-pressed", "false");
      b.setAttribute("aria-pressed", "true");
      onChange(o.value);
    });
    group.append(b);
  }
  container.append(group);
  return group;
}

export function waveOptions(site, { allowBoth = false } = {}) {
  const opts = site.waves.map((w) => ({
    value: w.id,
    label: w.in_paper ? `${w.short_label} (paper)` : w.short_label,
    disabled: !w.available,
    title: w.available ? w.label : `${w.label}: data not available`,
  }));
  if (allowBoth) {
    opts.push({ value: "both", label: "Compare", disabled: availableWaves(site).length < 2,
      title: "Show the scans together" });
  }
  return opts;
}

/* --------------------------------------------------- chips */
export function chip(name, status) {
  const c = el("span", { class: `chip ${status || ""}`, title: status ? `${name}: ${status}` : name });
  if (status === "blocked") c.append(el("span", { class: "ico", "aria-hidden": "true", text: "✕" }));
  if (status === "permitted") c.append(el("span", { class: "ico", "aria-hidden": "true", text: "✓" }));
  c.append(el("span", { text: name }));
  if (status) c.append(el("span", { class: "sr-only", text: ` (${status})` }));
  return c;
}

/* --------------------------------------------------- domain autocomplete */
// Suggestions come from data/suggest/<wave>/<first two characters>.json.gz
// (every domain on the list, most popular first, with a stance code); one
// typed character searches the top 2,000 sites.
const STANCE = ["no robots.txt", "names no AI bot", "permits only", "blocks AI bots"];
export const stanceBadge = (code, text = STANCE[code]) => el("span", { class: `stance st-${code}`, text });
export const suggestKey = (q) => [...q.slice(0, 2).padEnd(2, "_")].map((c) => (/[a-z0-9-]/.test(c) ? c : "_")).join("");
// What the reader typed, cleaned the way the lookup cleans it: no scheme, path or
// port; Unicode names in punycode, which is how the list stores them.
const sgClean = (v) => {
  let s = (v || "").trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split(/[/?#\s]/)[0].replace(/:\d*$/, "");
  const ascii = !/[^\x00-\x7f]/.test(s);
  if (!ascii) { try { s = new URL(`http://${s}`).hostname; } catch (e) { /* keep it as typed */ } }
  return { q: s, ascii };
};
// The prefixes to search: as typed, and with or without "www.". Most sites are
// listed without it, but 105 are listed with it, such as www.gov.uk, so
// "www.nytimes" finds nytimes.com and "gov.uk" finds www.gov.uk.
const sgForms = (q) => (q.startsWith("www.") ? (q.length > 4 ? [q, q.slice(4)] : [q]) : q.length > 1 ? [q, `www.${q}`] : [q]);
let sgCount = 0;
export function attachSuggest(input, { wave = SCAN.year, onPick = null, limit = 8 } = {}) {
  const id = `sg-${++sgCount}`;
  const wrap = el("div", { class: "suggest-wrap" });
  input.before(wrap);
  const list = el("ul", { class: "suggest", id, role: "listbox", "aria-label": "Matching websites", hidden: true });
  // what the list says, read out by screen readers (focus stays in the field)
  const status = el("div", { class: "sr-only", role: "status" });
  wrap.append(input, list, status);
  Object.entries({ role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": id, autocomplete: "off" })
    .forEach(([k, v]) => input.setAttribute(k, v));
  let items = [], active = -1, seq = 0, timer = 0;
  const options = () => [...list.querySelectorAll('[role="option"]')];
  // drop an update that is still waiting to run or still fetching, so a late
  // answer cannot reopen the list after Enter, Escape or leaving the field
  const cancel = () => { clearTimeout(timer); seq++; };
  const close = () => {
    cancel();
    status.textContent = "";
    list.hidden = true; active = -1;
    input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant");
  };
  const setActive = (i) => {
    active = i;
    options().forEach((li, j) => li.setAttribute("aria-selected", String(j === i)));
    const li = i >= 0 ? options()[i] : null;
    if (li) { input.setAttribute("aria-activedescendant", li.id); li.scrollIntoView({ block: "nearest" }); }
    else input.removeAttribute("aria-activedescendant");
  };
  const pick = (i) => {
    const it = items[i];
    if (!it) return;
    input.value = it.d;
    close();
    if (onPick) onPick(it.d, it);
  };
  // Every listed domain starting with one of the forms, most popular first.
  // n is the length of the prefix that matched, for the bold part.
  const search = async (forms) => {
    const srcs = await Promise.all(forms.map((f) => fetchGz(`data/suggest/${wave}/${f.length < 2 ? "_top" : suggestKey(f)}.json.gz`)
      .catch(() => ({ d: [], r: [], s: "" }))));
    const seen = new Set(), all = [];
    srcs.forEach((src, k) => {
      const f = forms[k];
      for (let i = 0; i < src.d.length; i++) {
        const d = src.d[i];
        if (!d.startsWith(f) || seen.has(d)) continue;
        seen.add(d);
        all.push({ d, r: src.r[i], s: +src.s[i], n: f.length, f: k });
      }
    });
    return forms.length > 1 ? all.sort((a, b) => a.r - b.r) : all; // each file is already in rank order
  };
  async function update() {
    const { q, ascii } = sgClean(input.value);
    const my = ++seq;
    if (!q) { items = []; close(); return; }
    let forms = sgForms(q);
    let all = await search(forms);
    // "nytimes.com." still finds nytimes.com
    if (!all.length && q.length > 1 && q.endsWith(".")) { forms = sgForms(q.slice(0, -1)); all = await search(forms); }
    if (my !== seq) return; // a later keystroke won
    const hits = all.slice(0, limit), more = all.length - hits.length;
    items = hits;
    if (!hits.length) {
      // one character searches only the top 2,000 sites, so say that rather than "the list"
      const msg = !ascii ? `No suggestions for “${input.value.trim()}”. Press Enter to look it up.`
        : q.length < 2 ? `None of the 2,000 most popular sites starts with “${q}”: keep typing.`
        : `No site on the list starts with “${q}”. Press Enter to search anyway.`;
      list.replaceChildren(el("li", { class: "sg-empty", role: "presentation", text: msg }));
    } else {
      list.replaceChildren(...hits.map((it, i) => el("li", {
        id: `${id}-${i}`, role: "option", "aria-selected": "false",
        onmousedown: (e) => { e.preventDefault(); pick(i); },
        onmousemove: () => { if (active !== i) setActive(i); },
      },
      el("span", { class: "sg-dom" }, el("b", { text: it.d.slice(0, it.n) }), it.d.slice(it.n)),
      el("span", { class: "sg-rank", text: `#${fmtInt(it.r)}` }),
      stanceBadge(it.s))),
      more && q.length > 1 ? el("li", { class: "sg-foot", role: "presentation",
        text: all.some((it) => it.f > 0) ? `${fmtInt(more)} more matches: keep typing.` : `${fmtInt(more)} more on the list start with “${forms[0]}”: keep typing.` }) : null);
    }
    list.hidden = false;
    active = -1;
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-expanded", String(hits.length > 0));
    status.textContent = hits.length
      ? `${hits.length} suggestion${hits.length === 1 ? "" : "s"}${more && q.length > 1 ? `, ${fmtInt(more)} more` : ""}. Up and down arrows to choose.`
      : list.textContent;
  }
  // typing makes the highlighted option stale: drop it now, before the new list arrives
  input.addEventListener("input", () => { setActive(-1); clearTimeout(timer); timer = setTimeout(update, 60); });
  input.addEventListener("focus", () => { if (input.value && list.hidden) update(); });
  input.addEventListener("blur", () => setTimeout(close, 120));
  input.addEventListener("keydown", (e) => {
    if (list.hidden) {
      if (e.key === "ArrowDown" && input.value) { e.preventDefault(); update(); }
      else if (e.key === "Enter") cancel(); // the form looks it up; no list should follow
      return;
    }
    const n = items.length;
    if (e.key === "ArrowDown") { e.preventDefault(); if (n) setActive((active + 1) % n); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (n) setActive(active <= 0 ? n - 1 : active - 1); }
    else if (e.key === "Enter") { if (active >= 0) { e.preventDefault(); pick(active); } else close(); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "Tab") close();
  });
  return { close };
}

/* --------------------------------------------------- header / footer */
const SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

// The site mark: a text file with a robot's eyes (one teal, one violet).
const BRAND_ICON = '<svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs><linearGradient id="rt-g" x1="4" y1="3" x2="28" y2="29" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2dd4bf"/><stop offset="1" stop-color="#a78bfa"/></linearGradient></defs><rect x="0.5" y="0.5" width="31" height="31" rx="8.5" fill="#0a1120"/><rect x="0.5" y="0.5" width="31" height="31" rx="8.5" fill="none" stroke="url(#rt-g)" stroke-opacity="0.55"/><path d="M10.75 6.25H18.25L22.75 10.75V24.25A1.5 1.5 0 0 1 21.25 25.75H10.75A1.5 1.5 0 0 1 9.25 24.25V7.75A1.5 1.5 0 0 1 10.75 6.25Z" fill="#ffffff" fill-opacity="0.05" stroke="url(#rt-g)" stroke-width="1.6" stroke-linejoin="round"/><path d="M18.25 6.5V9.75A1 1 0 0 0 19.25 10.75H22.5" fill="none" stroke="url(#rt-g)" stroke-width="1.6" stroke-linejoin="round"/><rect x="12.1" y="13.2" width="2.6" height="3.4" rx="1.1" fill="#5eead4"/><rect x="17.3" y="13.2" width="2.6" height="3.4" rx="1.1" fill="#c4b5fd"/><path d="M12 20.25H20M12 22.9H17" stroke="#cbd5e1" stroke-opacity="0.8" stroke-width="1.5" stroke-linecap="round"/></svg>';

function buildHeader() {
  const here = location.pathname.split("/").pop() || "index.html";
  const nav = el("nav", { class: "nav", "aria-label": "Main" },
    NAV.map(([href, label]) => el("a", { href, "aria-current": href === here ? "page" : null, text: label })));
  const themeBtn = el("button", { class: "icon-btn", type: "button", "aria-label": "Toggle dark mode" });
  const setIcon = () => { themeBtn.innerHTML = currentTheme() === "dark" ? SUN : MOON; };
  setIcon();
  themeBtn.addEventListener("click", () => {
    const next = currentTheme() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("theme", next);
    setIcon();
    rerenderAll();
  });
  const header = el("header", { class: "site-header" },
    el("div", { class: "header-inner" },
      el("a", { class: "brand", href: "index.html", "aria-label": "robots.txt, home" },
        el("span", { class: "brand-icon", html: BRAND_ICON }),
        el("span", { class: "brand-text", text: "robots.txt" })),
      el("a", { class: "scan-pill", href: "methods.html#collection",
        title: `Every number on this site comes from robots.txt files collected ${SCAN.window}, for the sites on the ${SCAN.list}.` },
        el("span", { class: "scan-pill-dot", "aria-hidden": "true" }),
        el("span", { class: "scan-pill-label", text: "Data" }),
        el("span", { class: "scan-pill-date", text: SCAN.short })),
      nav, themeBtn));
  document.body.prepend(el("a", { class: "skip-link", href: "#main", text: "Skip to content" }), header);
  // On narrow screens the nav scrolls sideways: bring the current page's link into view.
  requestAnimationFrame(() => {
    const cur = nav.querySelector('[aria-current="page"]');
    if (cur && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = cur.offsetLeft - nav.offsetLeft - 12;
  });
}

/* --------------------------------------------------- citations */
// Bluebook, in the law-review typeface: author in roman, title in italics,
// journal in large and small caps (.sc). The article's volume, first page and
// year are not known yet; add them to citeArticle and bibtex once it is out.
const ZENODO_PUBLISHED = { bluebook: "Dec. 4, 2026", year: "2026", month: "dec" };
// doi: the DOI printed in the article; it covers every version and opens the newest.
const ZENODO_FALLBACK = { record: "https://zenodo.org/records/24838189", doi: "10.5281/zenodo.24837355" };
export function citeArticle() {
  return ["Nathan Reitinger, ", el("i", { text: "robots.txt" }), ", ",
    el("span", { class: "sc", text: "Nw. J. Tech. & Intell. Prop." }), " (forthcoming)."];
}
export function citeData(site) {
  const z = site ? site.zenodo : ZENODO_FALLBACK;
  return ["Nathan Reitinger, ", el("i", { text: "robots.txt" }), `, Zenodo (${ZENODO_PUBLISHED.bluebook}), `,
    el("a", { href: `https://doi.org/${z.doi}`, text: `https://doi.org/${z.doi}` }),
    " (data on what the robots.txt files of the Tranco top one million websites said about 56 AI user-agent strings, Nov.–Dec. 2024)."];
}
export function bibtex(site) {
  const z = site ? site.zenodo : ZENODO_FALLBACK;
  return `@article{reitinger_robotstxt,
  author  = {Reitinger, Nathan},
  title   = {{robots.txt}},
  journal = {Northwestern Journal of Technology and Intellectual Property},
  note    = {Forthcoming}
}

@misc{reitinger_robotstxt_data,
  author       = {Reitinger, Nathan},
  title        = {{robots.txt}},
  howpublished = {Zenodo},
  year         = {${ZENODO_PUBLISHED.year}},
  month        = ${ZENODO_PUBLISHED.month},
  doi          = {${z.doi}},
  url          = {https://doi.org/${z.doi}},
  note         = {Data on what the robots.txt files of the Tranco top one million websites said about 56 AI user-agent strings, November--December 2024}
}`;
}
export function copyButton(getText, label = "Copy") {
  const b = el("button", { class: "btn small copy-btn", type: "button", text: label });
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(getText());
      b.textContent = "Copied";
    } catch (e) {
      b.textContent = "Copy failed";
    }
    setTimeout(() => { b.textContent = label; }, 1400);
  });
  return b;
}

// A dateline under each page's heading (after its lede, if it has one).
function stampPage() {
  const h1 = document.querySelector("main h1");
  if (!h1) return;
  const after = h1.parentElement.querySelector(":scope > .lede") || h1;
  after.after(el("p", { class: "scan-stamp" },
    el("span", { class: "scan-year", text: SCAN.year }),
    el("span", {}, el("strong", { text: `Data collected ${SCAN.window}` }), ` · ${SCAN.list}`)));
}

async function buildFooter() {
  const site = await loadSite().catch(() => null);
  const repo = site && site.github_repo ? `https://github.com/${site.github_repo}` : null;
  const record = `https://doi.org/${(site ? site.zenodo : ZENODO_FALLBACK).doi}`; // the article's link
  const bib = bibtex(site);
  const footer = el("footer", { class: "site-footer" },
    el("div", { class: "footer-scan" },
      el("span", { class: "scan-year", text: SCAN.year }),
      el("span", {}, `Every number on this site comes from robots.txt files collected ${SCAN.window}, for the sites on the ${SCAN.list}.`)),
    el("div", { class: "footer-inner" },
      el("div", { class: "footer-cite" },
        el("h4", { text: "Cite" }),
        el("div", { class: "cite-list" },
          el("p", {}, el("span", { class: "cite-label", text: "Article · Bluebook" }), ...citeArticle()),
          el("p", {}, el("span", { class: "cite-label", text: "Data · Bluebook" }), ...citeData(site))),
        el("div", { class: "bib-head" }, el("span", { class: "cite-label", text: "BibTeX" }), copyButton(() => bib, "Copy BibTeX")),
        el("pre", { class: "bibtex" }, el("code", { text: bib })),
        el("p", { class: "small" }, "Data © the author, released under ",
          el("a", { href: "https://creativecommons.org/licenses/by/4.0/", text: "CC BY 4.0" }),
          ". Code under the MIT license. Charts drawn with ",
          el("a", { href: "https://www.highcharts.com/", text: "Highcharts" }),
          " (free for non-commercial use). Domain ranks from the ",
          el("a", { href: "https://tranco-list.eu/", text: "Tranco list" }), ".")),
      el("div", {},
        el("h4", { text: "Site" }),
        el("ul", {}, NAV.map(([href, label]) => el("li", {}, el("a", { href, text: label }))))),
      el("div", {},
        el("h4", { text: "Elsewhere" }),
        el("ul", {},
          el("li", {}, el("a", { href: record, text: "Zenodo record" })),
          repo ? el("li", {}, el("a", { href: repo, text: "GitHub repository" })) : null,
          el("li", {}, el("a", { href: "methods.html#validation", text: "Reproduction check" })),
          site ? el("li", { class: "small muted", text: `Site built ${site.built_utc.slice(0, 10)}` }) : null))));
  document.body.append(footer);
}

export function initPage() {
  buildHeader();
  stampPage();
  buildFooter();
}

/* --------------------------------------------------- misc */
export function debounce(fn, ms = 200) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(str)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
// Host part of whatever was typed (URL, domain, with or without scheme), lowercased
// and converted to punycode so "jobbörse.de" matches the list's "xn--jobbrse-d1a.de".
export function normalizeDomain(input) {
  let s = (input || "").trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.split(/[/?#\s]/)[0].replace(/:\d+$/, "").replace(/\.$/, "");
  if (!s) return "";
  try { s = new URL(`http://${s}`).hostname; } catch (e) { /* keep as typed */ }
  return s;
}
// Candidate list keys for a typed domain: as typed, without "www.", then parent
// domains (the list ranks registrable domains, so "news.bbc.co.uk" -> "bbc.co.uk").
export function domainCandidates(input) {
  const d = normalizeDomain(input);
  if (!d) return [];
  const out = [d];
  if (d.startsWith("www.")) out.push(d.slice(4));
  const parts = d.replace(/^www\./, "").split(".");
  for (let i = 1; i < parts.length - 1; i++) out.push(parts.slice(i).join("."));
  return [...new Set(out)];
}
export function showError(container, err) {
  console.error(err);
  container.replaceChildren(el("div", { class: "callout warn" },
    el("strong", { text: "Could not load data. " }),
    "If you opened this file directly from disk, serve the folder over HTTP instead (", el("code", { text: "make serve" }), ")."));
}
