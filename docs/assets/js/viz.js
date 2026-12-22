// Canvas showpieces, in ink only: the million-site dot map and the top-100 wall.
// Each draws itself in when it scrolls into view, reads out a site on hover, and
// opens the drill-down drawer on click.
import {
  el, css, fmtInt, fmtPct, SCAN, loadStatus, rankChunk, domainAt, loadExplorer, statusText, stanceBadge,
  whenVisible, motionOK, onThemeChange, downloadText, toCSV, segmented,
} from "./core.js";
import { openBin, openSite, stAlpha, ST_CLASSES, inkRGB, cellKey, barcode, drillContext } from "./drill.js";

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

  const st = await loadStatus(wave);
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
    el("div", { class: "t-sub", text: "Read off any site; click to open its row of 1,000 sites, with what the robots.txt files retrieved for them say." }));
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
