import {
  initPage, loadSite, loadUA, fetchJSON, el, $, getWave, setWave, waveOptions, segmented, chartCard,
  registerRender, renderChart, css, fmtInt, fmtPct, fmtCompact, showError, esc, swatch, chip, currentTheme,
} from "./core.js";
import { galaxy } from "./viz.js";

initPage();

const ttHead = (title, sub) => `<div class="tt-h">${esc(title)}</div>${sub ? `<div class="tt-sub">${esc(sub)}</div>` : ""}`;
const ttRow = (color, name, value, extra = "", mono = false) =>
  `<div class="tt-row">${color ? swatch(color) : ""}<span class="tt-name${mono ? " mono" : ""}">${esc(name)}</span><b>${value}</b>${extra ? `<span class="tt-muted">${esc(extra)}</span>` : ""}</div>`;
const monoLabels = () => ({ style: { fontFamily: css("--mono"), fontSize: "11.5px", color: css("--ink-2") } });
const sectionHead = (id, title, lede) => el("div", { class: "section-head", id: null },
  el("div", {}, el("h2", { id: `${id}-h`, text: title }), lede ? el("p", { class: "muted", style: { margin: "4px 0 0", maxWidth: "820px" }, text: lede }) : null));
const lookupLink = (d) => el("a", { href: `explore.html?q=${encodeURIComponent(d)}#lookup`, text: d });

