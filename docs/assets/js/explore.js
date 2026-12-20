import {
  initPage, loadSite, loadUA, fetchJSON, fetchGz, el, $, getWave, setWave, waveOptions, availableWaves,
  segmented, chartCard, registerRender, renderChart, css, fmtInt, fmtPct, showError, chip, debounce,
  downloadText, toCSV, domainCandidates, esc, swatch, attachSuggest, shardOf, TRANCHES, trancheOf,
} from "./core.js";
import { barcode, drillContext, openSite } from "./drill.js";

initPage();

// robots.txt URL codes used in the lookup shards (see pipeline/site_data.py)
const URL_TPL = { 1: (d) => `https://www.${d}/robots.txt`, 2: (d) => `https://${d}/robots.txt`, 3: (d) => `http://www.${d}/robots.txt`, 4: (d) => `http://${d}/robots.txt` };
const EXAMPLES = ["nytimes.com", "reddit.com", "medium.com", "github.com", "bbc.co.uk", "google.com"];
const PAGE = 50;
const CHIP_LIMIT = 8;

function updateParam(k, v) {
  const p = new URLSearchParams(location.search);
  if (v === null || v === "" || v === undefined) p.delete(k); else p.set(k, v);
  const qs = p.toString();
  history.replaceState(null, "", `${location.pathname}${qs ? "?" + qs : ""}${location.hash}`);
}

