import {
  initPage, loadSite, fetchJSON, el, $, getWave, setWave, waveOptions, segmented, fmtInt, fmtPct, showError,
  countUp, attachSuggest, motionOK,
} from "./core.js";
import { figure1Card, figure2Card } from "./paperfigs.js";
import { paperTables } from "./papertables.js";
import { dotMap, topWall } from "./viz.js";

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

  /* ------------------------------------------------ the paper's figures and tables */
  const f1 = figure1Card({ wave, height: 400 });
  const f2 = figure2Card({ wave, height: 440 });
  $("#fig1").append(f1.card);
  $("#fig2").append(f2.card);
  const tables = paperTables({ site, wave });
  if (site.validation) {
    const v = site.validation;
    $("#paper-validation").textContent = `${v.n_values_matching} of the ${v.n_values_checked} numbers printed in the paper are reproduced exactly.`;
  }
  // A link to one figure or table (old figures.html links redirect here with their
  // hash) lands before the content above it has its height. Go there again once
  // everything above it is drawn, but not if the reader has already scrolled or
  // typed (an inline script in index.html notes that from the first moment), and
  // not when the browser is putting back an earlier scroll position (reload,
  // back/forward).
  const jumpToHash = () => {
    const nav = performance.getEntriesByType?.("navigation")?.[0];
    if (window.__readerMoved || (nav && (nav.type === "reload" || nav.type === "back_forward"))) return;
    let id = "";
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    const target = id && document.getElementById(id);
    if (target) target.scrollIntoView();
  };
  // A figure that cannot load says so in its own card.
  const drawFigure = (f) => f.draw().catch((e) => showError(f.card.querySelector(".chart-body") || f.card, e));

  /* ------------------------------------------------ look up, with suggestions */
  const lookupInput = $("#lookup-form input");
  attachSuggest(lookupInput, { wave, onPick: (d) => { location.href = `explore.html?q=${encodeURIComponent(d)}#lookup`; } });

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
    // that block none of the 56 AI user-agent strings by name (named none, or named
    // some only to allow them). It and the blocking share add up to 100%.
    const notBlocking = r - s.sites_blocking_any;
    // The number counts up, so screen readers (the hero is a live region) get the
    // final figure from a hidden copy instead of every step of the count.
    const heroValue = el("div", { class: "value num", "aria-hidden": "true", text: fmtPct(notBlocking / r) });
    $("#hero-figure").replaceChildren(
      el("span", { class: "sr-only", text: `${fmtPct(notBlocking / r)} ` }),
      heroValue,
      el("div", { class: "label" }, `of the ${fmtInt(r)} websites whose robots.txt was retrieved did not block any of the 56 AI user-agent strings by name. `,
        el("strong", { text: fmtPct(silent / r) }), " named none of them and ",
        el("strong", { text: fmtPct(permitOnly / r) }), " named some only to allow them; ",
        el("strong", { text: fmtPct(s.sites_blocking_any / r) }), " blocked at least one."),
      el("div", { class: "meter", role: "img", "aria-label": `Did not block any AI bot by name ${fmtPct(notBlocking / r)}: named none ${fmtPct(silent / r)}, permit only ${fmtPct(permitOnly / r)}. Blocked at least one ${fmtPct(s.sites_blocking_any / r)}.` },
        el("span", { class: "m-silent", "data-w": `${(100 * silent) / r}%` }),
        el("span", { class: "m-permitted", "data-w": `${(100 * permitOnly) / r}%` }),
        el("span", { class: "m-blocked", "data-w": `${(100 * s.sites_blocking_any) / r}%` })),
      el("div", { class: "meter-legend" },
        el("span", {}, el("i", { class: "key silent" }), `Name no AI bot · ${fmtInt(silent)}`),
        el("span", {}, el("i", { class: "key permitted" }), `Permit only · ${fmtInt(permitOnly)}`),
        el("span", {}, el("i", { class: "key blocked" }), `Block ≥1 bot · ${fmtInt(s.sites_blocking_any)}`)),
      // The article's text divides by every site on the list (no robots.txt included);
      // say so, so the hero can be matched to it.
      el("p", { class: "hero-bridge" }, `Counted against all ${s.sites_in_list === 1e6 ? "one million" : fmtInt(s.sites_in_list)} sites, as the article does, the ${fmtInt(s.sites_blocking_any)} blockers are `,
        el("strong", { text: fmtPct(s.sites_blocking_any / s.sites_in_list) }), "."),
      el("p", { class: "hero-note" }, "Counts only what a file says about AI bots by name: a file that shuts out every crawler with “User-agent: *” but names no AI bot counts as not blocking. ",
        el("a", { href: "methods.html#definitions", text: "Definitions" }), "."));
    // The headline number counts up and the meter fills from the left.
    countUp(heroValue, notBlocking / r, (x) => fmtPct(x), { duration: 1300 });
    const segs = [...$("#hero-figure").querySelectorAll(".meter span")];
    const fill = () => segs.forEach((m) => { m.style.width = m.dataset.w; });
    if (motionOK()) requestAnimationFrame(() => requestAnimationFrame(fill)); else fill();

    /* KPIs */
    const sb = ovB ? ovB.summary : null;
    const kpi = (label, value, sub, keyClass, delta) => el("div", { class: "kpi" },
      el("div", { class: "k-label" }, keyClass ? el("i", { class: `key ${keyClass}` }) : null, label),
      el("div", { class: "k-value num", text: value, "data-n": value.replace(/,/g, "") }),
      el("div", { class: "k-sub", text: sub }),
      delta ? el("div", { class: "k-delta muted", text: delta }) : null);
    const vs = (k, denomK = "robots_retrieved") => (sb && wave !== "2024" ? `${pp(sb[k] / sb[denomK], s[k] / s[denomK])} vs ${o.short_label}` : null);
    $("#kpis").replaceChildren(
      kpi("Websites in the list", fmtInt(s.sites_in_list), `Tranco ${w.tranco.list_id}, 22 Oct 2024`),
      kpi("robots.txt retrieved", fmtInt(r), `${fmtPct(r / s.sites_in_list)} of sites`, null, vs("robots_retrieved", "sites_in_list")),
      kpi("Name ≥1 AI bot", fmtInt(s.sites_mentioning_any), `${fmtPct(s.sites_mentioning_any / r)} of retrieved files`, "mention", vs("sites_mentioning_any")),
      kpi("Block ≥1 AI bot", fmtInt(s.sites_blocking_any), `${fmtPct(s.sites_blocking_any / r)} of retrieved files`, "blocked", vs("sites_blocking_any")),
      kpi("Permit ≥1 AI bot", fmtInt(s.sites_permitting_any), `${fmtPct(s.sites_permitting_any / r)} of retrieved files`, "permitted", vs("sites_permitting_any")));
    for (const v of $("#kpis").querySelectorAll(".k-value[data-n]")) countUp(v, +v.dataset.n, fmtInt, { duration: 1200 });

    /* findings cards */
    const ua = [...fd.user_agents].sort((a, b) => b.blocked - a.blocked);
    const anth = fd.anthropic_combos.filter((c) => !c.blocked.includes("ClaudeBot")).reduce((n, c) => n + c.sites, 0);
    const apple = fd.substring_effects.find((x) => x.short === "Applebot" && x.longer === "Applebot-Extended");
    const spike = fd.spike && fd.spike.template;
    const tld = [...fd.tld.rows].sort((a, b) => b.block_rate - a.block_rate);
    const com = fd.tld.rows.find((x) => x.tld === "com");
    const cards = [
      { num: fmtInt(ua[0].blocked), text: `sites block ${ua[0].user_agent}, the most-blocked AI bot, ahead of ${ua[1].user_agent} (${fmtInt(ua[1].blocked)}) and ${ua[2].user_agent} (${fmtInt(ua[2].blocked)}).`, href: "findings.html#user-agents", more: "Every bot, blocked and permitted" },
      { num: fmtPct(fd.templates.multi_share_in_sets_used_by_10plus, 0), text: `of the ${fmtInt(fd.templates.multi_sites)} sites that block three or more AI user-agent strings use exactly the same list as at least nine other sites. Blocklists are copied.`, href: "findings.html#templates", more: "The most common blocklists" },
      spike ? { num: fmtInt(spike.sites), text: `look-alike sites, ${fmtPct(spike.top_tld_share, 1)} of them .${spike.top_tld}, ranked ${fmtInt(spike.rank_min)}–${fmtInt(spike.rank_max)}, share one ${spike.n_user_agents}-string blocklist. They cause the spike near rank ${Math.round(spike.peak_bin_start / 10000) * 10}K in Figures 1 and 2.`, href: "findings.html#spike", more: "Inside the spike" } : null,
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
      el("a", { href: "#paper", text: "The figures and tables ↑" })),
    el("article", { class: "card" },
      el("h3", {}, "Reproduction check ", v && v.all_values_match ? el("span", { class: "badge ok", text: "✓ all match" }) : null),
      el("p", { text: v ? `${v.n_values_matching} of ${v.n_values_checked} numbers printed in the paper are recomputed exactly from the raw data by the pipeline in the repository.${v.order_notes ? " One table prints two rows in a different order; the counts match." : ""}` : "Validation results are not available." }),
      el("a", { href: "methods.html#validation", text: "See every check →" })),
    el("article", { class: "card" },
      el("h3", { text: "How it was measured" }),
      el("p", { text: "Every site on the Tranco top-million list was visited; the 843,089 robots.txt files retrieved were checked for 56 AI user-agent strings. The methods page defines blocking and permitting and lists the caveats." }),
      el("a", { href: "methods.html", text: "Methods →" })));

  // If the headline numbers cannot load, say so there (or under the findings, if
  // the hero is already drawn) and still draw the paper's figures and tables.
  await draw().catch((e) => showError($("#hero-figure .loading") ? $("#hero-figure") : $("#findings-cards"), e));
  const paper = Promise.allSettled([drawFigure(f1), drawFigure(f2), tables.draw()]);
  dotMap($("#dot-map"), { wave }).catch((e) => showError($("#dot-map"), e));
  topWall($("#wall"), { wave }).catch((e) => showError($("#wall"), e));
  await paper;
  jumpToHash();
}

main().catch((e) => showError($("#main"), e));
