import {
  initPage, loadSite, fetchJSON, el, $, getWave, setWave, waveOptions, segmented, chartCard,
  registerRender, renderChart, css, fmtInt, fmtPct, showError, esc, swatch,
} from "./core.js";

initPage();

const pp = (a, b) => {
  const d = (b - a) * 100;
  return `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d).toFixed(1)} pp`;
};

async function main() {
  const site = await loadSite();
  let wave = getWave(site);
  const other = () => site.waves.find((w) => w.id !== wave && w.available);

  const seg = el("div");
  const note = el("span", { class: "wave-note" });
  $("#wave-controls").append(...[site.waves.length > 1 ? el("div", { class: "control" }, el("span", { text: "Showing" }), seg) : null, note].filter(Boolean));
  segmented(seg, waveOptions(site), wave, (w) => { wave = w; setWave(w); draw(); }, { label: "Wave" });
  // One scan: its dates are already in the header and under the heading.
  $("#wave-controls").hidden = site.waves.length < 2;

  /* ------------------------------------------------ tranche chart card */
  const card = chartCard({
    id: "by-tranche",
    title: "Popular sites block AI bots far more often",
    subtitle: "Share of retrieved robots.txt files that name, block or permit at least one AI bot, by popularity tranche (paper Table 2).",
    height: 340,
  });
  $("#tranche-chart").append(card.card);

  async function draw() {
    const w = site.waves.find((x) => x.id === wave);
    const [ov, fd] = await Promise.all([fetchJSON(`data/${wave}/overview.json`), fetchJSON(`data/${wave}/findings.json`)]);
    const o = other();
    const ovB = o ? await fetchJSON(`data/${o.id}/overview.json`) : null;
    const s = ov.summary;
    note.textContent = `${w.label} · Tranco list ${w.tranco.list_id} (${w.tranco.list_date})${w.in_paper ? " · the data used in the paper" : ""}`;

    /* hero */
    const permitOnly = s.sites_mentioning_any - s.sites_blocking_any;
    const silent = s.robots_retrieved - s.sites_mentioning_any;
    const r = s.robots_retrieved;
    // The headline asks what share permitted AI scrapers: the answer is the files
    // that block none of the 56 AI bots by name (named none, or named some only to
    // allow them). It and the blocking share add up to 100%.
    const notBlocking = r - s.sites_blocking_any;
    $("#hero-figure").replaceChildren(
      el("div", { class: "value num", text: fmtPct(notBlocking / r) }),
      el("div", { class: "label" }, `of the ${fmtInt(r)} websites whose robots.txt was retrieved did not block any of the 56 AI bots by name. `,
        el("strong", { text: fmtPct(silent / r) }), " named none of them and ",
        el("strong", { text: fmtPct(permitOnly / r) }), " named some only to allow them; ",
        el("strong", { text: fmtPct(s.sites_blocking_any / r) }), " blocked at least one."),
      el("div", { class: "meter", role: "img", "aria-label": `Did not block any AI bot by name ${fmtPct(notBlocking / r)}: named none ${fmtPct(silent / r)}, permit only ${fmtPct(permitOnly / r)}. Blocked at least one ${fmtPct(s.sites_blocking_any / r)}.` },
        el("span", { class: "m-silent", style: { width: `${(100 * silent) / r}%` } }),
        el("span", { class: "m-permitted", style: { width: `${(100 * permitOnly) / r}%` } }),
        el("span", { class: "m-blocked", style: { width: `${(100 * s.sites_blocking_any) / r}%` } })),
      el("div", { class: "meter-legend" },
        el("span", {}, el("i", { class: "key silent" }), `Name no AI bot · ${fmtInt(silent)}`),
        el("span", {}, el("i", { class: "key permitted" }), `Permit only · ${fmtInt(permitOnly)}`),
        el("span", {}, el("i", { class: "key blocked" }), `Block ≥1 bot · ${fmtInt(s.sites_blocking_any)}`)),
      el("p", { class: "hero-note" }, "Counts only what a file says about AI bots by name: a file that shuts out every crawler with “User-agent: *” but names no AI bot counts as not blocking. ",
        el("a", { href: "methods.html#definitions", text: "Definitions" }), "."));

    /* KPIs */
    const sb = ovB ? ovB.summary : null;
    const kpi = (label, value, sub, keyClass, delta) => el("div", { class: "kpi" },
      el("div", { class: "k-label" }, keyClass ? el("i", { class: `key ${keyClass}` }) : null, label),
      el("div", { class: "k-value num", text: value }),
      el("div", { class: "k-sub", text: sub }),
      delta ? el("div", { class: "k-delta muted", text: delta }) : null);
    const vs = (k, denomK = "robots_retrieved") => (sb && wave !== "2024" ? `${pp(sb[k] / sb[denomK], s[k] / s[denomK])} vs ${o.short_label}` : null);
    $("#kpis").replaceChildren(
      kpi("Websites in the list", fmtInt(s.sites_in_list), `Tranco ${w.tranco.list_id}, 22 Oct 2024`),
      kpi("robots.txt retrieved", fmtInt(r), `${fmtPct(r / s.sites_in_list)} of sites`, null, vs("robots_retrieved", "sites_in_list")),
      kpi("Name ≥1 AI bot", fmtInt(s.sites_mentioning_any), `${fmtPct(s.sites_mentioning_any / r)} of retrieved files`, "mention", vs("sites_mentioning_any")),
      kpi("Block ≥1 AI bot", fmtInt(s.sites_blocking_any), `${fmtPct(s.sites_blocking_any / r)} of retrieved files`, "blocked", vs("sites_blocking_any")),
      kpi("Permit ≥1 AI bot", fmtInt(s.sites_permitting_any), `${fmtPct(s.sites_permitting_any / r)} of retrieved files`, "permitted", vs("sites_permitting_any")));

    /* tranche chart */
    const rows = ov.table2.filter((x) => x.tranche !== "Sum");
    const cats = rows.map((x) => x.tranche);
    const series = [
      { key: "mention", name: "Name ≥1 AI bot", color: css("--mention") },
      { key: "block", name: "Block ≥1 AI bot", color: css("--blocked") },
      { key: "permit", name: "Permit ≥1 AI bot", color: css("--permitted") },
    ];
    registerRender("tranche", () => renderChart(card.setPanes([{ key: wave }])[0], {
      chart: { type: "column" },
      xAxis: { categories: cats, title: { text: "Popularity tranche (Tranco rank)" }, crosshair: { color: css("--surface-2"), width: 1 } },
      yAxis: { min: 0, title: { text: "Share of retrieved files" }, labels: { format: "{value}%" } },
      legend: { enabled: true, align: "left", verticalAlign: "top", margin: 4 },
      tooltip: {
        shared: true,
        formatter() {
          const t = rows[this.points[0].point.index];
          let h = `<div class="tt-h">Ranks ${esc(t.tranche)}</div><div class="tt-sub">${fmtInt(t.files)} robots.txt files retrieved</div>`;
          for (const p of this.points) {
            const k = series[p.series.index].key;
            h += `<div class="tt-row">${swatch(p.color)}<span class="tt-name">${esc(p.series.name)}</span><b>${p.y.toFixed(1)}%</b><span class="tt-muted">${fmtInt(t[k])}</span></div>`;
          }
          return h;
        },
      },
      plotOptions: { column: { groupPadding: 0.16 } },
      series: series.map((sr) => ({
        name: sr.name, color: sr.color, data: rows.map((x) => +x[`${sr.key}_pct`].toFixed(2)),
        dataLabels: sr.key === "block" ? { enabled: true, format: "{y:.1f}%", style: { fontSize: "11px", fontWeight: "600", color: css("--ink"), textOutline: "none" } } : { enabled: false },
      })),
    }));
    card.setData({
      columns: ["tranche", "files", "mention", "mention_pct", "block", "block_pct", "permit", "permit_pct"],
      rows: rows.map((x) => [x.tranche, x.files, x.mention, +x.mention_pct.toFixed(2), x.block, +x.block_pct.toFixed(2), x.permit, +x.permit_pct.toFixed(2)]),
      format: [null, fmtInt, fmtInt, (v) => `${v.toFixed(1)}%`, fmtInt, (v) => `${v.toFixed(1)}%`, fmtInt, (v) => `${v.toFixed(1)}%`],
      filename: `table2_by_tranche_${wave}.csv`,
    });
    const top = rows[0], bottom = rows[rows.length - 1];
    card.capEl.replaceChildren(
      `Among the top ${top.tranche === "[1,100)" ? "99" : ""} sites, ${fmtPct(top.block_pct / 100)} of retrieved robots.txt files block at least one AI bot; among sites ranked 100,000 to 1,000,000, ${fmtPct(bottom.block_pct / 100)} do. The top tranche holds only ${fmtInt(top.files)} files, so its shares move a lot with a few sites. `,
      el("a", { href: "figures.html#table-2", text: "Table 2 in full" }), ".");

    /* findings cards */
    const ua = [...fd.user_agents].sort((a, b) => b.blocked - a.blocked);
    const anth = fd.anthropic_combos.filter((c) => !c.blocked.includes("ClaudeBot")).reduce((n, c) => n + c.sites, 0);
    const apple = fd.substring_effects.find((x) => x.short === "Applebot" && x.longer === "Applebot-Extended");
    const spike = fd.spike && fd.spike.template;
    const tld = [...fd.tld.rows].sort((a, b) => b.block_rate - a.block_rate);
    const com = fd.tld.rows.find((x) => x.tld === "com");
    const cards = [
      { num: fmtInt(ua[0].blocked), text: `sites block ${ua[0].user_agent}, the most-blocked AI bot, ahead of ${ua[1].user_agent} (${fmtInt(ua[1].blocked)}) and ${ua[2].user_agent} (${fmtInt(ua[2].blocked)}).`, href: "findings.html#user-agents", more: "Every bot, blocked and permitted" },
      { num: fmtPct(fd.templates.multi_share_in_sets_used_by_10plus, 0), text: `of the ${fmtInt(fd.templates.multi_sites)} sites that block three or more bots use exactly the same list as at least nine other sites. Blocklists are copied.`, href: "findings.html#templates", more: "The most common blocklists" },
      spike ? { num: fmtInt(spike.sites), text: `look-alike sites, ${fmtPct(spike.top_tld_share, 0)} of them .${spike.top_tld}, ranked ${fmtInt(spike.rank_min)}–${fmtInt(spike.rank_max)}, share one ${spike.n_user_agents}-bot blocklist. They cause the spike near rank ${Math.round(spike.peak_bin_start / 10000) * 10}K in Figures 1 and 2.`, href: "findings.html#spike", more: "Inside the spike" } : null,
      { num: fmtInt(anth), text: "sites name only Anthropic's older strings (anthropic-ai, Claude-Web) and not ClaudeBot, which Table 7 lists as Anthropic's primary crawler.", href: "findings.html#vendors", more: "How sites name each company's bots" },
      apple ? { num: `${fmtInt(apple.short_permitted_with_longer)} of ${fmtInt(apple.short_permitted)}`, text: "sites counted as permitting Applebot also name Applebot-Extended, which contains the string “Applebot”. Substring matching cannot tell the two apart.", href: "methods.html#substring", more: "Why some counts are inflated" } : null,
      { num: fmtPct(tld[0].block_rate), text: `of .${tld[0].tld} sites block an AI bot, the highest of the large top-level domains (.${tld[1].tld} ${fmtPct(tld[1].block_rate)}, .${tld[2].tld} ${fmtPct(tld[2].block_rate)}; .com ${fmtPct(com.block_rate)}).`, href: "findings.html#tld", more: "Blocking by top-level domain" },
    ].filter(Boolean);
    $("#findings-cards").replaceChildren(...cards.map((c) => el("article", { class: "card finding" },
      el("div", { class: "f-num num", text: c.num }), el("div", { class: "f-text", text: c.text }),
      el("a", { class: "more", href: c.href, text: `${c.more} →` }))));
  }

  /* ------------------------------------------------ about cards */
  const v = site.validation;
  $("#about-cards").replaceChildren(
    el("article", { class: "card" },
      el("h3", { text: "The article" }),
      el("p", {}, el("cite", { text: site.article.title }), ` by ${site.article.author}, ${site.article.venue}. The paper analyses the 2024 scan; every figure and table it prints is rebuilt on this site.`),
      el("a", { href: "figures.html", text: "Paper figures →" })),
    el("article", { class: "card" },
      el("h3", {}, "Reproduction check ", v && v.all_values_match ? el("span", { class: "badge ok", text: "✓ all match" }) : null),
      el("p", { text: v ? `${v.n_values_matching} of ${v.n_values_checked} numbers printed in the paper are recomputed exactly from the raw data by the pipeline in the repository.${v.order_notes ? " One table prints two rows in a different order; the counts match." : ""}` : "Validation results are not available." }),
      el("a", { href: "methods.html#validation", text: "See every check →" })),
    el("article", { class: "card" },
      el("h3", { text: "How it was measured" }),
      el("p", { text: "Every site on the Tranco top-million list was visited, and its robots.txt was checked for 56 AI user-agent strings. The methods page defines blocking and permitting and lists the caveats." }),
      el("a", { href: "methods.html", text: "Methods →" })));

  await draw();
}

main().catch((e) => showError($("#main"), e));