async function main() {
  const [site, ua] = await Promise.all([loadSite(), loadUA()]);
  const bc = await drillContext(getWave(site));
  const params = new URLSearchParams(location.search);
  const waves = availableWaves(site);
  const state = {
    wave: getWave(site),
    q: "", bot: "", status: "any", tranche: "", sort: "rank", page: 0,
    profile: params.get("bot") && ua.byName.has(params.get("bot")) ? params.get("bot") : "GPTBot",
  };
  const chips = (idx, status, limit = Infinity) => {
    const names = idx.map((i) => ua.order[i]);
    const shown = names.slice(0, limit).map((n) => chip(n, status));
    if (names.length > limit) {
      shown.push(el("span", { class: "chip more", title: names.slice(limit).join(", "), text: `+${names.length - limit} more` }));
    }
    return el("span", { class: "chips" }, shown);
  };

  /* ================================================= lookup */
  const input = $("#lookup-input");
  const results = $("#lookup-results");
  $("#lookup-examples").append("Try ", ...EXAMPLES.flatMap((d, i) => [
    el("button", { class: "link-btn", type: "button", text: d, onclick: () => { input.value = d; lookup(d); } }),
    i < EXAMPLES.length - 1 ? ", " : ".",
  ]));

  async function findIn(w, cands) {
    for (const c of cands) {
      const shard = (await fetchGz(`data/lookup/${w}/${shardOf(c)}.json.gz`)).e; // {wave, e: {domain: entry}}
      if (Object.prototype.hasOwnProperty.call(shard, c)) return { domain: c, entry: shard[c] };
    }
    return null;
  }

  function resultCard(w, typed, found) {
    const wv = site.waves.find((x) => x.id === w);
    const badge = el("span", { class: "badge", text: wv.in_paper ? `${wv.label} · used in the paper` : wv.label });
    if (!found) {
      return el("div", { class: "result-card" },
        el("div", { class: "r-head" }, el("span", { class: "r-domain", text: typed }), badge),
        el("p", { class: "muted", style: { margin: "8px 0 0" } },
          `Not in the Tranco top million used for this scan (list ${wv.tranco.list_id}, ${wv.tranco.list_date}). `,
          "The list ranks registrable domains such as bbc.co.uk, not subdomains or pages."));
    }
    const [rank, u, b = [], p = []] = found.entry;
    const retrieved = found.entry.length >= 2;
    const url = !retrieved ? null : typeof u === "number" ? URL_TPL[u](found.domain) : u;
    let host = "";
    try { host = url ? new URL(url).hostname : ""; } catch (e) { host = ""; }
    const elsewhere = url && host && host !== found.domain && !host.endsWith(`.${found.domain}`);
    const rows = [
      el("dt", { text: "Rank" }), el("dd", { text: `#${fmtInt(rank)} on the list · tranche ${trancheOf(rank)}` }),
      el("dt", { text: "robots.txt" }),
      el("dd", {}, retrieved
        ? [el("a", { href: url, rel: "noopener nofollow", target: "_blank", text: url }), " (live) · ",
          el("a", { href: `https://web.archive.org/web/${wv.wayback_timestamp || "2024"}/${url}`, rel: "noopener nofollow", target: "_blank", text: "archived copy from around the scan" })]
        : "None retrieved: the site returned no robots.txt file when it was visited."),
    ];
    if (retrieved && (b.length || p.length)) {
      rows.push(el("dt", { text: "At a glance" }), el("dd", {}, barcode(b, p, bc, { cell: 6, h: 22 }),
        el("div", { class: "small muted", style: { marginTop: "4px" }, text: "One cell per AI user-agent string, most-blocked on the left: tall = blocked, short = permitted." })));
    }
    if (retrieved) {
      rows.push(
        el("dt", {}, el("i", { class: "key blocked", style: { marginRight: "6px" } }), "Blocks"),
        el("dd", {}, b.length ? chips(b, "blocked") : el("span", { class: "muted", text: "none of the 56" })),
        el("dt", {}, el("i", { class: "key permitted", style: { marginRight: "6px" } }), "Permits"),
        el("dd", {}, p.length ? chips(p, "permitted") : el("span", { class: "muted", text: "none of the 56" })));
    }
    const notes = [];
    if (found.domain !== typed) notes.push(`Showing ${found.domain}: the list ranks registrable domains, so “${typed}” was matched to it.`);
    if (elsewhere) notes.push(`The visit redirected, so the robots.txt came from ${host}. The scan recorded that file for ${found.domain}.`);
    if (retrieved && !b.length && !p.length) notes.push("This robots.txt names none of the 56 AI user-agent strings. Rules written for all crawlers (User-agent: *) still apply to AI bots, but the study does not count them.");
    return el("div", { class: "result-card" },
      el("div", { class: "r-head" }, el("span", { class: "r-domain", text: found.domain }), badge),
      el("dl", {}, rows),
      b.length ? el("button", { class: "btn small", type: "button", style: { marginTop: "12px" }, text: "Which other sites use exactly this blocklist?",
        onclick: () => openSite({ wave: w, rank }) }) : null,
      notes.length ? el("ul", { class: "footnotes", style: { marginTop: "12px" } }, notes.map((n) => el("li", { text: n }))) : null);
  }

  async function lookup(raw) {
    const typed = (raw || "").trim();
    if (!typed) { results.replaceChildren(); updateParam("q", null); return; }
    const cands = domainCandidates(typed);
    if (!cands.length) return;
    results.replaceChildren(el("div", { class: "loading", text: "Looking up…" }));
    updateParam("q", cands[0]);
    try {
      const found = await Promise.all(waves.map((w) => findIn(w.id, cands)));
      results.replaceChildren(el("div", { class: waves.length > 1 ? "split-tables" : null, style: { marginTop: "4px" } },
        waves.map((w, i) => resultCard(w.id, cands[0], found[i]))));
      results.append(el("p", { class: "small muted", style: { margin: "10px 0 0" } },
        "Blocked = the robots.txt parser says the bot may not fetch the site's front page (/). Permitted = the file names the bot and lets it fetch /. ",
        el("a", { href: "methods.html#definitions", text: "Definitions" }), "."));
    } catch (e) {
      showError(results, e);
    }
  }
  $("#lookup-form").addEventListener("submit", (e) => { e.preventDefault(); lookup(input.value); });
  attachSuggest(input, { wave: state.wave, onPick: (d) => lookup(d) });

  /* ================================================= browse */
  const ctl = $("#browse-controls");
  const segW = el("div");
  const q = el("input", { type: "search", placeholder: "Domain contains…", "aria-label": "Filter by domain", style: { minWidth: "180px" } });
  const selBot = el("select", { "aria-label": "Filter by bot" });
  const selStatus = el("select", { "aria-label": "Filter by status" },
    el("option", { value: "any", text: "named (blocked or permitted)" }),
    el("option", { value: "blocked", text: "blocked" }),
    el("option", { value: "permitted", text: "permitted" }));
  const selTranche = el("select", { "aria-label": "Filter by tranche" },
    el("option", { value: "", text: "All ranks" }), ...TRANCHES.map((t) => el("option", { value: t, text: `Ranks ${t}` })));
  const selSort = el("select", { "aria-label": "Sort" },
    el("option", { value: "rank", text: "Sort by rank" }),
    el("option", { value: "nblocked", text: "Most strings blocked" }),
    el("option", { value: "npermitted", text: "Most strings permitted" }));
  const bCSV = el("button", { class: "btn small", type: "button", text: "Download matches (CSV)" });
  ctl.append(...[
    waves.length > 1 ? el("div", { class: "control" }, el("span", { text: "Wave" }), segW) : null,
    q,
    el("div", { class: "control" }, el("span", { text: "Bot" }), selBot, selStatus),
    selTranche, selSort, bCSV].filter(Boolean));
  if (waves.length > 1) {
    segmented(segW, waveOptions(site), state.wave, (w) => { state.wave = w; setWave(w); state.page = 0; fillBotSelect(); renderBrowse(); renderProfile(); }, { label: "Wave" });
  }

  async function fillBotSelect() {
    const totals = new Map((await fetchJSON(`data/${state.wave}/tables.json`)).totals.map((r) => [r.user_agent, r]));
    const opts = ua.order.map((n, i) => ({ n, i, m: totals.get(n)?.mentioned || 0 })).sort((a, b) => b.m - a.m);
    selBot.replaceChildren(el("option", { value: "", text: "Any bot" }),
      ...opts.map((o) => el("option", { value: String(o.i), text: `${o.n} (${fmtInt(o.m)})` })));
    selBot.value = state.bot;
    profileSel.replaceChildren(...[...opts].sort((a, b) => (totals.get(b.n)?.blocked || 0) - (totals.get(a.n)?.blocked || 0))
      .map((o) => el("option", { value: o.n, text: `${o.n} · blocked by ${fmtInt(totals.get(o.n)?.blocked || 0)}` })));
    profileSel.value = state.profile;
  }

  function filterRows(rows) {
    let out = rows;
    if (state.q) out = out.filter((r) => r[1].includes(state.q));
    if (state.bot !== "") {
      const i = Number(state.bot);
      out = out.filter((r) => (state.status === "blocked" ? r[2].includes(i) : state.status === "permitted" ? r[3].includes(i) : r[2].includes(i) || r[3].includes(i)));
    } else if (state.status === "blocked") out = out.filter((r) => r[2].length);
    else if (state.status === "permitted") out = out.filter((r) => r[3].length);
    if (state.tranche) out = out.filter((r) => trancheOf(r[0]) === state.tranche);
    if (state.sort === "nblocked") out = [...out].sort((a, b) => b[2].length - a[2].length || a[0] - b[0]);
    else if (state.sort === "npermitted") out = [...out].sort((a, b) => b[3].length - a[3].length || a[0] - b[0]);
    return out;
  }

  let current = [];
  async function renderBrowse() {
    const data = await fetchGz(`data/${state.wave}/explorer.json.gz`);
    current = filterRows(data.rows);
    const pages = Math.max(1, Math.ceil(current.length / PAGE));
    state.page = Math.min(state.page, pages - 1);
    const slice = current.slice(state.page * PAGE, state.page * PAGE + PAGE);
    $("#browse-count").textContent = `${fmtInt(current.length)} of ${fmtInt(data.rows.length)} sites`;
    const table = el("table", {},
      el("thead", {}, el("tr", {}, el("th", { class: "n", text: "Rank" }), el("th", { text: "Domain" }), el("th", { text: "Rules", title: "One cell per AI user-agent string, most-blocked on the left: tall = blocked, short = permitted" }),
        el("th", {}, el("i", { class: "key blocked", style: { marginRight: "6px" } }), "Blocks"),
        el("th", {}, el("i", { class: "key permitted", style: { marginRight: "6px" } }), "Permits"))),
      el("tbody", {}, slice.map((r) => el("tr", {},
        el("td", { class: "n", text: fmtInt(r[0]) }),
        el("td", {}, el("a", { href: `?q=${encodeURIComponent(r[1])}#lookup`, "data-lookup": r[1], text: r[1] })),
        el("td", {}, barcode(r[2], r[3], bc, { cell: 3, h: 12 })),
        el("td", {}, r[2].length ? chips(r[2], "blocked", CHIP_LIMIT) : el("span", { class: "muted", text: "–" })),
        el("td", {}, r[3].length ? chips(r[3], "permitted", CHIP_LIMIT) : el("span", { class: "muted", text: "–" }))))));
    $("#browse-table").replaceChildren(slice.length ? table : el("p", { class: "muted", style: { padding: "14px" }, text: "No site matches these filters." }));
    const prev = el("button", { class: "btn small", type: "button", text: "← Previous", disabled: state.page === 0 || null, onclick: () => { state.page--; renderBrowse(); $("#browse").scrollIntoView(); } });
    const next = el("button", { class: "btn small", type: "button", text: "Next →", disabled: state.page >= pages - 1 || null, onclick: () => { state.page++; renderBrowse(); $("#browse").scrollIntoView(); } });
    $("#browse-pager").replaceChildren(
      el("span", { text: current.length ? `Showing ${fmtInt(state.page * PAGE + 1)}–${fmtInt(state.page * PAGE + slice.length)} · page ${state.page + 1} of ${fmtInt(pages)}` : "" }),
      el("span", { style: { display: "flex", gap: "6px" } }, prev, next));
  }
  $("#browse-table").addEventListener("click", (e) => {
    const a = e.target.closest("a[data-lookup]");
    if (!a) return;
    e.preventDefault();
    input.value = a.dataset.lookup;
    lookup(a.dataset.lookup);
    $("#lookup").scrollIntoView({ behavior: "smooth" });
  });
  q.addEventListener("input", debounce(() => { state.q = q.value.trim().toLowerCase(); state.page = 0; renderBrowse(); }, 200));
  selBot.addEventListener("change", () => { state.bot = selBot.value; state.page = 0; renderBrowse(); });
  selStatus.addEventListener("change", () => { state.status = selStatus.value; state.page = 0; renderBrowse(); });
  selTranche.addEventListener("change", () => { state.tranche = selTranche.value; state.page = 0; renderBrowse(); });
  selSort.addEventListener("change", () => { state.sort = selSort.value; state.page = 0; renderBrowse(); });
  bCSV.addEventListener("click", () => {
    const names = (idx) => idx.map((i) => ua.order[i]).join("|");
    downloadText(`sites_naming_ai_bots_${state.wave}_filtered.csv`,
      toCSV(["rank", "domain", "tranche", "blocked", "permitted"], current.map((r) => [r[0], r[1], trancheOf(r[0]), names(r[2]), names(r[3])])));
  });

  /* ================================================= bot profiles */
  const profileSel = el("select", { "aria-label": "Choose a bot" });
  $("#bot-controls").append(el("div", { class: "control" }, el("span", { text: "Bot" }), profileSel),
    el("span", { class: "wave-note", text: "Counts are for the wave selected above." }));
  profileSel.addEventListener("change", () => { state.profile = profileSel.value; updateParam("bot", state.profile); renderProfile(); });
  const byTranche = chartCard({ id: "bot-tranche", title: "Share of sites, by tranche", subtitle: "Percent of retrieved robots.txt files in each tranche that block or permit this bot.", height: 280 });

  async function renderProfile() {
    const name = state.profile;
    const w = state.wave;
    const [tables, ov, fd, data] = await Promise.all([
      fetchJSON(`data/${w}/tables.json`), fetchJSON(`data/${w}/overview.json`),
      fetchJSON(`data/${w}/findings.json`), fetchGz(`data/${w}/explorer.json.gz`)]);
    const t = tables.totals.find((r) => r.user_agent === name) || {};
    const meta = ua.byName.get(name) || {};
    const idx = ua.order.indexOf(name);
    const retrieved = ov.summary.robots_retrieved;
    const blockers = data.rows.filter((r) => r[2].includes(idx));
    const co = new Map();
    for (const r of blockers) for (const j of r[2]) if (j !== idx) co.set(j, (co.get(j) || 0) + 1);
    const coTop = [...co.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const sub = fd.substring_effects.filter((x) => x.short === name);
    const files = new Map(ov.table2.map((r) => [r.tranche, r.files]));

    const metaCard = el("article", { class: "card" },
      el("h3", { class: "ua", style: { fontSize: "1.25rem" }, text: name }),
      el("dl", { class: "meta", style: { margin: "10px 0 12px" } },
        el("dt", { text: "Operator" }), el("dd", { text: meta.operator || "–" }),
        el("dt", { text: "Category" }), el("dd", { text: meta.category || "–" }),
        el("dt", { text: "String type" }), el("dd", { text: meta.string_type === "primary" || !meta.variant_of ? (meta.string_type || "–") : `${meta.string_type} of ${meta.variant_of}` }),
        el("dt", { text: "Table 7 note" }), el("dd", { text: meta.note || "–" })),
      el("div", { class: "stat-inline" },
        el("div", {}, el("div", { class: "v num", text: fmtInt(t.mentioned) }), el("div", { class: "l", text: `name it (${fmtPct((t.mentioned || 0) / retrieved, 2)} of files)` })),
        el("div", {}, el("div", { class: "v num", text: fmtInt(t.blocked) }), el("div", { class: "l" }, el("i", { class: "key blocked", style: { marginRight: "6px" } }), "block it")),
        el("div", {}, el("div", { class: "v num", text: fmtInt(t.permitted) }), el("div", { class: "l" }, el("i", { class: "key permitted", style: { marginRight: "6px" } }), "permit it"))),
      sub.length ? el("div", { class: "callout warn" },
        el("strong", { text: "Substring caveat. " }),
        sub.map((x) => `${fmtInt(x.short_named_with_longer)} of the ${fmtInt(x.short_named)} files counted as naming ${name} also contain “${x.longer}”. `).join(""),
        el("a", { href: "methods.html#substring", text: "Why" })) : null);

    const coCard = el("article", { class: "card" },
      el("h3", { text: "Often blocked together with" }),
      el("p", { class: "small muted", text: `Share of the ${fmtInt(blockers.length)} sites that block ${name} which also block each bot.` }),
      coTop.length ? el("div", { style: { display: "grid", gap: "6px" } }, coTop.map(([j, n]) => {
        const share = n / blockers.length;
        return el("div", { style: { display: "grid", gridTemplateColumns: "minmax(120px, 34%) 1fr 52px", gap: "8px", alignItems: "center", fontSize: "0.88rem" } },
          el("span", { class: "ua", text: ua.order[j] }),
          el("span", { style: { background: "var(--grid)", borderRadius: "999px", height: "8px", overflow: "hidden" } },
            el("span", { style: { display: "block", height: "100%", width: `${(100 * share).toFixed(1)}%`, background: "var(--blocked)", borderRadius: "0 4px 4px 0" } })),
          el("span", { class: "num", style: { textAlign: "right" }, text: fmtPct(share, 0) }));
      })) : el("p", { class: "muted", text: "No site blocks this bot." }));

    const top = blockers.slice(0, 15);
    const topCard = el("article", { class: "card" },
      el("h3", { text: "Highest-ranked sites that block it" }),
      top.length ? el("ol", { style: { margin: "8px 0 0", paddingLeft: "22px", columns: "2", columnGap: "24px", fontSize: "0.9rem" } },
        top.map((r) => el("li", {}, el("a", { href: `?q=${encodeURIComponent(r[1])}#lookup`, "data-lookup": r[1], text: r[1] }), el("span", { class: "muted", text: ` #${fmtInt(r[0])}` }))))
        : el("p", { class: "muted", text: "None." }),
      el("button", { class: "link-btn", type: "button", style: { marginTop: "10px" }, text: `Browse all ${fmtInt(blockers.length)} →`,
        onclick: () => { state.bot = String(idx); state.status = "blocked"; selBot.value = state.bot; selStatus.value = "blocked"; state.page = 0; renderBrowse(); $("#browse").scrollIntoView({ behavior: "smooth" }); } }));

    $("#bot-profile").replaceChildren(
      el("div", { class: "grid cols-2" }, metaCard, byTranche.card),
      el("div", { class: "grid cols-2", style: { marginTop: "16px" } }, coCard, topCard));
    $("#bot-profile").querySelectorAll("a[data-lookup]").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault(); input.value = a.dataset.lookup; lookup(a.dataset.lookup); $("#lookup").scrollIntoView({ behavior: "smooth" });
    }));

    const rows = TRANCHES.map((tr) => ({ tr, files: files.get(tr), b: t[`blocked_${tr}`] || 0, p: t[`permitted_${tr}`] || 0 }));
    byTranche.subEl.textContent = `Percent of retrieved robots.txt files in each tranche that block or permit ${name}.`;
    registerRender("bot-tranche", () => renderChart(byTranche.setPanes([{ key: name }])[0], {
      chart: { type: "column" },
      xAxis: { categories: TRANCHES, title: { text: "Tranche (Tranco rank)" } },
      yAxis: { min: 0, title: { text: "Share of retrieved files" }, labels: { format: "{value}%" } },
      legend: { enabled: true, align: "left", verticalAlign: "top", margin: 4 },
      tooltip: {
        shared: true,
        formatter() {
          const r = rows[this.points[0].point.index];
          return `<div class="tt-h">Ranks ${esc(r.tr)}</div><div class="tt-sub">${fmtInt(r.files)} files retrieved</div>` + this.points.map((p) =>
            `<div class="tt-row">${swatch(p.color)}<span class="tt-name">${esc(p.series.name)}</span><b>${p.y.toFixed(2)}%</b><span class="tt-muted">${fmtInt(p.series.index === 0 ? r.b : r.p)}</span></div>`).join("");
        },
      },
      series: [
        { name: `Block ${name}`, color: css("--blocked"), data: rows.map((r) => +((100 * r.b) / r.files).toFixed(3)) },
        { name: `Permit ${name}`, color: css("--permitted"), data: rows.map((r) => +((100 * r.p) / r.files).toFixed(3)) },
      ],
    }));
    byTranche.setData({
      columns: ["tranche", "files_retrieved", "blocked", "pct_blocked", "permitted", "pct_permitted"],
      rows: rows.map((r) => [r.tr, r.files, r.b, +((100 * r.b) / r.files).toFixed(3), r.p, +((100 * r.p) / r.files).toFixed(3)]),
      format: [null, fmtInt, fmtInt, (v) => `${v.toFixed(2)}%`, fmtInt, (v) => `${v.toFixed(2)}%`],
      filename: `${name}_by_tranche_${w}.csv`,
    });
  }

  await fillBotSelect();
  await Promise.all([renderBrowse(), renderProfile()]);
  const q0 = params.get("q");
  if (q0) { input.value = q0; await lookup(q0); }
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

main().catch((e) => showError($("#main"), e));
