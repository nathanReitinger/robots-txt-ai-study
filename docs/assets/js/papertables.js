// The paper's Tables 1 and 2, and Table 1 extended to all 56 user-agent strings,
// for the home page (under Figures 1 and 2). Each is rebuilt from the site data
// and has a CSV download. The markup they fill is in index.html (#table-1,
// #table-2, #all-bots).
import { el, $, fetchJSON, loadUA, fmtInt, segmented, sortableTable, downloadText, toCSV, debounce, showError } from "./core.js";
import { table1Element, table2Element } from "./charts.js";

export function paperTables({ site, wave }) {
  const inPaper = !!site.waves.find((x) => x.id === wave)?.in_paper;
  const state = { leastAll: false, uaStatus: "blocked", uaQuery: "" };
  const tablesJSON = () => fetchJSON(`data/${wave}/tables.json`);
  const overviewJSON = () => fetchJSON(`data/${wave}/overview.json`);
  // Each table shows its own error, so one missing file leaves the others (and
  // the rest of the page) standing. Its buttons and filter are switched off with it.
  const guard = (draw, sel) => draw().catch((e) => {
    showError($(sel), e);
    for (const c of $(sel).closest(".chart-card")?.querySelectorAll(".tools button, .tools input") || []) c.disabled = true;
  });
  const redraw1 = () => guard(drawTable1, "#t1-body");
  const redraw2 = () => guard(drawTable2, "#t2-body");
  const redrawUA = () => guard(drawUA, "#ua-body");

  /* ---------------------------------------------------------- Table 1 */
  // Rows the paper prints in a different order (the counts match), from the
  // validation report: flagged in the table and explained in a note.
  let flagsP = null;
  const orderFlags = () => {
    if (!flagsP) {
      flagsP = fetchJSON("data/validation.json").catch(() => null).then((validation) => {
        const flags = new Map();
        for (const n of validation?.order_notes || []) {
          const [list, tranche] = n.item.split(" ");
          n.reproduced.forEach((u, i) => {
            if (n.published[i] !== u) {
              flags.set(`${list}|${tranche}|${u}`, `Printed in a different position in the paper (printed order: ${n.published.join(", ")}). The counts match.`);
            }
          });
        }
        return flags;
      });
    }
    return flagsP;
  };
  const t1Least = el("button", { class: "btn small", type: "button", "aria-pressed": "false", text: "Least lists for every tranche" });
  const t1CSV = el("button", { class: "btn small", type: "button", text: "CSV" });
  $("#t1-tools").append(t1Least, t1CSV);
  t1Least.addEventListener("click", () => {
    state.leastAll = !state.leastAll;
    t1Least.setAttribute("aria-pressed", String(state.leastAll));
    t1Least.textContent = state.leastAll ? "Paper's layout" : "Least lists for every tranche";
    redraw1();
  });
  t1CSV.addEventListener("click", async () => {
    const rows = (await tablesJSON()).table1.map((r) => [wave, r.tranche, r.list, r.position, r.user_agent, r.count]);
    downloadText(`table1_${wave}.csv`, toCSV(["wave", "tranche", "list", "position", "user_agent", "count"], rows));
  });

  async function drawTable1() {
    const [t, flags] = await Promise.all([tablesJSON(), inPaper ? orderFlags() : new Map()]);
    $("#t1-body").replaceChildren(table1Element(t.table1, t.tranches, { leastAll: state.leastAll, flags }));
    const notes = [
      "Ties are listed in the order the original code first met each user agent (by rank, then by the scraper's string order), which is how Python's Counter.most_common breaks ties.",
      "Counts come from substring matching: “Applebot” is counted for files that name only “Applebot-Extended”, and “Omgili” for files that name only “Omgilibot”. See Methods.",
    ];
    const notesEl = $("#t1-notes");
    notesEl.replaceChildren(...notes.map((n) => el("li", { text: n })));
    if (inPaper && flags.size) {
      notesEl.prepend(el("li", {}, el("span", { class: "flag", style: { marginLeft: 0, marginRight: "6px" } }),
        "The printed table lists facebookexternalhit (261) above GPTBot (290) in the [1K,10K) permitted column. The counts match; this table shows the computed order."));
    }
  }

  /* ---------------------------------------------------------- Table 2 */
  const t2Cols = ["tranche", "ranks_in_tranche", "files", "files_pct", "mention", "mention_pct", "block", "block_pct", "permit", "permit_pct"];
  const t2CSV = el("button", { class: "btn small", type: "button", text: "CSV" });
  $("#t2-tools").append(t2CSV);
  t2CSV.addEventListener("click", async () => {
    const rows = (await overviewJSON()).table2.map((r) => [wave, ...t2Cols.map((c) => r[c])]);
    downloadText(`table2_${wave}.csv`, toCSV(["wave", ...t2Cols], rows));
  });

  async function drawTable2() {
    const o = await overviewJSON();
    $("#t2-body").replaceChildren(table2Element(o.table2));
    const notes = [
      "% Files = retrieved files ÷ ranks in the tranche (99, 900, 9,000, 90,000 and 900,000, the denominators of the original code; rank 1,000,000 is counted in [100K,1M)). Mention, Block and Permit percentages are shares of the retrieved files.",
      "Tranche labels are printed as in the paper: [1,100) covers ranks 1–99, [100,1K) ranks 100–999, and so on.",
      "A file can block some bots and permit others, so Block and Permit overlap.",
    ];
    if (inPaper) notes.push("The paper rounds to whole percentages and prints 70% for [1,100); 70 of 99 ranks is 70.7%.");
    $("#t2-notes").replaceChildren(...notes.map((n) => el("li", { text: n })));
  }

  /* ---------------------------------------------------------- all 56 strings */
  const uaSearch = el("input", { type: "search", placeholder: "Filter by name or operator", "aria-label": "Filter user agents", style: { minWidth: "200px" } });
  const segUA = el("div");
  const uaCSV = el("button", { class: "btn small", type: "button", text: "CSV" });
  $("#ua-tools").append(uaSearch, segUA, uaCSV);
  segmented(segUA, [{ value: "blocked", label: "Blocked by tranche" }, { value: "permitted", label: "Permitted by tranche" }],
    state.uaStatus, (s) => { state.uaStatus = s; redrawUA(); }, { label: "Tranche columns" });
  uaSearch.addEventListener("input", debounce(() => { state.uaQuery = uaSearch.value.trim().toLowerCase(); redrawUA(); }, 150));
  let uaRows = [];
  let uaCols = [];
  uaCSV.addEventListener("click", () => downloadText(`user_agents_${wave}.csv`,
    toCSV(uaCols.map((c) => c.key), uaRows.map((r) => uaCols.map((c) => r[c.key])))));

  async function drawUA() {
    const [t, ua] = await Promise.all([tablesJSON(), loadUA()]);
    const totals = new Map(t.totals.map((r) => [r.user_agent, r]));
    const typeLabel = (m) => (m.string_type === "primary" ? "" : m.variant_of ? `${m.string_type} of ${m.variant_of}` : m.string_type);
    let rows = ua.order.map((u) => {
      const m = ua.byName.get(u) || {};
      const x = totals.get(u) || {};
      const r = { user_agent: u, operator: m.operator, type: typeLabel(m), mentioned: x.mentioned, blocked: x.blocked, permitted: x.permitted };
      for (const tr of t.tranches) r[tr] = x[`${state.uaStatus}_${tr}`];
      return r;
    });
    if (state.uaQuery) rows = rows.filter((r) => `${r.user_agent} ${r.operator || ""}`.toLowerCase().includes(state.uaQuery));
    const n = (k, label) => ({ key: k, label, numeric: true, format: (v) => (v === undefined || v === null ? "–" : fmtInt(v)) });
    const cols = [
      { key: "user_agent", label: "User agent", class: "ua" },
      { key: "operator", label: "Operator" },
      { key: "type", label: "String type", format: (v) => v || "primary" },
      n("mentioned", "Mentioned"), n("blocked", "Blocked"), n("permitted", "Permitted"), ...t.tranches.map((tr) => n(tr, tr)),
    ];
    uaRows = rows; uaCols = cols;
    const { table } = sortableTable({ columns: cols, rows, sortKey: "blocked", sortDir: "desc" });
    $("#ua-body").replaceChildren(rows.length ? table : el("p", { class: "muted", style: { padding: "12px" }, text: "No user agent matches the filter." }));
  }

  return { draw: () => Promise.all([redraw1(), redraw2(), redrawUA()]) };
}
