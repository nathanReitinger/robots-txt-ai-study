// Canvas showpieces, in ink only: the million-site dot map, the top-100 wall and
// the galaxy of blocking sites. Each draws itself in when it scrolls into view,
// reads out a site on hover, and opens the drill-down drawer on click.
import {
  el, css, fmtInt, fmtPct, SCAN, fetchJSON, loadStatus, rankChunk, domainAt, loadExplorer, statusText, stanceBadge,
  whenVisible, motionOK, onThemeChange, currentTheme, downloadText, toCSV, easeOut, fnv1a, segmented,
} from "./core.js";
import { openBin, openSite, stAlpha, ST_CLASSES, inkRGB, cellKey, barcode, drillContext, setKey } from "./drill.js";

const N = 1_000_000, ROWS = 1000;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const btn = (text, title) => el("button", { class: "btn small", type: "button", text, title });
const rgba = ([r, g, b], a) => `rgba(${r},${g},${b},${a})`;

function vizHeader(title, subtitle, tools = []) {
  return el("header", {},
    el("div", {},
      el("div", { class: "card-title" }, el("h3", { text: title }),
        el("span", { class: "year-tag", title: `Data collected ${SCAN.window}`, text: `${SCAN.year} scan` })),
      subtitle ? el("p", { class: "subtitle", text: subtitle }) : null),
    el("div", { class: "tools" }, ...tools));
}
// A PNG with the title above and the scan dates below, like the charts' exports.
// legend: [{ label, a }] ink swatches drawn in a row under the title, so the image
// still explains its shading once it leaves the page
function savePNG(filename, title, w, h, paint, { legend = null } = {}) {
  const pad = 28, top = legend ? 84 : 58, bottom = 42, s = 2;
  const cv = document.createElement("canvas");
  cv.width = (w + 2 * pad) * s;
  cv.height = (h + top + bottom) * s;
  const g = cv.getContext("2d");
  g.scale(s, s);
  g.fillStyle = css("--surface");
  g.fillRect(0, 0, w + 2 * pad, h + top + bottom);
  g.fillStyle = css("--ink");
  g.font = `600 16px ${css("--font")}`;
  g.fillText(title, pad, 34);
  if (legend) {
    const ink = inkRGB();
    g.font = `12px ${css("--font")}`;
    let x = pad;
    for (const k of legend) {
      if (k.a) { g.fillStyle = rgba(ink, k.a); g.fillRect(x, 50, 10, 10); }
      else { g.strokeStyle = css("--border-strong"); g.lineWidth = 1; g.strokeRect(x + 0.5, 50.5, 9, 9); }
      g.fillStyle = css("--ink-2");
      g.fillText(k.label, x + 15, 59);
      x += 15 + g.measureText(k.label).width + 18;
    }
  }
  g.save();
  g.translate(pad, top);
  paint(g, w, h);
  g.restore();
  g.fillStyle = css("--ink-2");
  g.font = `11px ${css("--font")}`;
  g.fillText(`robots.txt · data collected ${SCAN.short} · ${SCAN.list}`, pad, top + h + 28);
  cv.toBlob((b) => {
    const a = el("a", { href: URL.createObjectURL(b), download: `${filename}.png` });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  });
}
const classOf = (s) => (s >= 12 ? 0 : s >= 5 ? 1 : s >= 3 ? 2 : s === 2 ? 3 : s === 1 ? 4 : 5);

/* =====================================================================
   One million websites, one dot each
   ===================================================================== */
