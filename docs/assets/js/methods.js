import { initPage, loadSite, loadUA, fetchJSON, el, $, getWave, waveLabel, segmented, sortableTable, fmtInt, fmtPct, showError } from "./core.js";

initPage();

async function main() {
  const [site, ua, validation] = await Promise.all([loadSite(), loadUA(), fetchJSON("data/validation.json").catch(() => null)]);
  const wave = getWave(site);
  const [tables, fd] = await Promise.all([fetchJSON(`data/${wave}/tables.json`), fetchJSON(`data/${wave}/findings.json`)]);
  const w24 = site.waves.find((w) => w.id === "2024");
  if (w24) $("#tranco-2024").replaceChildren("ID ", el("a", { href: w24.tranco.permalink, text: w24.tranco.list_id }));
  if (site.github_repo) $("#repo-url").textContent = `https://github.com/${site.github_repo}`;
  $("#other-site-n").textContent = `${fmtPct(fd.serving.other_site_share)} (${fmtInt(fd.serving.other_site_n)})`;

  /* the 56 strings */
  const totals = new Map(tables.totals.map((r) => [r.user_agent, r]));
  const rows = ua.rows.map((r) => ({ ...r, ...(totals.get(r.user_agent) || {}) }));
  $("#ua-note").textContent = `Counts: ${waveLabel(site, wave)} scan`;
  const typeText = (v, r) => (v === "primary" || !r.variant_of ? v : `${v} of ${r.variant_of}`);
  $("#ua-table").replaceChildren(sortableTable({
    columns: [
      { key: "user_agent", label: "String", class: "ua" },
      { key: "operator", label: "Operator" },
      { key: "category", label: "Category" },
      { key: "string_type", label: "Type", format: typeText },
      { key: "mentioned", label: "Named", numeric: true, format: fmtInt },
      { key: "blocked", label: "Blocked", numeric: true, format: fmtInt },
      { key: "permitted", label: "Permitted", numeric: true, format: fmtInt },
      { key: "note", label: "What it is (Table 7)", sortable: false, class: "small" },
    ],
    rows, sortKey: "mentioned", sortDir: "desc",
  }).table);

  /* validation */
  if (validation) {
    const v = validation;
    $("#validation-badge").replaceChildren(el("span", { class: `badge${v.all_values_match ? " ok" : ""}`, text: v.all_values_match ? `✓ ${v.n_values_matching} of ${v.n_values_checked} match` : `${v.n_values_matching} of ${v.n_values_checked} match` }));
    $("#validation-lede").textContent = `Every number the paper prints in its text and in Tables 1 and 2 was transcribed into config/published_values.json and compared with the value recomputed from the raw data. ${v.n_values_matching} of ${v.n_values_checked} match exactly. The order of each top-five list was checked too: ${v.order_notes.length ? `${v.order_notes.length} list prints two rows in a different order from the computed ranking (the counts match).` : "all match."}`;
    const groupLabel = { text: "Text", table1: "Table 1 counts", "table1-order": "Table 1 order", table2: "Table 2" };
    const fmtVal = (x) => (Array.isArray(x) ? x.join(", ") : typeof x === "number" ? (Number.isInteger(x) ? fmtInt(x) : x.toFixed(2)) : x ?? "–");
    const all = v.checks.map((c) => ({ ...c, groupText: groupLabel[c.group] || c.group }));
    const tbl = sortableTable({
      columns: [
        { key: "groupText", label: "Where" },
        { key: "item", label: "Value" },
        { key: "published", label: "In the paper", format: fmtVal, sortable: false },
        { key: "reproduced", label: "Recomputed", format: fmtVal, sortable: false },
        { key: "match", label: "Match", format: (m) => el("span", { class: m ? "status-ok" : "delta-up", text: m ? "✓" : "✗ differs" }) },
        { key: "note", label: "Note", sortable: false, class: "small" },
      ],
      rows: all, rowClass: (r) => (r.match ? null : "flagged"),
    });
    const seg = el("div");
    $("#validation-controls").append(el("div", { class: "control" }, el("span", { text: "Show" }), seg));
    segmented(seg, [{ value: "", label: "All" }, ...Object.entries(groupLabel).map(([k, l]) => ({ value: k, label: l }))], "", (g) => tbl.setRows(g ? all.filter((r) => r.group === g) : all), { label: "Filter checks" });
    $("#validation-table").replaceChildren(tbl.table);
  } else {
    $("#validation-lede").textContent = "The validation report is not available.";
  }

  /* substring effects */
  const sub = fd.substring_effects;
  $("#substring-table").replaceChildren(sortableTable({
    columns: [
      { key: "short", label: "Shorter string", class: "ua" },
      { key: "longer", label: "Contained in", class: "ua" },
      { key: "short_named", label: "Files naming it", numeric: true, format: fmtInt },
      { key: "short_named_with_longer", label: "…with the longer string", numeric: true, format: fmtInt },
      { key: "short_permitted", label: "Permitted", numeric: true, format: fmtInt },
      { key: "short_permitted_with_longer", label: "…with the longer string", numeric: true, format: fmtInt },
      { key: "short_blocked", label: "Blocked", numeric: true, format: fmtInt },
      { key: "short_blocked_with_longer", label: "…with the longer string", numeric: true, format: fmtInt },
    ],
    rows: sub, sortKey: "short_named", sortDir: "desc",
  }).table);
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

main().catch((e) => showError($("#main"), e));
