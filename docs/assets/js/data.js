import { initPage, loadSite, fetchJSON, el, $, fmtInt, showError } from "./core.js";

initPage();

function copyButton(getText, label = "Copy") {
  const b = el("button", { class: "btn small copy-btn", type: "button", text: label });
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(getText());
      b.textContent = "Copied";
    } catch (e) {
      b.textContent = "Copy failed";
    }
    setTimeout(() => { b.textContent = label; }, 1400);
  });
  return b;
}

async function main() {
  const [site, files] = await Promise.all([loadSite(), fetchJSON("data/downloads.json")]);
  const z = site.zenodo;
  const year = (site.built_utc || "").slice(0, 4) || "2026";

  /* cite */
  const parts = site.article.author.split(" ");
  const apa = `${parts.at(-1)}, ${parts.slice(0, -1).map((x) => `${x[0]}.`).join(" ")}`;
  $("#cite-text").append(
    `${apa} (${year}). `,
    el("em", { text: site.article.title }), " [Data set]. Zenodo. ",
    el("a", { href: `https://doi.org/${z.concept_doi}`, text: `https://doi.org/${z.concept_doi}` }),
    el("br"), el("span", { class: "muted" }, "Article: ", `${site.article.author}, `, el("cite", { text: site.article.title }), `, ${site.article.venue}.`));
  const bib = `@dataset{reitinger_robotstxt_data,
  author    = {Reitinger, Nathan},
  title     = {${site.article.title}},
  publisher = {Zenodo},
  year      = {${year}},
  doi       = {${z.concept_doi}},
  url       = {https://doi.org/${z.concept_doi}}
}`;
  $("#bibtex").textContent = bib;
  $("#copy-bib").replaceWith(copyButton(() => bib, "Copy BibTeX"));
  $("#zenodo-meta").append(...[
    el("dt", { text: "Record" }), el("dd", {}, el("a", { href: z.record, text: z.record.replace("https://", "") })),
    el("dt", { text: "Concept DOI" }), el("dd", {}, el("a", { href: `https://doi.org/${z.concept_doi}`, text: z.concept_doi }), el("span", { class: "muted", text: " (all versions)" })),
    el("dt", { text: "Version DOI" }), el("dd", {}, el("a", { href: `https://doi.org/${z.doi}`, text: z.doi })),
    el("dt", { text: "License" }), el("dd", {}, el("a", { href: "https://creativecommons.org/licenses/by/4.0/", text: "CC BY 4.0" })),
    site.github_repo ? el("dt", { text: "Code" }) : null,
    site.github_repo ? el("dd", {}, el("a", { href: `https://github.com/${site.github_repo}`, text: `github.com/${site.github_repo}` })) : null,
  ].filter(Boolean));

  /* files */
  const groups = [];
  for (const w of site.waves.filter((x) => x.available)) {
    groups.push({ title: `${w.label}${w.in_paper ? " · the data used in the paper" : ""}`, sub: `Tranco list ${w.tranco.list_id} (${w.tranco.list_date}).`, rows: files.filter((f) => f.wave === w.id) });
  }
  groups.push({ title: "Configuration", sub: "The user-agent list, the numbers transcribed from the paper, and scan metadata.", rows: files.filter((f) => f.wave === "all") });
  const total = files.reduce((n, f) => n + f.bytes, 0);
  $("#files-note").textContent = `${files.length} files · ${(total / 1e6).toFixed(1)} MB in all`;
  const label = { data: "Tidy data", derived: "Derived tables", config: "Configuration" };
  $("#files-body").replaceChildren(...groups.map((g) => el("div", { class: "card", style: { marginBottom: "16px", padding: "16px 0 6px" } },
    el("div", { style: { padding: "0 18px" } }, el("h3", { text: g.title }), el("p", { class: "small muted", text: g.sub })),
    el("div", { style: { overflowX: "auto" } }, el("table", {},
      el("thead", {}, el("tr", {}, el("th", { text: "File" }), el("th", { text: "What it holds" }), el("th", { class: "n", text: "Size" }), el("th", { text: "SHA-256" }))),
      el("tbody", {}, g.rows.flatMap((f, i) => {
        const head = i === 0 || g.rows[i - 1].group !== f.group
          ? [el("tr", {}, el("td", { colspan: "4", style: { background: "var(--surface-2)", fontWeight: "650", fontSize: "0.82rem" }, text: label[f.group] || f.group }))] : [];
        return [...head, el("tr", {},
          el("td", { style: { whiteSpace: "nowrap" } }, el("a", { href: `download/${f.path}`, download: f.name, text: f.name })),
          el("td", { class: "small", text: f.description }),
          el("td", { class: "n", text: f.size }),
          el("td", { style: { whiteSpace: "nowrap" } }, el("span", { class: "hash", title: f.sha256, text: `${f.sha256.slice(0, 12)}…` }), copyButton(() => f.sha256)))];
      })))))));

  /* snippets */
  const base = new URL("download/", location.href).href;
  const wave = site.waves.find((w) => w.in_paper)?.id || "2024";
  const snippets = [
    ["Python (pandas)", `import pandas as pd

base = "${base}"
sites = pd.read_parquet(base + "data/${wave}/sites.parquet")
pairs = pd.read_csv(base + "data/${wave}/site_user_agent.csv.gz")

retrieved = sites[sites.robots_retrieved == 1]
print((retrieved.n_blocked > 0).mean())  # share blocking >=1 AI bot
print(pairs[pairs.status == "blocked"].user_agent.value_counts().head())`],
    ["R (readr)", `library(readr)
library(dplyr)

base <- "${base}"
sites <- read_csv(paste0(base, "data/${wave}/sites.csv.gz"))
pairs <- read_csv(paste0(base, "data/${wave}/site_user_agent.csv.gz"))

sites |> filter(robots_retrieved == 1) |>
  summarise(share_blocking = mean(n_blocked > 0))
pairs |> filter(status == "blocked") |> count(user_agent, sort = TRUE)`],
    ["DuckDB (SQL)", `INSTALL httpfs; LOAD httpfs;

SELECT user_agent, count(*) AS sites
FROM read_csv_auto('${base}data/${wave}/site_user_agent.csv.gz')
WHERE status = 'blocked'
GROUP BY user_agent
ORDER BY sites DESC
LIMIT 10;`],
  ];
  $("#snippets").replaceChildren(...snippets.map(([title, code]) => el("div", { class: "card", style: { minWidth: "0" } },
    el("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" } }, el("h3", { style: { margin: 0 }, text: title }), copyButton(() => code)),
    el("pre", {}, el("code", { text: code })))));
}

main().catch((e) => showError($("#main"), e));
