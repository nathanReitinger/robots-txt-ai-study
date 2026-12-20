// Drill-down: a drawer that slides over the page with the sites behind a point
// on a chart (a bin of ranks) or a single site, and what each site's robots.txt
// says about the 56 AI user-agent strings. Opened from Figures 1 and 2, the dot map, the
// top-100 wall and the galaxy.
import {
  el, css, esc, fmtInt, fmtPct, loadUA, fetchJSON, loadStatus, loadExplorer, rowsInRange, rankChunk,
  blocksOf, statusText, stanceBadge, lookupEntry, robotsUrl, waybackUrl, trancheOf, chip, downloadText, toCSV,
  rgbOf, motionOK, SCAN,
} from "./core.js";

const SVGNS = "http://www.w3.org/2000/svg";
const N_RANKS = 1_000_000;

/* ------------------------------------------------------------ shared context */
// The user agents, ordered for barcodes from the most-blocked bot (left) to the
// least, and every exact blocklist with the sites that use it.
const ctxCache = new Map();
export function drillContext(wave = SCAN.year) {
  if (!ctxCache.has(wave)) {
    ctxCache.set(wave, (async () => {
      const [ua, tables] = await Promise.all([loadUA(), fetchJSON(`data/${wave}/tables.json`)]);
      const tot = new Map(tables.totals.map((t) => [t.user_agent, t]));
      const score = (i) => (tot.get(ua.order[i])?.blocked || 0) * 1e6 + (tot.get(ua.order[i])?.permitted || 0);
      const colOrder = ua.order.map((_, i) => i).sort((a, b) => score(b) - score(a));
      const colOf = new Int16Array(ua.order.length);
      colOrder.forEach((u, j) => { colOf[u] = j; });
      return { wave, ua, colOrder, colOf, tot };
    })());
  }
  return ctxCache.get(wave);
}
export const setKey = (idx) => [...idx].sort((a, b) => a - b).join(",");
const groupCache = new Map();
// Map: exact blocked set -> rows of the sites whose robots.txt blocks exactly it.
export async function blockGroups(wave = SCAN.year) {
  if (!groupCache.has(wave)) {
    groupCache.set(wave, loadExplorer(wave).then(({ rows }) => {
      const m = new Map();
      for (const r of rows) {
        if (!r[2].length) continue;
        const k = setKey(r[2]);
        let g = m.get(k);
        if (!g) m.set(k, (g = []));
        g.push(r);
      }
      return m;
    }));
  }
  return groupCache.get(wave);
}

/* ------------------------------------------------------------ marks */
// Visual weight of a site's stance, as the opacity of ink: no robots.txt is
// blank; names no AI bot is a whisper; permit-only is mid-gray; blockers are
// inked more strongly the more strings they block.
export function stAlpha(s) {
  if (s === 0) return 0;
  if (s === 1) return 0.085;
  if (s === 2) return 0.34;
  if (s <= 4) return 0.6;    // blocks 1–2
  if (s <= 11) return 0.8;   // blocks 3–9
  return 1;                  // blocks 10+
}
export const ST_CLASSES = [
  { key: "b10", label: "Blocks 10 or more strings", test: (s) => s >= 12, a: 1 },
  { key: "b3", label: "Blocks 3–9 strings", test: (s) => s >= 5 && s <= 11, a: 0.8 },
  { key: "b1", label: "Blocks 1–2 strings", test: (s) => s === 3 || s === 4, a: 0.6 },
  { key: "p", label: "Permits only", test: (s) => s === 2, a: 0.34 },
  { key: "n", label: "Names no AI bot", test: (s) => s === 1, a: 0.085 },
  { key: "x", label: "No robots.txt", test: (s) => s === 0, a: 0 },
];
export function inkRGB() { return rgbOf(css("--blocked")) || [15, 23, 42]; }
export function cellKey(a, { size = 9 } = {}) {
  const [r, g, b] = inkRGB();
  return el("i", { class: "cell-key", style: a ? { width: `${size}px`, height: `${size}px`, background: `rgba(${r},${g},${b},${a})` } : { width: `${size}px`, height: `${size}px`, boxShadow: "inset 0 0 0 1px var(--border-strong)" } });
}

