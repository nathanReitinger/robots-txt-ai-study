import {
  initPage, loadSite, loadUA, fetchJSON, el, $, getWave, setWave, waveOptions, waveLabel, availableWaves,
  segmented, chartCard, registerRender, renderChart, fmtInt, showError, sortableTable, downloadText, toCSV, debounce,
} from "./core.js";
import {
  PAPER_HIGHLIGHT, Slots, fig1Values, fig1YMax, fig1Options, fig1Table,
  fig2Values, fig2YMax, fig2Options, fig2Table, table1Element, table2Element,
} from "./charts.js";

initPage();

async function main() {
  const [site, ua] = await Promise.all([loadSite(), loadUA()]);
  const params = new URLSearchParams(location.search);
  const state = {
    wave: getWave(site, { allowBoth: true }),
    range: params.get("range") === "full" ? "full" : "paper",
    smooth: 1,
    status: "b",
    leastAll: false,
    uaStatus: "blocked",
    uaQuery: "",
  };
  const shown = () => (state.wave === "both" ? availableWaves(site).map((w) => w.id) : [state.wave]);
  const multi = () => shown().length > 1;
  const pane = (w) => ({ key: w, label: multi() ? `${waveLabel(site, w)}${site.waves.find((x) => x.id === w).in_paper ? " · paper" : ""}` : null });
  const fileTag = () => shown().join("_vs_");

  if (site.validation) {
    const v = site.validation;
    $("#lede-validation").textContent = `${v.n_values_matching} of the ${v.n_values_checked} numbers printed in the paper are reproduced exactly.`;
  }

  /* ---------------------------------------------------------- controls */
  const segWave = el("div"), segRange = el("div");
  const note = el("span", { class: "wave-note" });
  $("#controls").append(...[
    site.waves.length > 1 ? el("div", { class: "control" }, el("span", { text: "Wave" }), segWave) : null,
    el("div", { class: "control" }, el("span", { text: "Figure range" }), segRange),
    note].filter(Boolean));
  const describe = () => {
    note.textContent = shown().map((w) => {
      const x = site.waves.find((y) => y.id === w);
      return `${shown().length > 1 ? x.short_label + ": " : ""}Tranco list ${x.tranco.list_id} (${x.tranco.list_date}), ${fmtInt(x.summary.robots_retrieved)} robots.txt files`;
    }).join(" · ");
  };
  segmented(segWave, waveOptions(site, { allowBoth: true }), state.wave, (w) => { state.wave = w; setWave(w); drawAll(); }, { label: "Wave" });
  segmented(segRange, [
    { value: "paper", label: "As in the paper", title: "Bins stop at the number of retrieved files, as in the original code" },
    { value: "full", label: "All 1M ranks", title: "Extend the bins to rank 1,000,000" },
  ], state.range, (r) => {
    state.range = r;
    const p = new URLSearchParams(location.search); p.set("range", r);
    history.replaceState(null, "", `${location.pathname}?${p}${location.hash}`);
    drawFig1(); drawFig2();
  }, { label: "Figure range" });

  /* ---------------------------------------------------------- Figure 1 */
  const segSmooth = el("div");
  const f1 = chartCard({
    id: "figure-1",
    title: "Figure 1. Share of sites that block or permit AI bots, by popularity",
    subtitle: "Percent of retrieved robots.txt files in each bin of 1,000 Tranco ranks that block (red) or permit (blue) at least one of the 56 AI user-agent strings.",
    height: 400,
    controls: el("div", { class: "chart-controls" }, el("div", { class: "control" }, el("span", { text: "Bins" }), segSmooth)),
  });
  $("#fig1").append(f1.card, el("details", { class: "more", style: { margin: "-8px 0 22px" } },
    el("summary", { text: "Show Figure 1 as printed in the paper" }),
    el("img", { class: "published-img", src: "assets/img/paper-figure-1.png", alt: "Figure 1 as printed in the paper: percent of websites regulating bots, 1,000 websites per bin", loading: "lazy", width: "1574", height: "650" })));
  segmented(segSmooth, [
    { value: 1, label: "Raw bins (as published)" },
    { value: 11, label: "Rolling, 11 bins" },
  ], state.smooth, (s) => { state.smooth = s; drawFig1(); }, { label: "Bins" });

  async function drawFig1() {
    const ws = shown();
    const [figs, overviews] = await Promise.all([
      Promise.all(ws.map((w) => fetchJSON(`data/${w}/figure1.json`))),
      Promise.all(ws.map((w) => fetchJSON(`data/${w}/overview.json`))),
    ]);
    const vals = figs.map((f) => fig1Values(f, { range: state.range, smooth: state.smooth }));
    const yMax = ws.length > 1 ? fig1YMax(vals) : null;
    const panes = f1.setPanes(ws.map(pane));
    registerRender("fig1", () => panes.forEach((p, i) => renderChart(p, fig1Options(vals[i], { yMax, showEdge: state.range === "full" }))));
    f1.setData({ ...fig1Table(ws.map((w, i) => [w, vals[i]])), filename: `figure1_${fileTag()}_${state.range}_range.csv` });
    const edges = overviews.map((o, i) => `${ws.length > 1 ? o.wave + ": " : ""}${fmtInt(o.summary.robots_retrieved)} → ${fmtInt(figs[i].published_last_edge)}`).join("; ");
    const peakIdx = figs.findIndex((f) => f.spike_peak != null);
    const ex = overviews.map((o, i) => `${ws.length > 1 ? o.wave + ": " : ""}${fmtInt(o.figure_meta.excluded_from_published_figure1)} retrieved files ranked above ${fmtInt(figs[i].published_last_edge)}`).join("; ");
    f1.capEl.replaceChildren(
      "Bins are right-closed, (0, 1000], (1000, 2000], …, as in the original pandas code. ",
      el("strong", { text: "The paper's range: " }),
      `the original code set the last bin edge at the number of retrieved files, rounded down to a whole bin (${edges}), so the figure leaves out ${ex}. Choose “All 1M ranks” to include them. Drag across the chart to zoom. `,
      ...(peakIdx >= 0 ? [el("a", { href: `findings.html?wave=${ws[peakIdx]}#spike`, text: `What causes the spike near rank ${Math.round(figs[peakIdx].spike_peak / 10000) * 10}K${ws.length > 1 ? ` in ${ws[peakIdx]}` : ""}?` })] : []));
  }

  /* ---------------------------------------------------------- Figure 2 */
  const slots = new Slots(6);
  slots.set(PAPER_HIGHLIGHT);
  const segStatus = el("div");
  const picker = el("div", { class: "picker", "aria-label": "Highlighted bots" });
  const f2 = chartCard({
    id: "figure-2",
    title: "Figure 2. Number of sites blocking each AI bot, by popularity",
    subtitle: "Sites in each bin of 10,000 Tranco ranks whose robots.txt blocks the bot. The paper's five highlighted bots are in color; every other string is a gray line.",
    height: 440,
    controls: el("div", {},
      el("div", { class: "chart-controls" }, el("div", { class: "control" }, el("span", { text: "Show sites that" }), segStatus)),
      picker),
  });
  $("#fig2").append(f2.card, el("details", { class: "more", style: { margin: "-8px 0 22px" } },
    el("summary", { text: "Show Figure 2 as printed in the paper" }),
    el("img", { class: "published-img", src: "assets/img/paper-figure-2.png", alt: "Figure 2 as printed in the paper: count of websites blocking bots, 10,000 websites per bin, with GPTBot, CCBot, Google-Extended, ChatGPT-User and PetalBot labelled", loading: "lazy", width: "1536", height: "633" })));
  segmented(segStatus, [
    { value: "b", label: "Block the bot (as published)" },
    { value: "p", label: "Permit the bot" },
  ], state.status, (s) => {
    state.status = s;
    f2.card.querySelector("h3").textContent = s === "b"
      ? "Figure 2. Number of sites blocking each AI bot, by popularity"
      : "Figure 2, variant. Number of sites permitting each AI bot, by popularity";
    drawFig2();
  }, { label: "Status" });

  const totalsFor = async (w) => new Map((await fetchJSON(`data/${w}/tables.json`)).totals.map((r) => [r.user_agent, r]));

  async function renderPicker() {
    const colors = slots.colorMap();
    const totals = await totalsFor(shown()[0]);
    const key = state.status === "b" ? "blocked" : "permitted";
    const sel = el("select", { "aria-label": "Add a bot to highlight" });
    sel.append(el("option", { value: "", text: slots.full() ? "Six highlighted: remove one to add another" : "Highlight another bot…" }));
    const rest = ua.order.filter((u) => !slots.has(u)).sort((a, b) => (totals.get(b)?.[key] || 0) - (totals.get(a)?.[key] || 0));
    for (const u of rest) sel.append(el("option", { value: u, text: `${u} (${fmtInt(totals.get(u)?.[key] || 0)})` }));
    sel.disabled = slots.full();
    sel.addEventListener("change", () => { if (sel.value && slots.add(sel.value)) drawFig2(); });
    picker.replaceChildren(
      ...slots.entries().map(([u]) => el("span", { class: "pick" },
        el("span", { class: "key", style: { background: colors.get(u) } }), u,
        el("button", { type: "button", title: `Stop highlighting ${u}`, "aria-label": `Stop highlighting ${u}`, text: "×", onclick: () => { slots.remove(u); drawFig2(); } }))),
      sel,
      el("button", { class: "link-btn", type: "button", text: "Paper's five", onclick: () => { slots.set(PAPER_HIGHLIGHT); drawFig2(); } }),
      el("span", { class: "small muted", text: "Tip: click any gray line to highlight it." }));
  }

  async function drawFig2() {
    const ws = shown();
    const figs = await Promise.all(ws.map((w) => fetchJSON(`data/${w}/figure2.json`)));
    const vals = figs.map((f) => fig2Values(f, { range: state.range, status: state.status }));
    const yMax = ws.length > 1 ? fig2YMax(vals) : null;
    const panes = f2.setPanes(ws.map(pane));
    const onPick = (u) => { if (slots.add(u)) drawFig2(); };
    registerRender("fig2", () => {
      renderPicker();
      const hl = slots.colorMap();
      panes.forEach((p, i) => renderChart(p, fig2Options(vals[i], { highlight: hl, yMax, showEdge: state.range === "full", onPick })));
    });
    f2.setData({ ...fig2Table(ws.map((w, i) => [w, vals[i]]), slots.entries().map(([u]) => u)),
      filename: `figure2_${state.status === "b" ? "blocked" : "permitted"}_${fileTag()}_${state.range}_range.csv` });
    const o = await fetchJSON(`data/${ws[0]}/overview.json`);
    f2.capEl.replaceChildren(
      "The on-screen table lists the highlighted bots; the CSV has all 56 strings. ",
      `As in Figure 1, the paper's bins stop at rank ${fmtInt(figs[0].published_last_edge)} (here ${fmtInt(o.figure_meta.excluded_from_published_figure2)} retrieved files sit above it). `,
      "The published chart smoothed the lines (monotone interpolation); here they are straight segments between bins. Drag to zoom.");
  }

  /* ---------------------------------------------------------- Table 1 */
  const validation = await fetchJSON("data/validation.json").catch(() => null);
  const t1Flags = new Map();
  for (const n of validation?.order_notes || []) {
    const [list, tranche] = n.item.split(" ");
    n.reproduced.forEach((u, i) => {
      if (n.published[i] !== u) {
        t1Flags.set(`${list}|${tranche}|${u}`, `Printed in a different position in the paper (printed order: ${n.published.join(", ")}). The counts match.`);
      }
    });
  }
  const t1Tools = $("#t1-tools");
  const t1Least = el("button", { class: "btn small", type: "button", "aria-pressed": "false", text: "Least lists for every tranche" });
  const t1CSV = el("button", { class: "btn small", type: "button", text: "CSV" });
  t1Tools.append(t1Least, t1CSV);
  t1Least.addEventListener("click", () => {
    state.leastAll = !state.leastAll;
    t1Least.setAttribute("aria-pressed", String(state.leastAll));
    t1Least.textContent = state.leastAll ? "Paper's layout" : "Least lists for every tranche";
    drawTable1();
  });
  t1CSV.addEventListener("click", async () => {
    const ws = shown();
    const rows = [];
    for (const w of ws) for (const r of (await fetchJSON(`data/${w}/tables.json`)).table1) rows.push([w, r.tranche, r.list, r.position, r.user_agent, r.count]);
    downloadText(`table1_${fileTag()}.csv`, toCSV(["wave", "tranche", "list", "position", "user_agent", "count"], rows));
  });

  async function drawTable1() {
    const ws = shown();
    const tabs = await Promise.all(ws.map((w) => fetchJSON(`data/${w}/tables.json`)));
    const els = tabs.map((t, i) => {
      const flags = site.waves.find((x) => x.id === ws[i]).in_paper ? t1Flags : new Map();
      const table = table1Element(t.table1, t.tranches, { leastAll: state.leastAll, flags });
      return ws.length > 1 ? el("div", {}, el("div", { class: "pane-label", style: { marginBottom: "6px" }, text: waveLabel(site, ws[i]) }), table) : table;
    });
    $("#t1-body").replaceChildren(ws.length > 1 ? el("div", { class: "split-tables" }, els) : els[0]);
    const notes = [
      "Ties are listed in the order the original code first met each user agent (by rank, then by the scraper's string order), which is how Python's Counter.most_common breaks ties.",
      "Counts come from substring matching: “Applebot” is counted for files that name only “Applebot-Extended”, and “Omgili” for files that name only “Omgilibot”. See Methods.",
    ];
    const notesEl = $("#t1-notes");
    notesEl.replaceChildren(...notes.map((n) => el("li", { text: n })));
    if (ws.some((w) => site.waves.find((x) => x.id === w).in_paper) && t1Flags.size) {
      notesEl.prepend(el("li", {}, el("span", { class: "flag", style: { marginLeft: 0, marginRight: "6px" } }),
        "The printed table lists facebookexternalhit (261) above GPTBot (290) in the [1K,10K) permitted column. The counts match; this table shows the computed order."));
    }
  }

  /* ---------------------------------------------------------- Table 2 */
  const t2CSV = el("button", { class: "btn small", type: "button", text: "CSV" });
  $("#t2-tools").append(t2CSV);
  t2CSV.addEventListener("click", async () => {
    const ws = shown();
    const cols = ["tranche", "ranks_in_tranche", "files", "files_pct", "mention", "mention_pct", "block", "block_pct", "permit", "permit_pct"];
    const rows = [];
    for (const w of ws) for (const r of (await fetchJSON(`data/${w}/overview.json`)).table2) rows.push([w, ...cols.map((c) => r[c])]);
    downloadText(`table2_${fileTag()}.csv`, toCSV(["wave", ...cols], rows));
  });
  async function drawTable2() {
    const ws = shown();
    const ovs = await Promise.all(ws.map((w) => fetchJSON(`data/${w}/overview.json`)));
    const els = ovs.map((o, i) => {
      const t = table2Element(o.table2);
      return ws.length > 1 ? el("div", {}, el("div", { class: "pane-label", style: { marginBottom: "6px" }, text: waveLabel(site, ws[i]) }), t) : t;
    });
    $("#t2-body").replaceChildren(ws.length > 1 ? el("div", { class: "split-tables" }, els) : els[0]);
    const notes = [
      "% Files = retrieved files ÷ ranks in the tranche (99, 900, 9,000, 90,000 and 900,000, the denominators of the original code; rank 1,000,000 is counted in [100K,1M)). Mention, Block and Permit percentages are shares of the retrieved files.",
      "Tranche labels are printed as in the paper: [1,100) covers ranks 1–99, [100,1K) ranks 100–999, and so on.",
      "A file can block some bots and permit others, so Block and Permit overlap.",
    ];
    if (ws.some((w) => site.waves.find((x) => x.id === w).in_paper)) {
      notes.push("The paper rounds to whole percentages and prints 70% for [1,100); 70 of 99 ranks is 70.7%.");
    }
    $("#t2-notes").replaceChildren(...notes.map((n) => el("li", { text: n })));
  }

  /* ---------------------------------------------------------- all strings */
  const uaSearch = el("input", { type: "search", placeholder: "Filter by name or operator", "aria-label": "Filter user agents", style: { minWidth: "200px" } });
  const segUA = el("div");
  const uaCSV = el("button", { class: "btn small", type: "button", text: "CSV" });
  $("#ua-tools").append(uaSearch, segUA, uaCSV);
  segmented(segUA, [{ value: "blocked", label: "Blocked by tranche" }, { value: "permitted", label: "Permitted by tranche" }],
    state.uaStatus, (s) => { state.uaStatus = s; drawUA(); }, { label: "Tranche columns" });
  uaSearch.addEventListener("input", debounce(() => { state.uaQuery = uaSearch.value.trim().toLowerCase(); drawUA(); }, 150));
  let uaRowsCache = [];
  let uaColsCache = [];
  uaCSV.addEventListener("click", () => downloadText(`user_agents_${fileTag()}.csv`,
    toCSV(uaColsCache.map((c) => c.key), uaRowsCache.map((r) => uaColsCache.map((c) => r[c.key])))));

  async function drawUA() {
    const ws = shown();
    const tabs = await Promise.all(ws.map((w) => fetchJSON(`data/${w}/tables.json`)));
    const tranches = tabs[0].tranches;
    const byW = tabs.map((t) => new Map(t.totals.map((r) => [r.user_agent, r])));
    const typeLabel = (m) => (m.string_type === "primary" ? "" : m.variant_of ? `${m.string_type} of ${m.variant_of}` : m.string_type);
    let rows = ua.order.map((u) => {
      const m = ua.byName.get(u) || {};
      const r = { user_agent: u, operator: m.operator, type: typeLabel(m) };
      if (ws.length === 1) {
        const t = byW[0].get(u) || {};
        Object.assign(r, { mentioned: t.mentioned, blocked: t.blocked, permitted: t.permitted });
        for (const tr of tranches) r[tr] = t[`${state.uaStatus}_${tr}`];
      } else {
        const [a, b] = byW.map((x) => x.get(u) || {});
        Object.assign(r, {
          blocked_a: a.blocked, blocked_b: b.blocked, blocked_change: (b.blocked ?? 0) - (a.blocked ?? 0),
          permitted_a: a.permitted, permitted_b: b.permitted, permitted_change: (b.permitted ?? 0) - (a.permitted ?? 0),
        });
      }
      return r;
    });
    if (state.uaQuery) rows = rows.filter((r) => `${r.user_agent} ${r.operator || ""}`.toLowerCase().includes(state.uaQuery));
    const n = (k, label, extra = {}) => ({ key: k, label, numeric: true, format: (v) => (v === undefined || v === null ? "–" : fmtInt(v)), ...extra });
    const signed = (v) => (v > 0 ? `+${fmtInt(v)}` : fmtInt(v));
    const cols = [
      { key: "user_agent", label: "User agent", class: "ua" },
      { key: "operator", label: "Operator" },
      { key: "type", label: "String type", format: (v) => v || "primary" },
    ];
    if (ws.length === 1) {
      cols.push(n("mentioned", "Mentioned"), n("blocked", "Blocked"), n("permitted", "Permitted"), ...tranches.map((t) => n(t, t)));
    } else {
      const [wa, wb] = ws;
      cols.push(n("blocked_a", `Blocked ${wa}`), n("blocked_b", `Blocked ${wb}`), n("blocked_change", "Change", { format: signed }),
        n("permitted_a", `Permitted ${wa}`), n("permitted_b", `Permitted ${wb}`), n("permitted_change", "Change", { format: signed }));
    }
    uaRowsCache = rows; uaColsCache = cols;
    const { table } = sortableTable({ columns: cols, rows, sortKey: ws.length === 1 ? "blocked" : "blocked_b", sortDir: "desc" });
    $("#ua-body").replaceChildren(rows.length ? table : el("p", { class: "muted", style: { padding: "12px" }, text: "No user agent matches the filter." }));
  }

  function drawAll() {
    describe();
    return Promise.all([drawFig1(), drawFig2(), drawTable1(), drawTable2(), drawUA()]);
  }
  await drawAll();
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

main().catch((e) => showError($("#main"), e));