// Two views of the same million dots, 1,000 ranks to a row: in rank order (a
// star field), or sorted within each row from the site that blocks the most
// strings to the sites with no robots.txt, which turns every row into a bar made
// of its own sites. On first view the map scans in by rank, then sorts itself.
export async function dotMap(host, { wave = SCAN.year } = {}) {
  const bCSV = btn("CSV", "Download the counts for every row"), bPNG = btn("PNG", "Download the map as an image");
  const seg = el("div");
  const plot = el("div", { class: "dm-plot" });
  const base = el("canvas", { "aria-hidden": "true" });
  const over = el("canvas", {
    class: "dm-over", tabindex: "0", role: "application", "aria-roledescription": "dot map",
    "aria-label": "Map of the Tranco top million: one dot per website, 1,000 ranks to a row, shaded by what its robots.txt says about AI bots. Arrow keys move between rows; Enter opens a row.",
  });
  plot.append(base, over);
  const axis = el("div", { class: "dm-axis", "aria-hidden": "true" },
    [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].map((r) => el("span", { style: { top: `${r / 10}%` }, text: r === 0 ? "1" : r === 1000 ? "1M" : `${r}K` })));
  const profCv = el("canvas");
  const prof = el("div", { class: "dm-prof", "aria-hidden": "true" }, profCv,
    el("div", { class: "dm-prof-scale" }, el("span", { text: "0" }), el("span", { text: "25%" })));
  const xlab = el("div", { class: "dm-xlabels", "aria-hidden": "true" });
  const under = el("p", { class: "dm-caption-under" });
  const legend = el("div", { class: "dm-legend" });
  const readout = el("div", { class: "dm-readout", "aria-live": "polite" });
  const card = el("section", { class: "chart-card viz-card", id: "dot-map" },
    vizHeader("One million websites, one dot each",
      "Every site on the Tranco list, 1,000 ranks to a row from the most popular at the top. Ink shows what its robots.txt said about the 56 AI user-agent strings: the stronger the ink, the more of them it blocks.",
      [bCSV, bPNG]),
    el("div", { class: "chart-controls" }, el("div", { class: "control" }, el("span", { text: "Within each row" }), seg),
      el("span", { class: "fig-hint", text: "Hover to read any site; click to open its row of 1,000 sites." })),
    el("div", { class: "dotmap" },
      el("div", {}, el("div", { class: "dm-frame" }, axis, el("div", { class: "dm-col" }, plot, xlab), prof), under),
      el("div", { class: "dm-side" }, el("div", {}, el("h4", { text: "Each dot is one website" }), legend), readout)));
  host.replaceChildren(card);

  const [st, fd] = await Promise.all([loadStatus(wave), fetchJSON(`data/${wave}/findings.json`).catch(() => null)]);
  const spike = fd && fd.spike && fd.spike.found ? fd.spike.template : null;
  const rowFiles = new Uint16Array(ROWS), rowBlock = new Uint16Array(ROWS);
  const counts = new Array(ST_CLASSES.length).fill(0);
  for (let i = 0; i < N; i++) {
    const s = st[i], row = (i / 1000) | 0;
    if (s) rowFiles[row]++;
    if (s >= 3) rowBlock[row]++;
    counts[classOf(s)]++;
  }
  const share = Float32Array.from(rowBlock, (b, i) => (rowFiles[i] ? b / rowFiles[i] : 0));
  const SHARE_MAX = 0.25;
  // perm[row * 1000 + j] = offset in the row of the j-th dot of the sorted view
  // (most strings blocked first; ties keep rank order).
  const perm = new Uint16Array(N);
  {
    const cnt = new Uint32Array(256);
    for (let row = 0; row < ROWS; row++) {
      const o = row * 1000;
      cnt.fill(0);
      for (let j = 0; j < 1000; j++) cnt[st[o + j]]++;
      let acc = 0;
      for (let v = 255; v >= 0; v--) { const c = cnt[v]; cnt[v] = acc; acc += c; }
      for (let j = 0; j < 1000; j++) perm[o + cnt[st[o + j]]++] = j;
    }
  }

  const paintLegend = () => legend.replaceChildren(...ST_CLASSES.map((k, i) =>
    el("div", {}, cellKey(k.a, { size: 12 }), el("span", { text: k.label }), el("span", { class: "num", text: fmtInt(counts[i]) }))));
  const srcRank = document.createElement("canvas"), srcSorted = document.createElement("canvas");
  srcRank.mode = "rank"; srcSorted.mode = "sorted";
  for (const c of [srcRank, srcSorted]) { c.width = 1000; c.height = ROWS; }
  const paintSources = () => {
    const [r, g, b] = inkRGB();
    const lut = new Uint8Array(256);
    for (let s = 0; s < 256; s++) lut[s] = Math.round(stAlpha(s) * 255);
    for (const c of [srcRank, srcSorted]) {
      const g2 = c.getContext("2d");
      const img = g2.createImageData(1000, ROWS);
      const d = img.data;
      const sorted = c === srcSorted;
      for (let i = 0; i < N; i++) {
        const s = sorted ? st[i - (i % 1000) + perm[i]] : st[i];
        const o = i << 2;
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = lut[s];
      }
      g2.putImageData(img, 0, 0);
    }
  };

  // what is on screen: rows [0, split) from `top`, rows [split, shown) from `bottom`
  const V = { top: srcRank, bottom: null, split: 0, shown: 0, scanning: false };
  let mode = "rank", dpr = 1, size = 0, cur = null, run = 0;
  const modeAt = (row) => (row < V.split || !V.bottom ? V.top.mode : V.bottom.mode);
  const rankAt = (row, col) => row * 1000 + (modeAt(row) === "sorted" ? perm[row * 1000 + col] : col) + 1;
  const layout = () => {
    dpr = window.devicePixelRatio || 1;
    size = Math.max(1, Math.round(plot.clientWidth * dpr));
    for (const c of [base, over]) { c.width = size; c.height = size; }
    profCv.width = Math.max(1, Math.round(prof.clientWidth * dpr));
    profCv.height = size;
  };
  const drawProfile = () => {
    const g = profCv.getContext("2d"), W = profCv.width, H = profCv.height;
    g.clearRect(0, 0, W, H);
    const ink = inkRGB();
    const usable = W - 2 * dpr;
    g.fillStyle = rgba(ink, 0.08);
    g.fillRect(0, 0, dpr, H);
    g.fillStyle = rgba(ink, 0.72);
    for (let i = 0; i < V.shown; i++) {
      const y0 = Math.floor((i / ROWS) * H), y1 = Math.floor(((i + 1) / ROWS) * H);
      g.fillRect(dpr, y0, (Math.min(share[i], SHARE_MAX) / SHARE_MAX) * usable, Math.max(1, y1 - y0));
    }
    if (spike && V.shown >= ROWS) {
      const a = Math.floor((spike.rank_min - 1) / 1000), b = Math.floor((spike.rank_max - 1) / 1000);
      const ya = (a / ROWS) * H, yb = ((b + 1) / ROWS) * H, x = W - 3 * dpr;
      g.strokeStyle = rgba(ink, 0.55);
      g.lineWidth = dpr;
      g.beginPath();
      g.moveTo(x - 4 * dpr, ya); g.lineTo(x, ya); g.lineTo(x, yb); g.lineTo(x - 4 * dpr, yb);
      g.stroke();
      g.fillStyle = css("--ink-2");
      g.font = `${10 * dpr}px ${css("--mono")}`;
      g.textAlign = "right";
      // only where the word clears the spike's own bars; on a narrow (phone) column it
      // would sit on them, and the bracket and caption say it anyway
      let peak = 0;
      for (let i = a; i <= b; i++) peak = Math.max(peak, Math.min(share[i], SHARE_MAX));
      const barEnd = dpr + (peak / SHARE_MAX) * usable;
      if (x - 6 * dpr - g.measureText("spike").width >= barEnd + 3 * dpr) g.fillText("spike", x - 6 * dpr, (ya + yb) / 2 + 3.5 * dpr);
    }
    if (cur) {
      const y0 = Math.floor((cur.row / ROWS) * H);
      g.fillStyle = css("--accent-a") || "#0d9488";
      g.fillRect(dpr, y0 - dpr, Math.max(3 * dpr, (Math.min(share[cur.row], SHARE_MAX) / SHARE_MAX) * usable), Math.max(2 * dpr, H / ROWS + 2 * dpr));
    }
  };
  const drawBase = () => {
    const g = base.getContext("2d");
    g.clearRect(0, 0, size, size);
    g.imageSmoothingEnabled = size < 2000;
    g.imageSmoothingQuality = "high";
    const px = (rows) => (rows / ROWS) * size;
    const split = Math.min(V.split, V.shown);
    if (split > 0) g.drawImage(V.top, 0, 0, 1000, split, 0, 0, size, px(split));
    if (V.bottom && V.shown > split) g.drawImage(V.bottom, 0, split, 1000, V.shown - split, 0, px(split), size, px(V.shown - split));
    if (V.scanning && split > 0 && split < ROWS) { // the scan line
      const ink = inkRGB(), h = px(split), band = 28 * dpr;
      const grad = g.createLinearGradient(0, h - band, 0, h);
      grad.addColorStop(0, rgba(ink, 0));
      grad.addColorStop(1, rgba(ink, 0.18));
      g.fillStyle = grad;
      g.fillRect(0, h - band, size, band);
      g.fillStyle = css("--accent-a") || "#0d9488";
      g.fillRect(0, h - dpr, size, Math.max(1, dpr));
    }
    drawProfile();
  };
  const drawOver = () => {
    const g = over.getContext("2d");
    g.clearRect(0, 0, size, size);
    if (!cur) return;
    const s = size / ROWS, ink = inkRGB();
    const y = cur.row * s;
    g.fillStyle = rgba(ink, 0.06);
    g.fillRect(0, y - 3 * dpr, size, s + 6 * dpr);
    g.strokeStyle = rgba(ink, 0.5);
    g.lineWidth = dpr;
    g.strokeRect(dpr / 2, y - 3 * dpr, size - dpr, s + 6 * dpr);
    g.strokeStyle = css("--accent-a") || "#0d9488";
    g.lineWidth = 1.75 * dpr;
    g.beginPath();
    g.arc(cur.col * s + s / 2, y + s / 2, 6 * dpr, 0, Math.PI * 2);
    g.stroke();
  };
  const totalShare = (k) => counts.slice(...k).reduce((a, b) => a + b, 0) / N;
  const setLabels = () => {
    const sorted = mode === "sorted";
    xlab.hidden = !sorted;
    under.textContent = sorted
      ? "Each row is one 1,000-rank bin of Figure 1, its sites sorted from the most strings blocked (left) to no robots.txt (right), so the edge of the strong ink traces how many block. Bars on the right: share of the row's robots.txt files that block at least one AI bot."
      : "Each row is one 1,000-rank bin of Figure 1, its sites in rank order from left to right. Bars on the right: share of the row's robots.txt files that block at least one AI bot.";
    if (sorted) {
      const blockEnd = totalShare([0, 3]), permitEnd = blockEnd + totalShare([3, 4]), noneEnd = permitEnd + totalShare([4, 5]);
      const place = (short) => xlab.replaceChildren(
        el("span", { style: { left: "0" }, text: short ? "← blocks" : "← blocks, then permits only" }),
        el("span", { style: { left: `${(100 * (permitEnd + noneEnd)) / 2}%`, transform: "translateX(-50%)" }, text: short ? "names none" : "names no AI bot" }),
        el("span", { style: { right: "0" }, text: short ? "no file" : "no robots.txt" }));
      // the long wording where it fits; on a narrow plot it would run together
      place(false);
      const [a, b, c] = [...xlab.children].map((n) => n.getBoundingClientRect());
      if (a.right + 8 > b.left || b.right + 8 > c.left) place(true);
    }
  };
  const idle = () => readout.replaceChildren(
    el("div", { class: "t-dom", text: "Hover the map" }),
    el("div", { class: "t-sub", text: "Read off any site; click to open its row of 1,000 sites, with what the robots.txt files retrieved for them say." }),
    spike ? el("div", { class: "t-bin", text: `Near rank ${Math.round(spike.rank_median / 10000) * 10}K, ${fmtInt(spike.sites)} look-alike sites, ${fmtPct(spike.top_tld_share, 1)} of them .${spike.top_tld}, share one ${spike.n_user_agents}-string blocklist: the bump in the ink's edge and the spike in the bars.` }) : null);
  let seq = 0;
  const updateReadout = async () => {
    if (!cur) { idle(); return; }
    const rank = rankAt(cur.row, cur.col), s = st[rank - 1], my = ++seq;
    const files = rowFiles[cur.row], bl = rowBlock[cur.row];
    const dom = el("div", { class: "t-dom", text: "…" });
    readout.replaceChildren(
      el("div", { class: "t-rank", text: `#${fmtInt(rank)}` }), dom,
      el("div", { style: { marginTop: "6px" } }, stanceBadge(s >= 3 ? 3 : s, statusText(s, true))),
      el("div", { class: "t-bin" },
        el("div", {}, el("strong", { text: `Ranks ${fmtInt(cur.row * 1000 + 1)}–${fmtInt(cur.row * 1000 + 1000)}` })),
        `${fmtInt(bl)} of ${fmtInt(files)} files block an AI bot (${fmtPct(files ? bl / files : 0)})`,
        el("div", { class: "t-hint", text: "Click to open this row" })));
    const d = await domainAt(wave, rank);
    if (my === seq) dom.textContent = d;
  };
  const setCursor = (row, col, force = false) => {
    if (!force && cur && cur.row === row && cur.col === col) return;
    cur = { row, col };
    drawOver(); drawProfile(); updateReadout();
  };
  const cellAt = (e) => {
    const rc = over.getBoundingClientRect();
    return { row: clamp(Math.floor(((e.clientY - rc.top) / rc.height) * ROWS), 0, ROWS - 1), col: clamp(Math.floor(((e.clientX - rc.left) / rc.width) * 1000), 0, 999) };
  };
  over.addEventListener("pointermove", (e) => { const c = cellAt(e); setCursor(c.row, c.col); });
  over.addEventListener("pointerleave", () => {
    if (document.activeElement === over) return;
    cur = null; drawOver(); drawProfile(); idle();
  });
  over.addEventListener("click", (e) => { const c = cellAt(e); openBin({ wave, start: c.row * 1000, width: 1000 }); });
  over.addEventListener("focus", () => { if (!cur) setCursor(0, 0); });
  over.addEventListener("keydown", (e) => {
    const c = cur || { row: 0, col: 0 };
    const big = e.shiftKey ? 10 : 1;
    let { row, col } = c;
    if (e.key === "ArrowDown") row += big;
    else if (e.key === "ArrowUp") row -= big;
    else if (e.key === "ArrowRight") col += 10 * big;
    else if (e.key === "ArrowLeft") col -= 10 * big;
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openBin({ wave, start: c.row * 1000, width: 1000 }); return; }
    else return;
    e.preventDefault();
    setCursor(clamp(row, 0, ROWS - 1), clamp(col, 0, 999));
  });

  // animate V[key] from 0 to ROWS; resolves false if a newer animation started
  const sweep = (key, dur) => new Promise((done) => {
    const my = ++run;
    if (!motionOK()) { V[key] = ROWS; V.scanning = false; drawBase(); done(true); return; }
    const t0 = performance.now();
    V.scanning = true;
    const step = (now) => {
      if (my !== run) { done(false); return; }
      const t = Math.min(1, (now - t0) / dur);
      V[key] = Math.round(ROWS * easeInOut(t));
      if (t >= 1) V.scanning = false;
      drawBase();
      if (t < 1) requestAnimationFrame(step); else done(true);
    };
    requestAnimationFrame(step);
  });
  const segGroup = segmented(seg, [{ value: "sorted", label: "Sorted by stance" }, { value: "rank", label: "Rank order" }], "rank", (v) => setMode(v), { label: "Within each row" });
  const pressed = (v) => [...segGroup.children].forEach((b, i) => b.setAttribute("aria-pressed", String((i === 0) === (v === "sorted"))));
  async function setMode(next, dur = 1300) {
    if (next === mode && !V.bottom) return;
    const from = mode === "sorted" ? srcSorted : srcRank, to = next === "sorted" ? srcSorted : srcRank;
    mode = next;
    pressed(next);
    setLabels();
    Object.assign(V, { top: to, bottom: from, split: 0, shown: ROWS });
    const ok = await sweep("split", dur);
    if (ok) Object.assign(V, { top: to, bottom: null, split: ROWS });
    if (cur) setCursor(cur.row, cur.col, true);
  }

  paintSources(); paintLegend(); idle(); setLabels(); layout(); drawBase();
  new ResizeObserver(() => { layout(); drawBase(); drawOver(); setLabels(); }).observe(plot);
  onThemeChange(() => { paintSources(); paintLegend(); drawBase(); drawOver(); });
  whenVisible(plot, async () => {
    // scan in by rank, pause, then sort every row
    Object.assign(V, { top: srcRank, bottom: null, split: 0, shown: 0 });
    V.shown = 0;
    const my = ++run; // claim the run first, so the reduced-motion path still sorts below
    const step = await new Promise((done) => {
      if (!motionOK()) { Object.assign(V, { split: ROWS, shown: ROWS }); done(true); return; }
      const t0 = performance.now(), dur = 1700;
      V.scanning = true;
      const tick = (now) => {
        if (run !== my) { done(false); return; }
        const t = Math.min(1, (now - t0) / dur);
        V.shown = V.split = Math.round(ROWS * easeInOut(t));
        if (t >= 1) V.scanning = false;
        drawBase();
        if (t < 1) requestAnimationFrame(tick); else done(true);
      };
      requestAnimationFrame(tick);
    });
    drawBase();
    if (!step) return;
    await new Promise((r) => setTimeout(r, motionOK() ? 450 : 0));
    if (run === my && mode === "rank") setMode("sorted", 1500);
  });

  bCSV.addEventListener("click", () => {
    const rows = [];
    for (let i = 0; i < ROWS; i++) {
      const c = [0, 0, 0, 0];
      for (let r = i * 1000; r < i * 1000 + 1000; r++) { const s = st[r]; c[s >= 3 ? 3 : s]++; }
      rows.push([i * 1000 + 1, i * 1000 + 1000, c[0], c[1], c[2], c[3], rowFiles[i] ? +(c[3] / rowFiles[i]).toFixed(5) : ""]);
    }
    downloadText(`dot_map_rows_${wave}.csv`, toCSV(["rank_from", "rank_to", "no_robots_txt", "names_no_ai_bot", "permits_only", "blocks_any", "share_of_files_blocking"], rows));
  });
  bPNG.addEventListener("click", () => savePNG(`dot_map_${mode}_${wave}`, `One million websites, one dot each${mode === "sorted" ? " (each row sorted by stance)" : ""}`, 1130, 1020, (g) => {
    g.fillStyle = css("--ink-2");
    g.font = `11px ${css("--mono")}`;
    g.textAlign = "right";
    for (let r = 0; r <= 1000; r += 100) g.fillText(r === 0 ? "1" : r === 1000 ? "1M" : `${r}K`, 34, Math.min(996, Math.max(10, r)) + 4);
    g.imageSmoothingEnabled = false;
    g.drawImage(mode === "sorted" ? srcSorted : srcRank, 40, 0, 1000, 1000);
    const ink = inkRGB();
    g.fillStyle = rgba(ink, 0.72);
    for (let i = 0; i < ROWS; i++) g.fillRect(1048, i, (Math.min(share[i], SHARE_MAX) / SHARE_MAX) * 80, 1);
    // the labels the page shows under the plot and the bars
    g.fillStyle = css("--ink-2");
    g.font = `11px ${css("--mono")}`;
    if (mode === "sorted") {
      const blockEnd = totalShare([0, 3]), permitEnd = blockEnd + totalShare([3, 4]), noneEnd = permitEnd + totalShare([4, 5]);
      g.textAlign = "left"; g.fillText("← blocks, then permits only", 40, 1015);
      g.textAlign = "center"; g.fillText("names no AI bot", 40 + (1000 * (permitEnd + noneEnd)) / 2, 1015);
      g.textAlign = "right"; g.fillText("no robots.txt", 1040, 1015);
    } else {
      g.textAlign = "left"; g.fillText("each row: its 1,000 sites in rank order →", 40, 1015);
    }
    g.textAlign = "right"; g.fillText(`bars to ${Math.round(SHARE_MAX * 100)}%`, 1130, 1015);
  }, { legend: ST_CLASSES }));
}