// A site's rules as a barcode: one cell per AI user-agent string, most-blocked on the left.
// Blocked = a full ink bar; permitted = a short gray bar; not named = nothing.
// Sites with the same blocked and permitted strings have identical barcodes.
export function barcode(b, p, c, { cell = 4, h = 14, titles = true, width = null } = {}) {
  const W = c.colOrder.length * cell;
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("class", "barcode");
  svg.setAttribute("viewBox", `0 0 ${W} ${h}`);
  svg.setAttribute("width", width ?? W);
  svg.setAttribute("height", h);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("role", "img");
  const names = (idx) => idx.map((i) => c.ua.order[i]);
  svg.setAttribute("aria-label", `${b.length ? `Blocks ${names(b).join(", ")}` : "Blocks none"}${p.length ? `; permits ${names(p).join(", ")}` : ""}`);
  let s = `<line class="bc-base" x1="0" y1="${h - 0.5}" x2="${W}" y2="${h - 0.5}" stroke-width="1"/>`;
  const t = (u, what) => (titles ? `<title>${esc(c.ua.order[u])}: ${what}</title>` : "");
  for (const u of p) s += `<rect class="bc-p" x="${c.colOf[u] * cell}" y="${(h * 0.5).toFixed(1)}" width="${cell - 1}" height="${(h * 0.5).toFixed(1)}">${t(u, "permitted")}</rect>`;
  for (const u of b) s += `<rect class="bc-b" x="${c.colOf[u] * cell}" y="0" width="${cell - 1}" height="${h}">${t(u, "blocked")}</rect>`;
  svg.innerHTML = s;
  return svg;
}

/* ------------------------------------------------------------ the drawer */
const CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const D = { panel: null, stack: [], current: null, lastFocus: null };
function ensure() {
  if (D.panel) return;
  D.scrim = el("div", { class: "drawer-scrim", hidden: true, onclick: closeDrawer });
  D.kicker = el("div", { class: "drawer-kicker" });
  D.title = el("h2", { id: "drawer-title" });
  D.sub = el("p", { class: "drawer-sub" });
  D.body = el("div", { class: "drawer-body" });
  D.panel = el("aside", { class: "drawer", role: "dialog", "aria-modal": "true", "aria-labelledby": "drawer-title", tabindex: "-1", hidden: true },
    el("header", { class: "drawer-head" }, el("div", {}, D.kicker, D.title, D.sub),
      el("button", { class: "icon-btn", type: "button", "aria-label": "Close", html: CLOSE, onclick: closeDrawer })),
    D.body);
  document.body.append(D.scrim, D.panel);
  document.addEventListener("keydown", (e) => {
    if (D.panel.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); closeDrawer(); }
    else if (e.key === "Tab") trapFocus(e);
  });
}
function trapFocus(e) {
  const f = [...D.panel.querySelectorAll('a[href], button:not([disabled]), input, select, [tabindex="0"]')].filter((n) => n.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === D.panel)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}