async function main() {
  const [site, ua] = await Promise.all([loadSite(), loadUA()]);
  let wave = getWave(site);
  const seg = el("div");
  const note = el("span", { class: "wave-note" });
  $("#controls").append(...[site.waves.length > 1 ? el("div", { class: "control" }, el("span", { text: "Wave" }), seg) : null, note].filter(Boolean));
  segmented(seg, waveOptions(site), wave, (w) => { wave = w; setWave(w); draw(); }, { label: "Wave" });

  async function draw() {
    const w = site.waves.find((x) => x.id === wave);
    note.textContent = `${w.label} · ${fmtInt(w.summary.robots_retrieved)} robots.txt files`;
    const [fd, ov] = await Promise.all([fetchJSON(`data/${wave}/findings.json`), fetchJSON(`data/${wave}/overview.json`)]);
    const S = (id, ...kids) => el("section", { id, "aria-labelledby": `${id}-h` }, ...kids);
    const galaxyHost = el("div", {}, el("div", { class: "loading", text: "Loading…" }));
    $("#sections").replaceChildren(
      S("user-agents", sectionHead("user-agents", "Every bot, blocked and permitted", "A few names draw most of the blocking. Training crawlers lead; general-purpose crawlers such as Applebot and facebookexternalhit are more often permitted."), userAgents(fd)),
      S("operators", sectionHead("operators", "By company", "Sites that block or permit at least one of a company's user agents."), operators(fd)),
      S("blocklists", sectionHead("blocklists", "How long are the lists?", null), listSizes(fd)),
      S("galaxy", sectionHead("galaxy", "Every blocking site, one dot each", `Each of the ${fmtInt(fd.blocklist_size.sites)} sites that block an AI bot, placed by its rank and the length of its list. A dense run along a row can be one list shared by many sites; hover a dot to light up every site that blocks exactly the same strings.`), galaxyHost),
      S("templates", sectionHead("templates", "Copied lists", null), templates(fd)),
      S("spike", sectionHead("spike", fd.spike && fd.spike.found ? `The spike near rank ${Math.round(fd.spike.template.peak_bin_start / 10000) * 10}K` : "Is there a rank spike?", null), spike(fd)),
      S("popularity", sectionHead("popularity", "Popular sites block every bot more often", null), popularity(fd)),
      S("vendors", sectionHead("vendors", "How sites name each company's bots", null), vendors(fd)),
      S("tld", sectionHead("tld", "Blocking by top-level domain", null), tld(fd)),
      S("co-blocking", sectionHead("co-blocking", "Which bots are blocked together", null), coBlocking(fd)),
      S("serving", sectionHead("serving", "Where the robots.txt files came from", null), serving(fd, ov)));
    galaxy(galaxyHost, { wave }).catch((e) => showError(galaxyHost, e));
    if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
  }

  /* ------------------------------------------------------------ every bot */
  function userAgents(fd) {
    let showAll = false;
    const segN = el("div");
    const card = chartCard({
      id: "ua-chart", title: "Sites blocking (left) and permitting (right) each user-agent string",
      subtitle: "Sorted by the number of sites that block the string.",
      controls: el("div", { class: "chart-controls" }, segN),
    });
    const rows = [...fd.user_agents].sort((a, b) => b.blocked - a.blocked || b.permitted - a.permitted);
    const draw = () => {
      const shown = showAll ? rows : rows.slice(0, 25);
      const h = shown.length * 21 + 100;
      registerRender("ua-chart", () => renderChart(card.setPanes([{ key: "ua", height: h }])[0], {
        chart: { type: "bar" },
        xAxis: { categories: shown.map((r) => r.user_agent), labels: monoLabels(), lineWidth: 0, tickLength: 0 },
        yAxis: {
          title: { text: "Sites" }, labels: { formatter() { return fmtCompact(Math.abs(this.value)); } },
          plotLines: [{ value: 0, color: css("--axis"), width: 1, zIndex: 3 }],
        },
        legend: { enabled: true, align: "left", verticalAlign: "top", margin: 4 },
        plotOptions: { series: { stacking: "normal" }, bar: { pointPadding: 0.06, groupPadding: 0.06 } },
        tooltip: {
          shared: true,
          formatter() {
            const r = shown[this.points[0].point.index];
            return ttHead(r.user_agent, `${r.operator} · ${r.category}`) +
              ttRow(css("--blocked"), "Block it", fmtInt(r.blocked)) +
              ttRow(css("--permitted"), "Permit it", fmtInt(r.permitted)) +
              ttRow(null, "Name it", fmtInt(r.mentioned), r.mentioned ? `${fmtPct(r.blocked_share_of_mentions, 0)} of those block` : "");
          },
        },
        series: [
          { name: "Block", color: css("--blocked"), data: shown.map((r) => -r.blocked) },
          { name: "Permit", color: css("--permitted"), data: shown.map((r) => r.permitted) },
        ],
      }));
    };
    segmented(segN, [{ value: false, label: "Top 25" }, { value: true, label: "All 56" }], showAll, (v) => { showAll = v; draw(); }, { label: "How many" });
    draw();
    const totalBlocks = rows.reduce((n, r) => n + r.blocked, 0);
    const top5 = rows.slice(0, 5).reduce((n, r) => n + r.blocked, 0);
    card.setData({
      columns: ["user_agent", "operator", "category", "blocked", "permitted", "mentioned", "blocked_share_of_mentions"],
      rows: rows.map((r) => [r.user_agent, r.operator, r.category, r.blocked, r.permitted, r.mentioned, r.blocked_share_of_mentions]),
      format: [null, null, null, fmtInt, fmtInt, fmtInt, (v) => (v === null ? "–" : fmtPct(v, 0))],
      filename: "user_agents_blocked_permitted.csv",
    });
    card.capEl.replaceChildren(`The five most-blocked strings account for ${fmtPct(top5 / totalBlocks, 0)} of all ${fmtInt(totalBlocks)} site–string block rules. Some permit counts are inflated by substring matching (Applebot, Omgili, GoogleOther); `,
      el("a", { href: "methods.html#substring", text: "see Methods" }), ".");
    return card.card;
  }

  /* ------------------------------------------------------------ operators */
  function operators(fd) {
    const card = chartCard({ id: "operators-chart", title: "Sites blocking or permitting any of a company's bots", subtitle: "Top 15 companies by sites blocking." });
    const rows = [...fd.operators].sort((a, b) => b.sites_blocking_any - a.sites_blocking_any).slice(0, 15);
    registerRender("operators-chart", () => renderChart(card.setPanes([{ key: "op", height: rows.length * 34 + 90 }])[0], {
      chart: { type: "bar" },
      xAxis: { categories: rows.map((r) => r.operator), lineWidth: 0, tickLength: 0 },
      yAxis: { title: { text: "Sites" }, labels: { formatter() { return fmtCompact(this.value); } } },
      legend: { enabled: true, align: "left", verticalAlign: "top", margin: 4 },
      tooltip: {
        shared: true,
        formatter() {
          const r = rows[this.points[0].point.index];
          return ttHead(r.operator, r.user_agents.join(", ")) +
            ttRow(css("--blocked"), "Block ≥1 of its bots", fmtInt(r.sites_blocking_any)) +
            ttRow(css("--permitted"), "Permit ≥1 of its bots", fmtInt(r.sites_permitting_any)) +
            ttRow(null, "Name ≥1 of its bots", fmtInt(r.sites_mentioning_any));
        },
      },
      series: [
        { name: "Block ≥1 of its bots", color: css("--blocked"), data: rows.map((r) => r.sites_blocking_any) },
        { name: "Permit ≥1 of its bots", color: css("--permitted"), data: rows.map((r) => r.sites_permitting_any) },
      ],
    }));
    card.setData({
      columns: ["operator", "user_agents", "sites_blocking_any", "sites_permitting_any", "sites_mentioning_any"],
      rows: fd.operators.map((r) => [r.operator, r.user_agents.join("|"), r.sites_blocking_any, r.sites_permitting_any, r.sites_mentioning_any]),
      format: [null, (v) => v.replaceAll("|", ", "), fmtInt, fmtInt, fmtInt], filename: "operators.csv",
    });
    card.capEl.textContent = "A site counts once per company even if it names several of that company's strings (for OpenAI: GPTBot, ChatGPT-User, OAI-SearchBot).";
    return card.card;
  }

  /* ------------------------------------------------------------ list sizes */
  function listSizes(fd) {
    let kind = "blocked", scale = "logarithmic";
    const segK = el("div"), segS = el("div");
    const card = chartCard({
      id: "sizes-chart", title: "Number of strings each site blocks",
      subtitle: "Sites by the number of the 56 strings their robots.txt blocks.",
      controls: el("div", { class: "chart-controls" }, segK, segS),
    });
    const draw = () => {
      const d = kind === "blocked" ? fd.blocklist_size : fd.permitlist_size;
      const tpl = kind === "blocked" ? fd.templates.top_multi : fd.templates.permit_top_multi;
      const dist = new Map(d.distribution);
      const label = new Map();
      for (const t of tpl) {
        const n = dist.get(t.n_user_agents) || 0;
        if (t.sites >= 100 && t.sites >= 0.3 * n && !label.has(t.n_user_agents)) label.set(t.n_user_agents, t);
      }
      const color = kind === "blocked" ? css("--blocked") : css("--permitted");
      card.card.querySelector("h3").textContent = kind === "blocked" ? "Number of strings each site blocks" : "Number of strings each site permits";
      card.subEl.textContent = `Sites by the number of the 56 strings their robots.txt ${kind === "blocked" ? "blocks" : "permits"}. Labelled bars are mostly one copied list (example site shown).`;
      registerRender("sizes-chart", () => renderChart(card.setPanes([{ key: kind, height: 340 }])[0], {
        chart: { type: "column" },
        xAxis: { title: { text: `Strings ${kind}` }, allowDecimals: false, min: 0.5, tickInterval: 5 },
        yAxis: { type: scale, title: { text: scale === "logarithmic" ? "Sites (log scale)" : "Sites" }, min: scale === "logarithmic" ? 1 : 0 },
        tooltip: {
          formatter() {
            const t = label.get(this.x);
            return ttHead(`${this.x} string${this.x === 1 ? "" : "s"} ${kind}`) + ttRow(color, "Sites", fmtInt(this.y)) +
              (t ? `<div class="tt-sub" style="margin-top:4px">${fmtInt(t.sites)} share one exact list, e.g. ${esc(t.examples.slice(0, 3).join(", "))}</div>` : "");
          },
        },
        plotOptions: { column: { pointPadding: 0.04, groupPadding: 0.02, maxPointWidth: 18 } },
        series: [{
          name: "Sites", color, data: d.distribution.map(([k, n]) => ({
            x: k, y: n,
            dataLabels: label.has(k) ? { enabled: true, format: label.get(k).examples[0], rotation: -50, align: "left", x: 2, y: -6, crop: false, overflow: "allow", style: { fontSize: "10.5px", fontWeight: "500", color: css("--ink-2"), textOutline: "none" } } : undefined,
          })),
        }],
      }));
      card.setData({ columns: [`strings_${kind}`, "sites"], rows: d.distribution, format: [null, fmtInt], filename: `${kind}_list_sizes.csv` });
    };
    segmented(segK, [{ value: "blocked", label: "Blocklists" }, { value: "permitted", label: "Permit lists" }], kind, (v) => { kind = v; draw(); }, { label: "List" });
    segmented(segS, [{ value: "logarithmic", label: "Log scale" }, { value: "linear", label: "Linear" }], scale, (v) => { scale = v; draw(); }, { label: "Scale" });
    draw();
    const b = fd.blocklist_size;
    card.capEl.textContent = `${fmtInt(b.exactly_one)} of the ${fmtInt(b.sites)} blocking sites block exactly one string (median ${b.median}); ${fmtInt(b.ten_or_more)} block ten or more. ${fmtInt(fd.headline.block_and_permit)} sites block some strings and permit others.`;
    return card.card;
  }

  /* ------------------------------------------------------------ templates */
  function templates(fd) {
    let kind = "blocked";
    const segK = el("div");
    const body = el("div", { class: "matrix" });
    const sub = el("p", { class: "subtitle" });
    const lede = el("p", { class: "muted", style: { maxWidth: "820px" } });
    const wrap = el("div", { class: "chart-card" },
      el("header", {}, el("div", {}, el("h3", { text: "The most common identical lists naming three or more strings" }), sub),
        el("div", { class: "tools" }, segK)),
      body);
    const draw = () => {
      const T = kind === "blocked" ? fd.templates.top_multi : fd.templates.permit_top_multi;
      const status = kind === "blocked" ? "blocked" : "permitted";
      const t = fd.templates;
      lede.textContent = kind === "blocked"
        ? `Many sites copy their AI rules. Of the ${fmtInt(t.multi_sites)} sites that block three or more strings, ${fmtPct(t.multi_share_in_sets_used_by_10plus, 0)} use exactly the same list as at least nine others, and ${fmtPct(t.multi_share_in_sets_used_by_100plus, 0)} share theirs with 99 or more. The lists travel through publishers' networks, hosting platforms and published blocklists.`
        : `Permit lists are copied even more: ${fmtPct(t.permit_multi_share_in_sets_used_by_10plus, 0)} of the ${fmtInt(t.permit_multi_sites)} sites that permit three or more strings share an exact list with at least nine others, largely because sites on one platform or company network serve the same file.`;
      sub.textContent = `Each row is one exact list; a dot marks a bot it ${kind === "blocked" ? "blocks" : "permits"}. Examples are the highest-ranked sites using it.`;
      const freq = new Map();
      for (const r of T) for (const u of r.user_agents) freq.set(u, (freq.get(u) || 0) + 1);
      const cols = [...freq.keys()].sort((a, b) => freq.get(b) - freq.get(a) || ua.order.indexOf(a) - ua.order.indexOf(b));
      const max = Math.max(...T.map((r) => r.sites));
      const dot = kind === "blocked" ? css("--blocked") : css("--permitted");
      body.replaceChildren(el("table", {},
        el("thead", {}, el("tr", {},
          el("th", { class: "n", text: "Sites" }),
          el("th", { text: "Highest-ranked sites using it" }),
          el("th", { text: "Top TLD" }),
          el("th", { class: "n", text: "Strings" }),
          ...cols.map((c) => el("th", { class: "rot", title: c }, el("div", { text: c }))))),
        el("tbody", {}, T.map((r) => el("tr", {},
          el("td", { class: "bar n" }, el("span", { class: "barfill", style: { width: `${(64 * r.sites) / max}px`, background: dot } }), fmtInt(r.sites)),
          el("td", { class: "ex" }, r.examples.slice(0, 3).flatMap((d, i) => [i ? ", " : "", lookupLink(d)])),
          el("td", { style: { whiteSpace: "nowrap" }, text: `.${r.top_tld} ${fmtPct(r.top_tld_share, 1)}` }),
          el("td", { class: "n", text: String(r.n_user_agents) }),
          ...cols.map((c) => el("td", { class: "dot", title: r.user_agents.includes(c) ? `${c}: ${status}` : null },
            r.user_agents.includes(c) ? el("i", { style: kind === "blocked" ? { background: dot } : { background: "transparent", boxShadow: `inset 0 0 0 1.5px ${dot}` } }) : null)))))));
    };
    segmented(segK, [{ value: "blocked", label: "Blocklists" }, { value: "permitted", label: "Permit lists" }], kind, (v) => { kind = v; draw(); }, { label: "List" });
    draw();
    return el("div", {}, lede, wrap);
  }

  /* ------------------------------------------------------------ spike */
  function spike(fd) {
    const sp = fd.spike;
    if (!sp || !sp.template) {
      const t = (sp && sp.test) || {};
      return el("p", { class: "muted", style: { maxWidth: "820px" } },
        "In this scan no single copied list forms a tight cluster in the ranks, so Figures 1 and 2 have no spike like the one at rank 190K in 2024. ",
        t.peak_bin_start != null ? `The 1,000-rank bin past rank 100,000 with the highest blocking share starts at rank ${fmtInt(t.peak_bin_start + 1)}, at ${fmtPct(t.peak_bin_rate)} against a median bin of ${fmtPct(t.median_bin_rate_past_100k)}.` : "");
    }
    const t = sp.template;
    const card = chartCard({
      id: "spike-chart", title: `Blocking share by 1,000-rank bin, ranks ${fmtInt(sp.window[0])}–${fmtInt(sp.window[1])}`,
      subtitle: "Share of retrieved robots.txt files that block at least one bot, split into sites using the spike's exact list and all other blocking sites.",
      height: 320,
    });
    const rows = sp.bins; // [start, retrieved, blocking, using template]
    registerRender("spike-chart", () => renderChart(card.setPanes([{ key: "spike" }])[0], {
      chart: { type: "column" },
      xAxis: { title: { text: "Tranco rank" }, labels: { formatter() { return fmtCompact(this.value); } } },
      yAxis: { min: 0, title: { text: "Share of retrieved files" }, labels: { format: "{value}%" }, reversedStacks: false },
      legend: { enabled: true, align: "left", verticalAlign: "top", margin: 4 },
      plotOptions: { column: { stacking: "normal", pointPadding: 0.1, groupPadding: 0, borderRadius: 0, maxPointWidth: 40 } },
      tooltip: {
        shared: true,
        formatter() {
          const r = rows[this.points[0].point.index];
          return ttHead(`Ranks ${fmtInt(r[0] + 1)}–${fmtInt(r[0] + 1000)}`, `${fmtInt(r[1])} files retrieved`) +
            ttRow(css("--blocked"), "Using the spike's list", fmtInt(r[3])) +
            ttRow(css("--permitted"), "Other blocking sites", fmtInt(r[2] - r[3])) +
            ttRow(null, "Block ≥1 bot", fmtPct(r[2] / r[1]));
        },
      },
      series: [
        { name: "Sites using the spike's exact list", color: css("--blocked"), data: rows.map((r) => [r[0] + 500, r[1] ? (100 * r[3]) / r[1] : null]) },
        { name: "Other sites blocking ≥1 bot", color: css("--permitted"), data: rows.map((r) => [r[0] + 500, r[1] ? (100 * (r[2] - r[3])) / r[1] : null]) },
      ],
    }));
    card.setData({
      columns: ["rank_from", "rank_to", "retrieved", "blocking_any", "using_template"],
      rows: rows.map((r) => [r[0] + 1, r[0] + 1000, r[1], r[2], r[3]]), format: [fmtInt, fmtInt, fmtInt, fmtInt, fmtInt], filename: "spike_bins.csv",
    });
    card.capEl.replaceChildren(
      `Peak bin: ranks ${fmtInt(t.peak_bin_start + 1)}–${fmtInt(t.peak_bin_start + 1000)}, where ${fmtPct(t.peak_bin_rate)} of files block a bot and ${fmtInt(t.peak_bin_sites_with_template)} of them use this list.`);
    return el("div", {},
      el("p", { class: "muted", style: { maxWidth: "820px" } },
        `Figures 1 and 2 show a sharp jump near rank ${Math.round(t.peak_bin_start / 1000)}K. It comes from ${fmtInt(t.sites)} sites, ${fmtPct(t.top_tld_share, 1)} of them .${t.top_tld}, ranked ${fmtInt(t.rank_min)}–${fmtInt(t.rank_max)}, whose robots.txt files block exactly the same ${t.n_user_agents} strings. Their names (such as ${t.examples.slice(0, 4).join(", ")}) and tight rank range suggest one operator's network of sites.`),
      el("div", { class: "chips", style: { margin: "0 0 14px" } }, t.user_agents.map((u) => chip(u, "blocked"))),
      card.card,
      el("p", { class: "small muted" }, "Examples: ", ...t.examples.flatMap((d, i) => [i ? ", " : "", lookupLink(d)])));
  }

  /* ------------------------------------------------------------ popularity */
  function popularity(fd) {
    const card = chartCard({
      id: "popularity-chart", title: "Block rate among the top 10,000 sites vs. sites ranked 100K–1M",
      subtitle: "Share of retrieved robots.txt files that block each bot. The 15 most-blocked strings, sorted by the top-10K rate.",
    });
    const rows = [...fd.user_agents].sort((a, b) => b.blocked - a.blocked).slice(0, 15).sort((a, b) => b.block_rate_top10k - a.block_rate_top10k);
    registerRender("popularity-chart", () => {
      const conn = [];
      rows.forEach((r, i) => { conn.push([i, 100 * r.block_rate_100k_1m], [i, 100 * r.block_rate_top10k], [i, null]); });
      renderChart(card.setPanes([{ key: "pop", height: rows.length * 30 + 100 }])[0], {
        chart: { inverted: true },
        xAxis: { categories: rows.map((r) => r.user_agent), labels: monoLabels(), lineWidth: 0, tickLength: 0, gridLineWidth: 1, gridLineColor: css("--grid") },
        yAxis: { min: 0, title: { text: "Share of retrieved files that block the bot" }, labels: { format: "{value}%" }, gridLineWidth: 0 },
        legend: { enabled: true, align: "left", verticalAlign: "top", margin: 4 },
        tooltip: {
          shared: false,
          formatter() {
            const r = rows[this.point.x];
            return ttHead(r.user_agent, r.operator) +
              ttRow(css("--blocked"), "Top 10,000", fmtPct(r.block_rate_top10k, 2)) +
              ttRow(css("--ink-3"), "10K–100K", fmtPct(r.block_rate_10k_100k, 2)) +
              ttRow(css("--permitted"), "100K–1M", fmtPct(r.block_rate_100k_1m, 2)) +
              `<div class="tt-sub" style="margin-top:4px">${r.popularity_ratio ? `${r.popularity_ratio.toFixed(1)}× more common at the top` : ""}</div>`;
          },
        },
        series: [
          { type: "line", name: "gap", data: conn, color: css("--axis"), lineWidth: 1.25, enableMouseTracking: false, showInLegend: false, marker: { enabled: false } },
          { type: "scatter", name: "Ranks 100K–1M", color: css("--permitted"), data: rows.map((r, i) => [i, 100 * r.block_rate_100k_1m]), marker: { radius: 5.5 } },
          { type: "scatter", name: "Top 10,000", color: css("--blocked"), data: rows.map((r, i) => [i, 100 * r.block_rate_top10k]), marker: { radius: 5.5 } },
        ],
      });
    });
    card.setData({
      columns: ["user_agent", "block_rate_top10k", "block_rate_10k_100k", "block_rate_100k_1m", "popularity_ratio"],
      rows: fd.user_agents.map((r) => [r.user_agent, r.block_rate_top10k, r.block_rate_10k_100k, r.block_rate_100k_1m, r.popularity_ratio]),
      format: [null, (v) => fmtPct(v, 2), (v) => fmtPct(v, 2), (v) => fmtPct(v, 2), (v) => (v === null ? "–" : `${v.toFixed(2)}×`)],
      filename: "block_rate_by_popularity.csv",
    });
    const ratios = rows.filter((r) => r.popularity_ratio !== null);
    const med = ratios.map((r) => r.popularity_ratio).sort((a, b) => a - b)[Math.floor(ratios.length / 2)];
    const flat = [...ratios].sort((a, b) => a.popularity_ratio - b.popularity_ratio)[0];
    card.capEl.textContent = `For the typical bot shown, blocking is about ${med.toFixed(1)}× as common among the top 10,000 sites as among sites ranked 100,000 to 1,000,000. ${flat.user_agent} is the flattest (${flat.popularity_ratio.toFixed(1)}×): its blocking is spread more evenly down the list.`;
    return card.card;
  }

  /* ------------------------------------------------------------ vendors */
  function vendors(fd) {
    const combo = (id, title, data, key, keyLabel) => {
      const card = chartCard({ id, title, subtitle: `Sites by the exact set of the company's strings they block.`, height: data.length * 34 + 90 });
      const cats = data.map((c) => c.blocked.join(" + "));
      registerRender(id, () => renderChart(card.setPanes([{ key: id }])[0], {
        chart: { type: "bar" },
        xAxis: { categories: cats, labels: monoLabels(), lineWidth: 0, tickLength: 0 },
        yAxis: { title: { text: "Sites" }, labels: { formatter() { return fmtCompact(this.value); } }, reversedStacks: false },
        legend: { enabled: true, align: "left", verticalAlign: "top", margin: 4 },
        plotOptions: { series: { stacking: "normal" } },
        tooltip: { formatter() { return ttHead(this.x) + ttRow(this.color, "Sites", fmtInt(this.y)); } },
        series: [
          { name: `Includes ${key}`, color: css("--blocked"), data: data.map((c) => (c.blocked.includes(key) ? c.sites : null)) },
          { name: keyLabel, color: css("--context"), data: data.map((c) => (c.blocked.includes(key) ? null : c.sites)) },
        ],
      }));
      card.setData({ columns: ["blocked_set", "sites"], rows: data.map((c) => [c.blocked.join("|"), c.sites]), format: [(v) => v.replaceAll("|", " + "), fmtInt], filename: `${id}.csv` });
      return card;
    };
    const a = combo("anthropic-combos", "Anthropic: anthropic-ai, Claude-Web, ClaudeBot", fd.anthropic_combos, "ClaudeBot", "Older strings only");
    const o = combo("openai-combos", "OpenAI: GPTBot, ChatGPT-User, OAI-SearchBot", fd.openai_combos, "GPTBot", "Not GPTBot");
    const legacy = fd.anthropic_combos.filter((c) => !c.blocked.includes("ClaudeBot")).reduce((n, c) => n + c.sites, 0);
    const anthAll = fd.anthropic_combos.reduce((n, c) => n + c.sites, 0);
    a.capEl.textContent = `${fmtInt(legacy)} of ${fmtInt(anthAll)} sites that block an Anthropic string name only the older ones; Table 7 lists ClaudeBot as Anthropic's primary crawler and Claude-Web as superseded by it. (The capitalized "Anthropic-ai" variant is left out here.)`;
    const tv = fd.training_vs_search;
    o.capEl.textContent = `Of the ${fmtInt(tv.gptbot_blocked)} sites blocking GPTBot (training), ${fmtInt(tv.gptbot_blocked_oai_searchbot_not_named)} do not name OAI-SearchBot (search) at all, ${fmtInt(tv.gptbot_blocked_oai_searchbot_blocked)} block it too, and ${fmtInt(tv.gptbot_blocked_oai_searchbot_permitted)} permit it.`;
    return el("div", {},
      el("p", { class: "muted", style: { maxWidth: "820px" } }, "Companies run several crawlers with different jobs (training, search, fetching on a user's request) and have renamed them over time. A site's list shows which names it knew about."),
      el("div", { class: "grid cols-2" }, a.card, o.card),
      el("div", { class: "stat-inline" },
        el("div", {}, el("div", { class: "v num", text: fmtInt(tv.applebot_extended_blocked) }), el("div", { class: "l", text: "sites block Applebot-Extended, Apple's AI-training opt-out token" })),
        el("div", {}, el("div", { class: "v num", text: fmtInt(tv.applebot_extended_blocked_applebot_permitted) }), el("div", { class: "l", text: "of them are recorded as permitting Applebot (search). Substring matching can produce this pattern, so treat it as an upper bound." })),
        el("div", {}, el("div", { class: "v num", text: fmtInt(tv.gptbot_blocked_oai_searchbot_permitted) }), el("div", { class: "l", text: "sites block GPTBot but explicitly permit OAI-SearchBot" }))));
  }

  /* ------------------------------------------------------------ TLD */
  function tld(fd) {
    let mode = "raw";
    const segM = el("div");
    const card = chartCard({
      id: "tld-chart", title: "Share of retrieved robots.txt files that block at least one bot, by top-level domain",
      subtitle: `The ${fd.tld.rows.length} largest top-level domains (at least 1,000 retrieved files each).`,
      controls: el("div", { class: "chart-controls" }, segM),
    });
    const draw = () => {
      const k = mode === "raw" ? "block_rate" : "block_rate_popularity_adjusted";
      const rows = [...fd.tld.rows].sort((a, b) => b[k] - a[k]);
      registerRender("tld-chart", () => renderChart(card.setPanes([{ key: mode, height: rows.length * 22 + 100 }])[0], {
        chart: { type: "bar", marginTop: 26 }, // room above the bars for the reference line's label
        xAxis: { categories: rows.map((r) => `.${r.tld}`), labels: monoLabels(), lineWidth: 0, tickLength: 0 },
        yAxis: {
          min: 0, title: { text: "Share blocking ≥1 AI bot" }, labels: { format: "{value}%" },
          plotLines: [{ value: 100 * fd.tld.overall_block_rate, color: css("--ink-2"), width: 1, dashStyle: "ShortDash", zIndex: 4,
            label: { text: `all retrieved files ${fmtPct(fd.tld.overall_block_rate)}`, rotation: 0, y: -6, x: 4, style: { color: css("--ink-2"), fontSize: "11px" } } }],
        },
        tooltip: {
          formatter() {
            const r = rows[this.point.index];
            return ttHead(`.${r.tld}`, `${fmtInt(r.sites)} files retrieved`) +
              ttRow(css("--blocked"), "Block ≥1 bot", fmtPct(r.block_rate)) +
              ttRow(css("--permitted"), "Permit ≥1 bot", fmtPct(r.permit_rate)) +
              ttRow(null, "Adjusted for popularity", fmtPct(r.block_rate_popularity_adjusted)) +
              ttRow(null, "Share in top 100K", fmtPct(r.share_in_top100k));
          },
        },
        series: [{ name: mode === "raw" ? "Block rate" : "Popularity-adjusted block rate", color: css("--blocked"), data: rows.map((r) => +(100 * r[k]).toFixed(3)) }],
      }));
    };
    segmented(segM, [{ value: "raw", label: "Raw" }, { value: "adjusted", label: "Adjusted for popularity" }], mode, (v) => { mode = v; draw(); }, { label: "Rate" });
    draw();
    card.setData({
      columns: ["tld", "sites", "block_rate", "permit_rate", "mention_rate", "block_rate_popularity_adjusted", "share_in_top100k"],
      rows: fd.tld.rows.map((r) => [r.tld, r.sites, r.block_rate, r.permit_rate, r.mention_rate, r.block_rate_popularity_adjusted, r.share_in_top100k]),
      format: [(v) => `.${v}`, fmtInt, fmtPct, fmtPct, fmtPct, fmtPct, fmtPct], filename: "tld_block_rates.csv",
    });
    card.capEl.textContent = "Popular sites block more, and top-level domains differ in how many popular sites they hold. The adjusted rate re-weights each domain's five tranches to the overall mix (direct standardisation); the ordering barely changes, so the differences are not a popularity artefact.";
    return card.card;
  }

  /* ------------------------------------------------------------ co-blocking */
  function coBlocking(fd) {
    const cb = fd.co_blocking;
    const n = cb.user_agents.length;
    const heatWord = el("span");
    const card = chartCard({
      id: "co-chart", title: "Of the sites that block the row's bot, the share that also block the column's bot",
      subtitle: el("span", {}, `The ${n} most-blocked strings. `, heatWord, " = more often blocked together."), height: 560,
    });
    registerRender("co-chart", () => {
      // high shares are drawn in ink: dark on the light theme, bright on the dark one
      heatWord.textContent = currentTheme() === "dark" ? "Brighter" : "Darker";
      const data = [];
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) data.push([j, i, i === j ? null : +(100 * cb.p_col_given_row[i][j]).toFixed(1)]);
      renderChart(card.setPanes([{ key: "co" }])[0], {
        chart: { type: "heatmap", marginTop: 110, plotBorderWidth: 0 },
        xAxis: { categories: cb.user_agents, opposite: true, labels: { ...monoLabels(), rotation: -50 }, lineWidth: 0, tickLength: 0 },
        yAxis: { categories: cb.user_agents, reversed: true, title: { text: null }, labels: monoLabels(), gridLineWidth: 0 },
        colorAxis: { min: 0, max: 100, stops: [[0, css("--heat-0")], [1, css("--blocked")]], labels: { format: "{value}%", style: { color: css("--ink-2"), fontSize: "11.5px" } } },
        legend: { enabled: true, align: "right", layout: "vertical", verticalAlign: "middle", symbolHeight: 280, title: { text: null } },
        tooltip: {
          formatter() {
            const p = this.point;
            if (p.value === null) return false;
            const row = cb.user_agents[p.y], col = cb.user_agents[p.x];
            return ttHead(`${row} → ${col}`) + `<div class="tt-sub">${fmtPct(p.value / 100, 0)} of the ${fmtInt(cb.counts[p.y][p.y])} sites that block ${esc(row)} also block ${esc(col)} (${fmtInt(cb.counts[p.y][p.x])} sites).</div>`;
          },
        },
        plotOptions: { heatmap: { borderWidth: 0, pointPadding: 1, nullColor: "transparent" } },
        series: [{ name: "Share also blocking", data, colsize: 1, rowsize: 1 }],
      });
    });
    card.setData({
      columns: ["blocks_row", "also_blocks_column", "share", "sites_both", "sites_row"],
      rows: cb.user_agents.flatMap((r, i) => cb.user_agents.map((c, j) => [r, c, cb.p_col_given_row[i][j], cb.counts[i][j], cb.counts[i][i]])).filter((x) => x[0] !== x[1]),
      format: [null, null, (v) => fmtPct(v, 1), fmtInt, fmtInt], filename: "co_blocking.csv",
    });
    card.capEl.textContent = "Read across a row. Sites that block a rarely named bot usually block the big ones too, but not the other way round: most GPTBot blockers do not block ImagesiftBot, while most ImagesiftBot blockers do block GPTBot.";
    return card.card;
  }

  /* ------------------------------------------------------------ serving */
  function serving(fd, ov) {
    const s = fd.serving;
    const card = chartCard({ id: "retrieval-chart", title: "Share of sites that returned a robots.txt file, by tranche", subtitle: "Retrieved files ÷ sites in the tranche.", height: 260 });
    const rows = Object.entries(fd.retrieval_by_tranche);
    registerRender("retrieval-chart", () => renderChart(card.setPanes([{ key: "r" }])[0], {
      chart: { type: "column" },
      xAxis: { categories: rows.map((r) => r[0]), title: { text: "Tranche (Tranco rank)" } },
      yAxis: { min: 0, max: 100, title: { text: "Sites with a robots.txt" }, labels: { format: "{value}%" } },
      tooltip: { formatter() { return ttHead(`Ranks ${this.x}`) + ttRow(css("--mention"), "Returned a robots.txt", `${this.y.toFixed(1)}%`); } },
      series: [{ name: "Returned a robots.txt", color: css("--mention"), data: rows.map((r) => +(100 * r[1]).toFixed(2)),
        dataLabels: { enabled: true, format: "{y:.1f}%", style: { fontSize: "11px", fontWeight: "600", color: css("--ink"), textOutline: "none" } } }],
    }));
    card.setData({ columns: ["tranche", "share_retrieved"], rows, format: [null, (v) => fmtPct(v)], filename: "retrieval_by_tranche.csv" });
    card.capEl.textContent = "The most popular domains return a robots.txt least often: many are infrastructure (content-delivery and API domains) that serve no website.";
    return el("div", {},
      el("div", { class: "stat-inline" },
        el("div", {}, el("div", { class: "v num", text: fmtPct(s.https_share) }), el("div", { class: "l", text: "fetched over https" })),
        el("div", {}, el("div", { class: "v num", text: fmtPct(s.www_share) }), el("div", { class: "l", text: "from a www. host" })),
        el("div", {}, el("div", { class: "v num", text: fmtInt(s.other_site_n) }), el("div", { class: "l", text: `(${fmtPct(s.other_site_share)}) from another site after redirects` })),
        el("div", {}, el("div", { class: "v num", text: fmtInt(s.nonstandard_url_n) }), el("div", { class: "l", text: "ended somewhere unusual (an IP address, about:blank)" }))),
      el("p", { class: "muted", style: { maxWidth: "820px" } }, "The scan opened each domain in a browser and fetched robots.txt from wherever the visit landed, so a redirect moves the file to another site: ",
        ...s.other_site_examples.slice(0, 4).flatMap(([d, u], i) => [i ? "; " : "", el("span", { class: "mono", text: `${d} → ${u.replace(/^https?:\/\//, "").replace(/\/robots\.txt$/, "")}` })]), "."),
      card.card);
  }

  await draw();
}

main().catch((e) => showError($("#main"), e));