/* =====================================================================
   The 100 most popular websites
   ===================================================================== */
export async function topWall(host, { wave = SCAN.year, n = 100 } = {}) {
  const [st, chunk] = await Promise.all([loadStatus(wave), rankChunk(wave, 1)]);
  const wall = el("div", { class: "wall" });
  const tally = { "s-block": 0, "s-permit": 0, "s-none": 0, "s-nofile": 0 };
  const tiles = [];
  for (let r = 1; r <= n; r++) {
    const s = st[r - 1], d = chunk.d[r - 1];
    const cls = s >= 3 ? "s-block" : s === 2 ? "s-permit" : s === 1 ? "s-none" : "s-nofile";
    tally[cls]++;
    const t = el("button", { type: "button", class: `tile ${cls}`, title: `${d} · #${r} · ${statusText(s)}`, onclick: () => openSite({ wave, rank: r }) },
      el("span", { class: "t-rank", text: `#${r}` }),
      el("span", { class: "t-dom", text: d }),
      el("span", { class: "t-st", text: s >= 3 ? `blocks ${s - 2}` : statusText(s, true) }));
    t.style.setProperty("--i", r - 1);
    tiles.push([t, r]);
    wall.append(t);
  }
  const key = el("div", { class: "wall-key" },
    el("span", {}, el("i", { class: "s-block" }), `Blocks AI bots · ${tally["s-block"]}`),
    el("span", {}, el("i", { class: "s-permit" }), `Permits only · ${tally["s-permit"]}`),
    el("span", {}, el("i", { class: "s-none" }), `Names no AI bot · ${tally["s-none"]}`),
    el("span", {}, el("i", { class: "s-nofile" }), `No robots.txt · ${tally["s-nofile"]}`));
  host.replaceChildren(key, wall);
  whenVisible(key, () => wall.classList.add("in")); // the key sits just above the first row
  // Each tile that names a bot gets its barcode once the index has loaded.
  const [c, ex] = await Promise.all([drillContext(wave), loadExplorer(wave)]);
  for (const [t, r] of tiles) {
    const row = ex.byRank.get(r);
    if (row) t.append(barcode(row[2], row[3], c, { cell: 4, h: 8, titles: false, width: "100%" }));
  }
}