let hideTimer = 0;
function show() {
  clearTimeout(hideTimer);
  if (!D.panel.hidden) {
    // opened again while still sliding out: bring it back instead of letting it hide
    if (!D.panel.classList.contains("open")) {
      if (!D.panel.contains(document.activeElement)) D.lastFocus = document.activeElement;
      D.scrim.classList.add("open");
      D.panel.classList.add("open");
      document.documentElement.style.overflow = "hidden";
    }
    return;
  }
  D.lastFocus = document.activeElement;
  D.scrim.hidden = false;
  D.panel.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => { D.scrim.classList.add("open"); D.panel.classList.add("open"); }));
  document.documentElement.style.overflow = "hidden";
  setTimeout(() => D.panel.focus({ preventScroll: true }), 40);
}
export function closeDrawer() {
  if (!D.panel || D.panel.hidden) return;
  D.scrim.classList.remove("open");
  D.panel.classList.remove("open");
  document.documentElement.style.overflow = "";
  D.stack = [];
  D.current = null;
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!D.panel.classList.contains("open")) { D.scrim.hidden = true; D.panel.hidden = true; } }, motionOK() ? 430 : 0);
  if (D.lastFocus && document.contains(D.lastFocus)) D.lastFocus.focus({ preventScroll: true });
}
// mode: "replace" (a fresh drawer), "push" (keep a way back), "back"
async function view(v, mode = "replace") {
  ensure();
  const wasOpen = !D.panel.hidden;
  if (mode === "push" && D.current) D.stack.push(D.current);
  else if (mode === "replace") D.stack = [];
  D.current = v;
  const head = () => {
    D.kicker.replaceChildren(...(v.kicker || []).filter(Boolean));
    D.title.textContent = v.title || "";
    D.sub.textContent = v.sub || "";
  };
  head();
  D.body.replaceChildren(el("div", { class: "loading", text: "Loading…" }));
  D.body.scrollTop = 0;
  show();
  // the button that led here was just replaced; keep keyboard focus inside the drawer
  if (wasOpen && !D.panel.contains(document.activeElement)) D.panel.focus({ preventScroll: true });
  try {
    const kids = await v.render(v);
    if (D.current !== v) return;
    head();
    const prev = D.stack[D.stack.length - 1];
    D.body.replaceChildren(...(prev ? [el("button", { class: "link-btn back", type: "button", text: `← Back to ${prev.backLabel || prev.title}`,
      onclick: () => view(D.stack.pop(), "back") })] : []), ...kids.filter(Boolean));
  } catch (e) {
    console.error(e);
    if (D.current === v) D.body.replaceChildren(el("p", { class: "muted", text: "Could not load these sites. If you opened the page from disk, serve the folder over HTTP." }));
  }
}
const pushIfOpen = () => (D.panel && !D.panel.hidden && D.current ? "push" : "replace");

/* ------------------------------------------------------------ pieces */
const sec = (title, ...kids) => el("section", { class: "dr-sec" }, el("h3", {}, ...(Array.isArray(title) ? title : [title])), ...kids);
const stat = (v, l, key = null) => el("div", {}, el("div", { class: "v" }, key ? el("i", { class: `key ${key}` }) : null, v), el("div", { class: "l", text: l }));
const siteBtn = (wave, r) => el("button", { type: "button", class: "site-link", text: r[1], title: `Open ${r[1]}`, onclick: () => openSite({ wave, rank: r[0] }) });

