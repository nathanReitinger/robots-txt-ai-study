// Shared utilities for every page: theme, header/footer, data loading,
// formatting, Highcharts base theme, table views, CSV export, wave state.

const NAV = [
  ["index.html", "Overview"],
  ["figures.html", "Paper figures"],
  ["explore.html", "Explore"],
  ["findings.html", "Findings"],
  ["data.html", "Data"],
  ["methods.html", "Methods"],
];

/* ------------------------------------------------------------------ DOM */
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
// Register a render function under a key (replacing any earlier one for that key)
// and run it; every registered function is re-run when the theme changes, so
// charts pick up the new CSS colors.
export function registerRender(key, fn) {
  charts.set(key, fn);
  fn();
  return fn;
}
function rerenderAll() {
  for (const fn of charts.values()) {
    try { fn(); } catch (e) { console.error(e); }
  }
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (!localStorage.getItem("theme")) rerenderAll();
});

export const idColors = () => [1, 2, 3, 4, 5, 6].map((i) => css(`--id-${i}`));

/* ---------------------------------------------------- Highcharts base */
export function hcBase(extra = {}) {
  const ink = css("--ink"), ink2 = css("--ink-2"), grid = css("--grid"), axis = css("--axis");
  const surface = css("--surface");
  const base = {
    chart: {
      backgroundColor: "transparent",
      style: { fontFamily: css("--font") || "system-ui, sans-serif" },
      spacing: [10, 6, 10, 2],
      animation: false,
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
        animation: false,
        states: { inactive: { opacity: 0.35 } },
      },
      // markers off for lines only: heatmap cells are drawn as markers
      line: { lineWidth: 2, linecap: "round", marker: { enabled: false, radius: 4, lineColor: surface, lineWidth: 2 } },
      column: { borderWidth: 0, borderRadius: { radius: 4, where: "end" }, pointPadding: 0.08, groupPadding: 0.12, maxPointWidth: 24 },
      bar: { borderWidth: 0, borderRadius: { radius: 4, where: "end" }, pointPadding: 0.08, groupPadding: 0.1, maxPointWidth: 24 },
      scatter: { marker: { enabled: true, radius: 5, symbol: "circle" } },
    },
    accessibility: { enabled: true },
    lang: { thousandsSep: "," },
  };
  return Highcharts.merge(base, extra);
}

export function renderChart(container, options) {
  if (container._hc) {
    try { container._hc.destroy(); } catch (e) { /* ignore */ }
  }
  container._hc = Highcharts.chart(container, hcBase(options));
  return container._hc;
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
export function downloadPNG(container, filename) {
  const chart = container._hc;
  if (!chart) return;
  chart.exportChartLocal({ type: "image/png", filename, scale: 2,
    chartOptions: { chart: { backgroundColor: css("--surface") } } });
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
export function swatch(color, kind = "") {
  return `<span class="key ${kind}" style="background:${color}"></span>`;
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
  const head = el("header", {}, el("div", {}, el("h3", { text: title }), subEl), tools);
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
    panes.forEach((p, i) => downloadPNG(p.chart, `${id || "chart"}${panes.length > 1 ? "-" + (p.key || i + 1) : ""}`));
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

/* --------------------------------------------------- header / footer */
const SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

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
      el("a", { class: "brand", href: "index.html" },
        el("span", { class: "brand-mark", text: "robots.txt" }),
        el("span", { class: "brand-text", text: "× AI bots" })),
      nav, themeBtn));
  document.body.prepend(el("a", { class: "skip-link", href: "#main", text: "Skip to content" }), header);
  // On narrow screens the nav scrolls sideways: bring the current page's link into view.
  requestAnimationFrame(() => {
    const cur = nav.querySelector('[aria-current="page"]');
    if (cur && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = cur.offsetLeft - nav.offsetLeft - 12;
  });
}

async function buildFooter() {
  const site = await loadSite().catch(() => null);
  const repo = site && site.github_repo ? `https://github.com/${site.github_repo}` : null;
  const doi = site ? site.zenodo.concept_doi : "10.5281/zenodo.24837355";
  const footer = el("footer", { class: "site-footer" },
    el("div", { class: "footer-inner" },
      el("div", {},
        el("h4", { text: "Cite" }),
        el("p", {}, "Reitinger, N. ", el("em", { text: "robots.txt" }),
          ". Northwestern Journal of Technology and Intellectual Property. Data: ",
          el("a", { href: `https://doi.org/${doi}`, text: `doi:${doi}` }), "."),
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
          el("li", {}, el("a", { href: site ? site.zenodo.record : "https://zenodo.org/records/24838189", text: "Zenodo record" })),
          repo ? el("li", {}, el("a", { href: repo, text: "GitHub repository" })) : null,
          el("li", {}, el("a", { href: "methods.html#validation", text: "Reproduction check" })),
          site ? el("li", { class: "small muted", text: `Built ${site.built_utc.slice(0, 10)}` }) : null))));
  document.body.append(footer);
}

export function initPage() {
  buildHeader();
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