/* =====================================================================
   Every site that blocks an AI bot, one dot each
   ===================================================================== */
export async function galaxy(host, { wave = SCAN.year } = {}) {
  let scale = "linear";
  const seg = el("div");
  const bCSV = btn("CSV", "Download every blocking site with its list size"), bPNG = btn("PNG", "Download the chart as an image");
  const box = el("div", { class: "galaxy" });
  const base = el("canvas", { "aria-hidden": "true" });
  const over = el("canvas", { class: "g-over", tabindex: "0", role: "application", "aria-roledescription": "scatter plot",
    "aria-label": "Scatter of every site that blocks at least one AI bot: Tranco rank across, number of strings blocked up, so each row of dots is one list length. A dense run along a row can be one blocklist shared by many sites. Left and right arrows move along a row, up and down move between list lengths; Enter opens the site." });
  const tip = el("div", { class: "viz-tip" });
  const live = el("div", { class: "sr-only", "aria-live": "polite" });
  box.append(base, over, tip, live);
  const card = el("section", { class: "chart-card viz-card", id: "galaxy-card" },
    vizHeader("Every site that blocks an AI bot, one dot each",
      "Across: the site's Tranco rank. Up: how many of the 56 AI user-agent strings its robots.txt blocks, so each row of dots is one list length. A dense run along a row can be a single blocklist shared by many sites.",
      [bCSV, bPNG]),
    el("div", { class: "chart-controls" }, el("div", { class: "control" }, el("span", { text: "Rank axis" }), seg),
      el("span", { class: "fig-hint", text: "Hover a dot (or use the arrow keys) to light up every site that blocks exactly the same strings. Click or press Enter to open the site." })),
    box);
  host.replaceChildren(card);

  const [ex, c] = await Promise.all([loadExplorer(wave), drillContext(wave)]);
  const pts = ex.rows.filter((r) => r[2].length);
  const n = pts.length;
  const rank = new Int32Array(n), k = new Uint8Array(n), jit = new Float32Array(n), gid = new Int32Array(n);
  const groups = [], gIndex = new Map();
  pts.forEach((r, i) => {
    rank[i] = r[0];
    k[i] = r[2].length;
    jit[i] = ((fnv1a(String(r[0])) & 0xffff) / 65535 - 0.5) * 0.74;
    const key = setKey(r[2]);
    let g = gIndex.get(key);
    if (g === undefined) { g = groups.length; gIndex.set(key, g); groups.push({ k: r[2].length, members: [] }); }
    gid[i] = g;
    groups[g].members.push(i);
  });
  let maxK = 0;
  for (let i = 0; i < n; i++) maxK = Math.max(maxK, k[i]);
  // the largest copied list at each list size of three or more, for the labels
  const best = new Map();
  for (const g of groups) if (g.k >= 3 && g.members.length >= 100 && (!best.has(g.k) || best.get(g.k).members.length < g.members.length)) best.set(g.k, g);
  const labelled = [...best.values()].sort((a, b) => b.members.length - a.members.length).slice(0, 6);

  const px = new Float32Array(n), py = new Float32Array(n);
  let W = 0, H = 0, dpr = 1, M = { l: 44, r: 170, t: 14, b: 36 }, grid = new Map(), hov = -1, drawn = 0, gRun = 0;
  const CELL = 8;
  const yOf = (kv) => M.t + (H - M.t - M.b) * (1 - (kv - 0.5) / maxK);
  const layout = () => {
    dpr = window.devicePixelRatio || 1;
    W = box.clientWidth; H = box.clientHeight;
    M = { l: 44, r: W < 700 ? 14 : 176, t: 14, b: 36 };
    for (const cv of [base, over]) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const pw = W - M.l - M.r;
    const xf = scale === "log" ? (r) => Math.log10(r) / 6 : (r) => (r - 1) / (N - 1);
    grid = new Map();
    for (let i = 0; i < n; i++) {
      px[i] = M.l + xf(rank[i]) * pw;
      py[i] = yOf(k[i] + jit[i]);
      const key = ((px[i] / CELL) | 0) * 4096 + ((py[i] / CELL) | 0);
      let a = grid.get(key);
      if (!a) grid.set(key, (a = []));
      a.push(i);
    }
  };
  const dotAlpha = () => (currentTheme() === "dark" ? 0.42 : 0.3);
  const drawAxes = (g) => {
    const ink = inkRGB(), pw = W - M.l - M.r;
    g.font = `10.5px ${css("--mono")}`;
    g.textBaseline = "middle";
    g.textAlign = "right";
    for (const kv of [1, 5, 10, 15, 20, 25, 30, 35, 40].filter((x) => x <= maxK)) {
      const y = Math.round(yOf(kv)) + 0.5;
      g.fillStyle = rgba(ink, 0.06);
      g.fillRect(M.l, y, pw, 1);
      g.fillStyle = css("--ink-3");
      g.fillText(String(kv), M.l - 8, y);
    }
    g.textAlign = "center";
    g.textBaseline = "top";
    const ticks = scale === "log" ? [1, 10, 100, 1e3, 1e4, 1e5, 1e6] : [1, 1e5, 2e5, 3e5, 4e5, 5e5, 6e5, 7e5, 8e5, 9e5, 1e6];
    const lab = (t) => (t >= 1e6 ? "1M" : t >= 1e3 ? `${t / 1e3}K` : String(t));
    for (const t of ticks) {
      const x = M.l + (scale === "log" ? Math.log10(t) / 6 : (t - 1) / (N - 1)) * pw;
      g.fillStyle = rgba(ink, 0.06);
      g.fillRect(Math.round(x) + 0.5, M.t, 1, H - M.t - M.b);
      g.fillStyle = css("--ink-3");
      g.fillText(lab(t), x, H - M.b + 8);
    }
    g.textAlign = "left";
    g.fillStyle = css("--ink-2");
    g.font = `11px ${css("--font")}`;
    g.fillText("strings blocked", 4, 0);
    g.textAlign = "right";
    g.fillText(`Tranco rank${scale === "log" ? " (log scale)" : ""} →`, W - M.r, H - 13);
  };
  const drawLabels = (g) => {
    if (M.r < 100) return;
    const ink = inkRGB(), x0 = W - M.r;
    const L = labelled.map((gr) => ({ gr, y: yOf(gr.k), ly: yOf(gr.k) })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < L.length; i++) L[i].ly = Math.max(L[i].ly, L[i - 1].ly + 26);
    g.textBaseline = "middle";
    g.textAlign = "left";
    for (const d of L) {
      g.strokeStyle = rgba(ink, 0.35);
      g.lineWidth = 0.75;
      g.beginPath(); g.moveTo(x0 + 3, d.y); g.lineTo(x0 + 12, d.ly); g.stroke();
      g.fillStyle = css("--ink");
      g.font = `600 11.5px ${css("--font")}`;
      g.fillText(`${fmtInt(d.gr.members.length)} sites`, x0 + 16, d.ly - 6);
      g.fillStyle = css("--ink-2");
      g.font = `11px ${css("--font")}`;
      g.fillText(`one ${d.gr.k}-string list`, x0 + 16, d.ly + 7);
    }
  };
  const ctxBase = () => { const g = base.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); return g; };
  const drawPoints = (g, from, to) => {
    const ink = inkRGB();
    g.fillStyle = rgba(ink, dotAlpha());
    for (let i = from; i < to; i++) {
      g.beginPath();
      g.arc(px[i], py[i], 1.25, 0, Math.PI * 2);
      g.fill();
    }
  };
  const full = () => {
    gRun++; // stops a sweep still drawing
    const g = ctxBase();
    g.clearRect(0, 0, W, H);
    drawAxes(g);
    drawPoints(g, 0, n);
    drawLabels(g);
    drawn = n;
  };
  const sweep = (dur) => {
    const my = ++gRun;
    const g = ctxBase();
    g.clearRect(0, 0, W, H);
    drawAxes(g);
    drawn = 0;
    if (!motionOK()) { full(); return; }
    const t0 = performance.now();
    const step = (now) => {
      if (my !== gRun) return; // a newer sweep or a full redraw took over
      const t = Math.min(1, (now - t0) / dur);
      const to = Math.round(n * easeOut(t));
      drawPoints(ctxBase(), drawn, to);
      drawn = to;
      if (t < 1) requestAnimationFrame(step);
      else drawLabels(ctxBase());
    };
    requestAnimationFrame(step);
  };
  const drawOver = () => {
    const g = over.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    if (hov < 0) return;
    const gr = groups[gid[hov]];
    const ink = inkRGB(), surface = css("--surface");
    g.fillStyle = surface;
    g.globalAlpha = 0.62;
    g.fillRect(M.l, M.t, W - M.l - M.r, H - M.t - M.b);
    g.globalAlpha = 1;
    g.fillStyle = rgba(ink, 1);
    for (const i of gr.members) { g.beginPath(); g.arc(px[i], py[i], 2.3, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = css("--accent-a") || "#0d9488";
    g.lineWidth = 2;
    g.beginPath(); g.arc(px[hov], py[hov], 6.5, 0, Math.PI * 2); g.stroke();
  };
  const showTip = (i) => {
    if (i < 0) { tip.classList.remove("on"); return; }
    const gr = groups[gid[i]], others = gr.members.length - 1;
    tip.replaceChildren(
      el("div", { class: "t-dom", text: pts[i][1] }),
      el("div", { class: "t-sub", text: `#${fmtInt(rank[i])} · blocks ${k[i]} AI user-agent string${k[i] === 1 ? "" : "s"}` }),
      el("div", { style: { marginTop: "4px" }, text: others ? `Same exact list as ${fmtInt(others)} other site${others === 1 ? "" : "s"}` : "No other site uses this exact list" }),
      el("div", { class: "t-hint", text: "Click to open the site" }));
    const tw = 230;
    const x = px[i] + 14 + tw > W ? px[i] - 14 - tw : px[i] + 14;
    tip.style.left = `${Math.max(0, x)}px`;
    tip.style.top = `${clamp(py[i] - 30, 0, H - 96)}px`;
    tip.classList.add("on");
  };
  const nearest = (x, y) => {
    const cx = (x / CELL) | 0, cy = (y / CELL) | 0;
    let bi = -1, bd = 81;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const a = grid.get((cx + dx) * 4096 + (cy + dy));
      if (!a) continue;
      for (const i of a) { const d = (px[i] - x) ** 2 + (py[i] - y) ** 2; if (d < bd) { bd = d; bi = i; } }
    }
    return bi;
  };
  over.addEventListener("pointermove", (e) => {
    const rc = over.getBoundingClientRect();
    const i = nearest(e.clientX - rc.left, e.clientY - rc.top);
    if (i === hov) return;
    hov = i;
    drawOver();
    showTip(i);
  });
  // a keyboard reader's current dot stays lit when the mouse wanders off
  over.addEventListener("pointerleave", () => { if (over.matches(":focus-visible")) return; hov = -1; drawOver(); showTip(-1); });
  over.addEventListener("click", (e) => {
    // a tap fires no pointermove, so find the dot from the click itself
    const rc = over.getBoundingClientRect();
    const i = nearest(e.clientX - rc.left, e.clientY - rc.top);
    if (i >= 0) openSite({ wave, rank: rank[i] });
  });
  // Keyboard: the dots of each list length in rank order; left/right step along a
  // row (Shift: 10 at a time), up/down move to the next list length, to the dot
  // nearest in rank.
  const rowOf = new Map();
  for (let i = 0; i < n; i++) { let a = rowOf.get(k[i]); if (!a) rowOf.set(k[i], (a = [])); a.push(i); }
  for (const a of rowOf.values()) a.sort((x, y) => rank[x] - rank[y]);
  const ks = [...rowOf.keys()].sort((a, b) => a - b);
  const moveTo = (i) => {
    hov = i; drawOver(); showTip(i);
    const others = groups[gid[i]].members.length - 1;
    live.textContent = `${pts[i][1]}, rank ${fmtInt(rank[i])}, blocks ${k[i]} AI user-agent string${k[i] === 1 ? "" : "s"}. ${others ? `Same exact list as ${fmtInt(others)} other site${others === 1 ? "" : "s"}.` : "No other site uses this exact list."}`;
  };
  over.addEventListener("focus", () => { if (hov < 0 && over.matches(":focus-visible")) moveTo(rowOf.get(ks[0])[0]); });
  over.addEventListener("blur", () => { hov = -1; drawOver(); showTip(-1); });
  over.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (hov >= 0) openSite({ wave, rank: rank[hov] }); return; }
    if (e.key === "Escape") { if (hov >= 0) { e.preventDefault(); hov = -1; drawOver(); showTip(-1); } return; }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    if (hov < 0) { moveTo(rowOf.get(ks[0])[0]); return; }
    const row = rowOf.get(k[hov]), at = row.indexOf(hov), step = e.shiftKey ? 10 : 1;
    if (e.key === "ArrowRight") moveTo(row[Math.min(row.length - 1, at + step)]);
    else if (e.key === "ArrowLeft") moveTo(row[Math.max(0, at - step)]);
    else if (e.key === "Home") moveTo(row[0]);
    else if (e.key === "End") moveTo(row[row.length - 1]);
    else {
      const ki = ks.indexOf(k[hov]) + (e.key === "ArrowUp" ? 1 : -1);
      if (ki < 0 || ki >= ks.length) return;
      const next = rowOf.get(ks[ki]), target = rank[hov];
      let lo = 0, hi = next.length - 1; // the dot nearest in rank
      while (lo < hi) { const mid = (lo + hi) >> 1; if (rank[next[mid]] < target) lo = mid + 1; else hi = mid; }
      const j = lo > 0 && Math.abs(rank[next[lo - 1]] - target) <= Math.abs(rank[next[lo]] - target) ? lo - 1 : lo;
      moveTo(next[j]);
    }
  });

  segmented(seg, [{ value: "linear", label: "Linear" }, { value: "log", label: "Log" }], scale, (v) => {
    scale = v; hov = -1; drawOver(); showTip(-1); layout(); sweep(700);
  }, { label: "Rank axis" });
  layout();
  const g0 = ctxBase();
  g0.clearRect(0, 0, W, H);
  drawAxes(g0);
  let started = false;
  whenVisible(box, () => { started = true; sweep(1600); });
  new ResizeObserver(() => { if (box.clientWidth && Math.abs(box.clientWidth - W) > 1) { layout(); if (started) full(); drawOver(); } }).observe(box);
  onThemeChange(() => { if (started) full(); drawOver(); });

  bCSV.addEventListener("click", () => downloadText(`blocking_sites_${wave}.csv`, toCSV(
    ["rank", "domain", "n_blocked", "sites_with_same_exact_list", "blocked"],
    pts.map((r, i) => [r[0], r[1], k[i], groups[gid[i]].members.length, r[2].map((u) => c.ua.order[u]).join("|")]))));
  bPNG.addEventListener("click", () => savePNG(`blocking_sites_${wave}`, "Every site that blocks an AI bot, one dot each", W, H, (g) => g.drawImage(base, 0, 0, W, H)));
}