function siteRow(wave, r, c) {
  return el("div", { class: "dr-row" },
    el("span", { class: "r-rank", text: `#${fmtInt(r[0])}` }),
    el("span", { class: "r-dom" }, siteBtn(wave, r)),
    barcode(r[2], r[3], c, { cell: 3, h: 12 }),
    el("span", { class: "r-meta" },
      r[2].length ? el("span", { text: `blocks ${r[2].length}` }) : null,
      r[3].length ? el("span", { text: `permits ${r[3].length}` }) : null));
}
function siteList(wave, rows, c, { first = 80 } = {}) {
  const list = el("div", { class: "dr-list" });
  let shown = 0;
  const more = el("button", { class: "btn small", type: "button", style: { marginTop: "10px" } });
  const step = () => {
    const next = rows.slice(shown, shown + (shown ? 400 : first));
    list.append(...next.map((r) => siteRow(wave, r, c)));
    shown += next.length;
    more.hidden = shown >= rows.length;
    more.textContent = `Show ${fmtInt(Math.min(400, rows.length - shown))} more of ${fmtInt(rows.length - shown)}`;
  };
  more.addEventListener("click", step);
  step();
  return el("div", {}, list, more);
}
// Exact sets of strings that two or more of the given rows block (or permit).
// Sets of three or more strings come first, the ones the Findings page reads as
// copied lists; one- and two-string sets can match by coincidence. Rules for the
// other kind (permits, when grouping blocks) may differ within a set.
function groupCards(wave, rows, c, { which = 2, max = 5 } = {}) {
  const m = new Map();
  for (const r of rows) {
    if (!r[which].length) continue;
    const k = setKey(r[which]);
    let g = m.get(k);
    if (!g) m.set(k, (g = { idx: r[which], rows: [] }));
    g.rows.push(r);
  }
  const gs = [...m.values()].filter((g) => g.rows.length > 1)
    .sort((a, b) => (b.idx.length >= 3) - (a.idx.length >= 3) || b.rows.length - a.rows.length || b.idx.length - a.idx.length).slice(0, max);
  const verb = which === 2 ? "block" : "permit";
  return gs.map((g) => {
    const names = g.idx.map((i) => c.ua.order[i]).sort((a, b) => c.colOf[c.ua.order.indexOf(a)] - c.colOf[c.ua.order.indexOf(b)]);
    return el("div", { class: "dr-group" },
      el("div", { class: "g-head" }, el("span", {}, el("b", { text: fmtInt(g.rows.length) }), ` sites ${verb} exactly the same ${g.idx.length} string${g.idx.length === 1 ? "" : "s"}`)),
      barcode(which === 2 ? g.idx : [], which === 3 ? g.idx : [], c, { cell: 5, h: 16 }),
      el("div", { class: "g-bots", text: names.length > 14 ? `${names.slice(0, 14).join(", ")} +${names.length - 14} more` : names.join(", ") }),
      el("div", { class: "g-ex" }, "e.g. ", ...g.rows.slice(0, 5).flatMap((r, i) => [i ? ", " : "", siteBtn(wave, r)])));
  });
}

// Every rank of a bin as a grid of cells, shaded like the dot map. Hover for the
// domain; click to open the site.
function binStrip(wave, st, lo, hi) {
  const n = hi - lo + 1;
  const cols = n <= 1000 ? 40 : 100;
  const rows = Math.ceil(n / cols);
  const wrap = el("div", { class: "dr-strip" });
  const cv = el("canvas", { role: "img", "aria-label": `The ${fmtInt(n)} sites ranked ${fmtInt(lo)} to ${fmtInt(hi)}, one cell each, shaded by what their robots.txt says about AI bots.` });
  const readout = el("div", { class: "dr-readout", text: "Hover a cell to see the site; click to open it." });
  wrap.append(cv);
  let cell = 10, hover = -1;
  const paint = () => {
    const cssW = wrap.clientWidth || 520;
    cell = Math.max(3, Math.floor(cssW / cols));
    const dpr = window.devicePixelRatio || 1;
    cv.width = cols * cell * dpr;
    cv.height = rows * cell * dpr;
    cv.style.width = `${cols * cell}px`;
    cv.style.height = `${rows * cell}px`;
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [r, gg, b] = inkRGB();
    const gap = cell >= 8 ? 1.5 : cell >= 5 ? 1 : 0.6;
    for (let i = 0; i < n; i++) {
      const s = st[lo - 1 + i];
      const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
      if (s === 0) {
        g.strokeStyle = `rgba(${r},${gg},${b},0.12)`;
        g.lineWidth = 0.75;
        if (cell >= 6) g.strokeRect(x + gap / 2 + 0.4, y + gap / 2 + 0.4, cell - gap - 0.8, cell - gap - 0.8);
        continue;
      }
      g.fillStyle = `rgba(${r},${gg},${b},${stAlpha(s)})`;
      g.fillRect(x + gap / 2, y + gap / 2, cell - gap, cell - gap);
    }
    if (hover >= 0) {
      g.strokeStyle = css("--accent-a") || "#0d9488";
      g.lineWidth = 1.5;
      g.strokeRect((hover % cols) * cell, Math.floor(hover / cols) * cell, cell, cell);
    }
  };
  const at = (e) => {
    const rc = cv.getBoundingClientRect();
    const i = Math.floor((e.clientY - rc.top) / cell) * cols + Math.floor((e.clientX - rc.left) / cell);
    return i >= 0 && i < n ? i : -1;
  };
  let seq = 0;
  cv.addEventListener("mousemove", async (e) => {
    const i = at(e);
    if (i === hover) return;
    hover = i;
    paint();
    if (i < 0) return;
    const rank = lo + i, my = ++seq;
    const dom = await rankChunk(wave, rank).then((c) => c.d[rank - c.start]);
    if (my !== seq) return;
    readout.replaceChildren(el("b", { text: dom }), ` · #${fmtInt(rank)} · ${statusText(st[rank - 1])}`);
  });
  cv.addEventListener("mouseleave", () => { hover = -1; paint(); });
  cv.addEventListener("click", (e) => { const i = at(e); if (i >= 0) openSite({ wave, rank: lo + i }); });
  requestAnimationFrame(paint);
  const legend = el("div", { class: "dr-legend" }, ST_CLASSES.map((k) => el("span", {}, cellKey(k.a), k.label)));
  return [wrap, readout, legend];
}

