// The paper's Figures 1 and 2 as interactive cards, shared by the home page and
// figures.html: ink lines that draw themselves in when scrolled into view,
// direct labels, and drill-down (click a point to open the sites behind it).
import {
  el, fetchJSON, loadUA, chartCard, registerRender, renderChart, segmented, fmtInt, fmtPct, dashLine, SCAN,
} from "./core.js";
import { fig1Values, fig1Options, fig1Table, fig2Values, fig2Options, fig2Table, PAPER_HIGHLIGHT, Slots } from "./charts.js";
import { openBin } from "./drill.js";

// Direct labels need room in the right margin; narrow charts use the legend.
const wide = (node) => (node.clientWidth || node.parentElement?.clientWidth || 800) >= 560;

/* ----------------------------------------------------------- Figure 1 */
export function figure1Card({ wave = SCAN.year, id = "figure-1", height = 420 } = {}) {
  let smooth = 1;
  const segSmooth = el("div");
  const f1 = chartCard({
    id,
    title: "Figure 1. Share of sites that block or permit AI bots, by popularity",
    subtitle: "Percent of retrieved robots.txt files in each bin of 1,000 Tranco ranks that block or permit at least one of the 56 AI user-agent strings, across all one million ranks.",
    height,
    controls: el("div", { class: "chart-controls" },
      el("div", { class: "control" }, el("span", { text: "Bins" }), segSmooth),
      el("span", { class: "fig-hint", text: "Click anywhere on the chart to open the 1,000 sites in that bin. Drag sideways to zoom." })),
  });
  segmented(segSmooth, [
    { value: 1, label: "Raw bins" },
    { value: 11, label: "Rolling, 11 bins" },
  ], smooth, (s) => { smooth = s; draw(); }, { label: "Bins" });

  async function draw() {
    const [fig, fd] = await Promise.all([fetchJSON(`data/${wave}/figure1.json`), fetchJSON(`data/${wave}/findings.json`).catch(() => null)]);
    const v = fig1Values(fig, { smooth });
    const t = fd && fd.spike && fd.spike.found ? fd.spike.template : null;
    const spike = fig.spike_peak != null && t
      ? { start: fig.spike_peak, label: `The spike: one ${t.n_user_agents}-bot blocklist shared<br>by ${fmtInt(t.sites)} look-alike sites (${fmtPct(t.top_tld_share, 1)} .${t.top_tld}) ›`,
          short: `The spike: ${fmtInt(t.sites)} sites,<br>one ${t.n_user_agents}-bot list ›` }
      : null;
    const [pane] = f1.setPanes([{ key: wave }]);
    registerRender(id, () => renderChart(pane, fig1Options(v, {
      spike, labels: wide(pane), onBin: (start) => openBin({ wave, start, width: v.W }),
    })));
    f1.setData({ ...fig1Table([[wave, v]]), filename: `figure1_${wave}.csv` });
    f1.capEl.replaceChildren(
      "Bins are right-closed, (0, 1000], (1000, 2000], …, as in the original pandas code. ",
      ...(t ? [el("a", { href: "findings.html#spike", text: `More on the spike near rank ${Math.round(fig.spike_peak / 10000) * 10}K` }), "."] : []));
  }
  return { card: f1.card, draw };
}

/* ----------------------------------------------------------- Figure 2 */
const F2_TITLE = {
  b: "Figure 2. Number of sites blocking each AI bot, by popularity",
  p: "Figure 2, variant. Number of sites permitting each AI bot, by popularity",
};
export function figure2Card({ wave = SCAN.year, id = "figure-2", height = 460 } = {}) {
  const slots = new Slots(5);
  slots.set(PAPER_HIGHLIGHT);
  let status = "b";
  const segStatus = el("div");
  const picker = el("div", { class: "picker", "aria-label": "Highlighted bots" });
  const f2 = chartCard({
    id,
    title: F2_TITLE.b,
    subtitle: "Sites in each bin of 10,000 Tranco ranks whose robots.txt blocks the bot. The paper's five highlighted bots are bold lines told apart by dash pattern; every other string is a faint gray line.",
    height,
    controls: el("div", {},
      el("div", { class: "chart-controls" },
        el("div", { class: "control" }, el("span", { text: "Show sites that" }), segStatus),
        el("span", { class: "fig-hint", text: "Click a bold line to open that bot's sites in the bin, a gray line to highlight it, or anywhere else for every site in the bin." })),
      picker),
  });
  segmented(segStatus, [
    { value: "b", label: "Block the bot" },
    { value: "p", label: "Permit the bot" },
  ], status, (s) => {
    status = s;
    f2.card.querySelector("h3").textContent = F2_TITLE[s];
    f2.subEl.textContent = `Sites in each bin of 10,000 Tranco ranks whose robots.txt ${s === "b" ? "blocks" : "permits"} the bot. Highlighted bots are bold lines told apart by dash pattern; every other string is a faint gray line.`;
    draw();
  }, { label: "Status" });

  async function renderPicker() {
    const [ua, tables] = await Promise.all([loadUA(), fetchJSON(`data/${wave}/tables.json`)]);
    const totals = new Map(tables.totals.map((r) => [r.user_agent, r]));
    const key = status === "b" ? "blocked" : "permitted";
    const styles = slots.styleMap();
    const sel = el("select", { "aria-label": "Add a bot to highlight" });
    sel.append(el("option", { value: "", text: slots.full() ? "Five highlighted: remove one to add another" : "Highlight another bot…" }));
    const rest = ua.order.filter((u) => !slots.has(u)).sort((a, b) => (totals.get(b)?.[key] || 0) - (totals.get(a)?.[key] || 0));
    for (const u of rest) sel.append(el("option", { value: u, text: `${u} (${fmtInt(totals.get(u)?.[key] || 0)})` }));
    sel.disabled = slots.full();
    sel.addEventListener("change", () => { if (sel.value && slots.add(sel.value)) draw(); });
    picker.replaceChildren(
      ...slots.entries().map(([u]) => el("span", { class: "pick" },
        el("span", { class: "dash", html: `<svg viewBox="0 0 26 8" width="26" height="8" aria-hidden="true">${dashLine(26, 4, styles.get(u), "currentColor", 1.6)}</svg>` }),
        u,
        el("button", { type: "button", title: `Stop highlighting ${u}`, "aria-label": `Stop highlighting ${u}`, text: "×", onclick: () => { slots.remove(u); draw(); } }))),
      sel,
      el("button", { class: "link-btn", type: "button", text: "Paper's five", onclick: () => { slots.set(PAPER_HIGHLIGHT); draw(); } }));
  }

  async function draw() {
    const fig = await fetchJSON(`data/${wave}/figure2.json`);
    const v = fig2Values(fig, { range: "full", status });
    const [pane] = f2.setPanes([{ key: wave }]);
    const onPick = (u) => { if (slots.add(u)) draw(); };
    const onBin = (start, ua) => openBin({ wave, start, width: v.W, ua, status });
    registerRender(id, () => {
      renderPicker();
      renderChart(pane, fig2Options(v, { highlight: slots.styleMap(), onPick, onBin, labels: wide(pane) }));
    });
    f2.setData({ ...fig2Table([[wave, v]], slots.entries().map(([u]) => u)),
      filename: `figure2_${status === "b" ? "blocked" : "permitted"}_${wave}.csv` });
    f2.capEl.replaceChildren("The on-screen table lists the highlighted bots; the CSV has all 56 strings. Drag sideways to zoom.");
  }
  return { card: f2.card, draw };
}