/* ------------------------------------------------------------ a bin of ranks */
// start: first rank - 1 (as in the figures' bins); width: 1,000 or 10,000.
// With ua, only sites that block (status "b") or permit ("p") that bot are listed.
export function openBin({ wave = SCAN.year, start, width, ua = null, status = "b" }) {
  const lo = Math.max(1, start + 1), hi = Math.min(start + width, N_RANKS);
  const verb = status === "b" ? "block" : "permit";
  view({
    kicker: [el("span", { text: `${fmtInt(width)}-rank bin` }), ua ? el("span", { class: "chip blocked", text: ua }) : null, el("span", { text: `${SCAN.year} scan` })],
    title: `Ranks ${fmtInt(lo)}–${fmtInt(hi)}`,
    sub: ua ? `The sites in this bin whose robots.txt files ${verb} ${ua}.` : `What the robots.txt files retrieved for these ${fmtInt(hi - lo + 1)} sites say about the 56 AI user-agent strings.`,
    backLabel: `ranks ${fmtInt(lo)}–${fmtInt(hi)}`,
    render: () => renderBin({ wave, lo, hi, ua, status }),
  }, pushIfOpen());
}
async function renderBin({ wave, lo, hi, ua, status }) {
  const [c, st, ex] = await Promise.all([drillContext(wave), loadStatus(wave), loadExplorer(wave)]);
  const n = hi - lo + 1;
  let nofile = 0, none = 0, permitOnly = 0, block = 0;
  for (let r = lo; r <= hi; r++) {
    const s = st[r - 1];
    if (s === 0) nofile++; else if (s === 1) none++; else if (s === 2) permitOnly++; else block++;
  }
  const files = n - nofile;
  const named = rowsInRange(ex.rows, lo, hi);
  const uaIdx = ua ? c.ua.order.indexOf(ua) : -1;
  const which = status === "b" ? 2 : 3;
  const rows = uaIdx >= 0 ? named.filter((r) => r[which].includes(uaIdx)) : named;
  const verb = status === "b" ? "block" : "permit";
  const out = [];
  out.push(sec("In this bin", el("div", { class: "dr-stats" },
    stat(fmtInt(files), `robots.txt files, of ${fmtInt(n)} sites`),
    ua ? stat(fmtInt(rows.length), `${verb} ${ua} · ${fmtPct(files ? rows.length / files : 0)} of files`, status === "b" ? "blocked" : "permitted")
      : stat(fmtInt(block), `block ≥1 AI bot · ${fmtPct(files ? block / files : 0)}`, "blocked"),
    ua ? stat(fmtInt(block), `block ≥1 AI bot · ${fmtPct(files ? block / files : 0)}`)
      : stat(fmtInt(permitOnly), `permit only · ${fmtPct(files ? permitOnly / files : 0)}`, "permitted"),
    stat(fmtInt(none), `name no AI bot · ${fmtPct(files ? none / files : 0)}`, "silent"))));
  out.push(sec(["Every site in the bin", el("span", { class: "small", text: "rank order, left to right" })], ...binStrip(wave, st, lo, hi)));
  const gWhich = ua ? which : 2;
  const groups = groupCards(wave, ua ? rows : named, c, { which: gWhich });
  if (groups.length) {
    out.push(sec(gWhich === 2
      ? ["Shared blocklists", el("span", { class: "small", text: "sites here that block exactly the same strings (what they permit may differ)" })]
      : ["Shared permit lists", el("span", { class: "small", text: "sites here that permit exactly the same strings (what they block may differ)" })], ...groups));
  }
  const listTitle = ua ? `Sites that ${verb} ${ua}` : "Sites that name an AI bot";
  out.push(sec([listTitle, el("span", { class: "small", text: `${fmtInt(rows.length)} · barcode: one cell per string, most-blocked on the left` })],
    rows.length ? siteList(wave, rows, c) : el("p", { class: "muted", text: "None in this bin." })));
  const csvBtn = el("button", { class: "btn small", type: "button", text: `Download all ${fmtInt(n)} sites (CSV)` });
  csvBtn.addEventListener("click", async () => {
    csvBtn.disabled = true;
    const chunks = new Map();
    for (let r = lo; r <= hi; r += 10000 - ((r - 1) % 10000)) chunks.set(Math.floor((r - 1) / 10000), await rankChunk(wave, r));
    const byRank = ex.byRank;
    const names = (idx) => idx.map((i) => c.ua.order[i]).join("|");
    const lines = [];
    for (let r = lo; r <= hi; r++) {
      const ch = chunks.get(Math.floor((r - 1) / 10000));
      const row = byRank.get(r);
      const s = st[r - 1];
      lines.push([r, ch.d[r - ch.start], s === 0 ? "no" : "yes", blocksOf(s), row ? names(row[2]) : "", row ? names(row[3]) : ""]);
    }
    downloadText(`ranks_${lo}-${hi}_${wave}.csv`, toCSV(["rank", "domain", "robots_txt_retrieved", "n_blocked", "blocked", "permitted"], lines));
    csvBtn.disabled = false;
  });
  out.push(el("div", { class: "dr-links" }, csvBtn,
    el("a", { class: "btn small", href: "explore.html#browse", text: "Browse all sites that name a bot" })));
  return out;
}

/* ------------------------------------------------------------ one site */
export function openSite({ wave = SCAN.year, rank }) {
  view({
    kicker: [el("span", { text: `Rank #${fmtInt(rank)}` }), el("span", { text: `${SCAN.year} scan` })],
    title: "…",
    sub: "",
    render: (v) => renderSite(wave, rank, v),
  }, pushIfOpen());
}
async function renderSite(wave, rank, v) {
  const [c, st, ex, chunk, groups] = await Promise.all([drillContext(wave), loadStatus(wave), loadExplorer(wave), rankChunk(wave, rank), blockGroups(wave)]);
  const domain = chunk.d[rank - chunk.start];
  const s = st[rank - 1];
  const row = ex.byRank.get(rank);
  const b = row ? row[2] : [], p = row ? row[3] : [];
  v.title = domain;
  v.sub = `Tranche ${trancheOf(rank)} · ${statusText(s)}`;
  v.backLabel = domain;
  const entry = await lookupEntry(wave, domain).catch(() => null);
  const url = entry && entry.length >= 2 ? robotsUrl(domain, entry[1]) : null;
  const ts = "20241201";
  const out = [];
  out.push(sec("What its robots.txt says", el("div", { class: "dr-site-code" },
    stanceBadge(s >= 3 ? 3 : s, statusText(s, true)),
    (b.length || p.length) ? barcode(b, p, c, { cell: 7, h: 26 }) : null),
  (b.length || p.length) ? el("p", { class: "small muted", style: { margin: "8px 0 0" }, text: "One cell per AI user-agent string, the most-blocked on the left. Tall ink bar = blocked; short gray bar = permitted." })
    : el("p", { class: "small muted", style: { margin: "8px 0 0" } }, s === 0
      ? "The site returned no robots.txt file when it was visited."
      : "The file names none of the 56 AI user-agent strings. Rules written for every crawler (User-agent: *) still apply to AI bots, but the study counts only rules that name them.")));
  if (b.length) out.push(sec(`Blocks ${b.length}`, el("div", { class: "chips" }, b.map((i) => c.ua.order[i]).sort((x, y) => c.colOf[c.ua.order.indexOf(x)] - c.colOf[c.ua.order.indexOf(y)]).map((n) => chip(n, "blocked")))));
  if (p.length) out.push(sec(`Permits ${p.length}`, el("div", { class: "chips" }, p.map((i) => c.ua.order[i]).map((n) => chip(n, "permitted")))));
  out.push(sec("Read the file", el("div", { class: "dr-links" },
    url ? el("a", { class: "btn small", href: waybackUrl(url, ts), target: "_blank", rel: "noopener nofollow", text: "Archived copy from the scan ↗" }) : null,
    url ? el("a", { class: "btn small", href: url, target: "_blank", rel: "noopener nofollow", text: "Live robots.txt ↗" }) : null,
    el("a", { class: "btn small", href: `explore.html?q=${encodeURIComponent(domain)}#lookup`, text: "Open in Explore",
      // already on that page: only the fragment differs, so nothing would reload; close the drawer instead
      onclick: (e) => { const u = new URL(e.currentTarget.href); if (u.pathname === location.pathname && u.search === location.search) closeDrawer(); } })),
  url ? el("p", { class: "small muted", style: { margin: "8px 0 0" } }, "Recorded file: ", el("span", { class: "mono", text: url })) : null));
  if (b.length) {
    const same = groups.get(setKey(b)) || [];
    const others = same.filter((r) => r[0] !== rank);
    const rail = rankRail(same, rank);
    out.push(sec(["Same exact blocklist", el("span", { class: "small", text: `${fmtInt(same.length)} site${same.length === 1 ? "" : "s"} in all` })],
      el("p", { class: "small", style: { margin: "0 0 8px" } }, others.length
        ? `${fmtInt(others.length)} other site${others.length === 1 ? " blocks" : "s block"} exactly ${b.length === 1 ? "this string" : `these ${b.length} strings`} and no others. Where they sit in the ranking:`
        : "No other site on the list blocks exactly this set of strings."),
      others.length ? rail : null,
      others.length ? el("div", { style: { marginTop: "24px" } }, siteList(wave, others, c, { first: 12 })) : null));
  }
  return out;
}
// Ticks along ranks 1 to 1,000,000 for a set of sites; the chosen one taller.
function rankRail(rows, rank) {
  const wrap = el("div", { class: "rank-rail" });
  const cv = el("canvas", { role: "img", "aria-label": `Ranks of the ${rows.length} sites with this exact blocklist, on a scale from 1 to 1,000,000.` });
  wrap.append(cv, el("span", { class: "rr-l", text: "rank 1" }), el("span", { class: "rr-r", text: "1M" }));
  requestAnimationFrame(() => {
    const w = wrap.clientWidth || 500, h = 30, dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr; cv.height = h * dpr;
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [r, gg, b] = inkRGB();
    g.fillStyle = `rgba(${r},${gg},${b},0.16)`;
    g.fillRect(0, h - 1, w, 1);
    g.fillStyle = `rgba(${r},${gg},${b},${rows.length > 400 ? 0.25 : 0.5})`;
    for (const x of rows) if (x[0] !== rank) g.fillRect(Math.min(w - 1, ((x[0] - 1) / (N_RANKS - 1)) * w), h - 16, 1, 15);
    const cx = ((rank - 1) / (N_RANKS - 1)) * w;
    g.fillStyle = css("--accent-a") || "#0d9488";
    g.fillRect(Math.min(w - 2, cx - 0.5), 2, 2, h - 3);
    g.beginPath(); g.arc(Math.min(w - 3, Math.max(3, cx + 0.5)), 4, 3, 0, Math.PI * 2); g.fill();
  });
  return wrap;
}
