# Codebook

`2024/` holds the scan used in the article. All files are UTF-8; CSVs have a header row; `.csv.gz` files are
gzip-compressed CSVs that pandas, R and DuckDB read directly.

```
data/
├── 2024/
│   ├── sites.csv.gz              one row per site on the Tranco list (1,000,000 rows)
│   ├── sites.parquet             the same table, typed, for Python / R / DuckDB
│   ├── site_user_agent.csv.gz    one row per site × AI user-agent string the file names
│   ├── user_agent_order.json     the 56 strings, in the scraper's order
│   ├── build_meta.json           build log: input checksums, counts, validation checks
│   ├── domain_mismatches_sample.csv
│   └── derived/                  the article's tables and figure data, plus extra findings
```

## Definitions used throughout

| Term | Meaning |
|---|---|
| **Site** | A pay-level domain on the Tranco top-million list (2024: list `93JZ2`, 22 October 2024). |
| **Retrieved** | The scan obtained a robots.txt file. The scraper opened `http://<domain>`, followed redirects, and fetched `/robots.txt` at the root of the final host. 843,089 of 1,000,000 sites in 2024. |
| **Names a bot** | The file contains one of the 56 user-agent strings. Matching is a **case-sensitive substring** search, as in the original scraper: `GPTBot` is not matched by `gptbot`, and a short string such as `Applebot` also matches `Applebot-Extended`. |
| **Blocked** | The file names the bot and a robots.txt parser (reppy, with Protego as a fallback) says the bot may **not** fetch `/`. |
| **Permitted** | The file names the bot and the parser says the bot **may** fetch `/` (including files that disallow only some paths). |
| **Not counted** | Rules that apply only through `User-agent: *` are not counted as naming any bot. |
| **Tranche** | Popularity band, labelled as in the article: `[1,100)` = ranks 1–99, `[100,1K)` = 100–999, `[1K,10K)`, `[10K,100K)`, `[100K,1M)` (this last band also includes rank 1,000,000). |

## `sites.csv.gz` / `sites.parquet`

| Column | Type | Description |
|---|---|---|
| `rank` | integer | Tranco rank, 1–1,000,000. Unique. |
| `domain` | string | Domain as it appears on the Tranco list (lower case; internationalised names in punycode, `xn--…`). |
| `tranche` | string | Popularity band (see above). |
| `robots_retrieved` | 0/1 | 1 if a robots.txt file was retrieved. |
| `robots_url` | string | URL the robots.txt was fetched from, after redirects (for example `https://www.google.com/robots.txt`, or `https://aws.amazon.com/robots.txt` for amazonaws.com). Empty when not retrieved. |
| `n_mentioned` | integer | Number of the 56 strings the file names. Empty when not retrieved. |
| `n_blocked` | integer | Number of named strings that are blocked. Empty when not retrieved. |
| `n_permitted` | integer | Number of named strings that are permitted. Empty when not retrieved. |
| `blocked` | string | The blocked strings, separated by `\|`, in scraper order. Empty if none. |
| `permitted` | string | The permitted strings, separated by `\|`, in scraper order. Empty if none. |

`n_mentioned = n_blocked + n_permitted` for every retrieved site.

## `site_user_agent.csv.gz`

The long form of the `blocked` and `permitted` columns: one row for each site and
string the file names (2024: 294,716 rows). Sites whose file names no AI bot have no
rows here.

| Column | Type | Description |
|---|---|---|
| `rank` | integer | Tranco rank. |
| `domain` | string | Domain. |
| `user_agent` | string | One of the 56 strings in `user_agent_order.json` / `config/user_agents.csv`. |
| `status` | string | `blocked` or `permitted`. |

## `user_agent_order.json`

`{"user_agents_in_scraper_order": [...]}`: the 56 strings in the order the scraper
tested them. Lists in `sites.csv.gz` follow this order. Metadata for each string
(operator, category, the article's Table 7 entry, notes) is in
[`config/user_agents.csv`](../config/user_agents.csv).

## `build_meta.json`

How the tidy files were built from the raw scan output: file names, sizes and SHA-256
of the raw inputs, row counts, the raw value counts of each status column, and the
results of consistency checks (56 rows per site, one URL per site, every rank on the
Tranco list, and so on).

## `domain_mismatches_sample.csv`

Sites whose domain in the raw scan output differs from the Tranco list (`rank`, Tranco
`domain`, the raw value `tt_min`). In 2024 there is one: rank 804,116, recorded as
`.data:` instead of `retri.xyz`. The Tranco domain is used everywhere.

## `derived/`

| File | Contents |
|---|---|
| `table1_top_user_agents.csv` | The article's Table 1. Columns: `tranche`, `list` (`most_blocked`, `most_permitted`, `least_blocked`, `least_permitted`), `position` (1–5), `user_agent`, `count` (sites). Ties keep the original code's order. |
| `table2_tranche_summary.csv` | The article's Table 2, per tranche plus a `Sum` row. `ranks_in_tranche`; `files` = robots.txt retrieved and `files_pct` = share of ranks; `mention` / `block` / `permit` = sites naming / blocking / permitting at least one bot, and `*_pct` = share of retrieved files. |
| `figure1_bins1000_published_range.csv` | Data for Figure 1: 1,000-rank bins `(bin_start, bin_end]` up to the article's last edge (2024: 843,000). `sites` = retrieved files in the bin; `sites_block`, `sites_permit`, `sites_mention` = files blocking / permitting / naming at least one bot; `pct_*` = those counts ÷ `sites`. |
| `figure1_bins1000_full_range.csv` | The same for all 1,000,000 ranks. |
| `figure2_bins10000_published_range.csv` | Data for Figure 2: per `user_agent` and 10,000-rank bin, the number of sites that block it (`blocked`) and permit it (`permitted`), up to the article's last edge (2024: 840,000). |
| `figure2_bins10000_full_range.csv` | The same for all ranks. |
| `figure_meta.json` | The figures' last bin edges, the number of retrieved files beyond them, the five bots highlighted in Figure 2. |
| `user_agent_totals.csv` | Per string: sites naming (`mentioned`), blocking and permitting it, overall and per tranche (`blocked_[1,100)`, …). |
| `user_agent_counts_by_tranche_long.csv` | The same counts in long form: `tranche`, `status`, `user_agent`, `count`, and `first_rank` (the highest-ranked site in the tranche with that status). |
| `findings.json` | Every analysis on the website's Findings page (list sizes, copied lists, the rank-190K spike, company-level patterns, co-blocking, top-level domains, where files were served from). |
| `findings_top_blocklist_templates.csv` | The 20 most common identical blocklists naming three or more bots: `user_agents` (`\|`-separated), `sites` using exactly that list, `n_user_agents`, rank range and median, most common top-level domain and its share, and up to six example sites (highest-ranked first). |
| `findings_top_permitlist_templates.csv` | The same for the 12 most common permit lists naming three or more bots. |
| `findings_tld.csv` | Per top-level domain with at least 1,000 retrieved files: `sites`, `block_rate`, `permit_rate`, `mention_rate`, `block_rate_popularity_adjusted` (directly standardised to the overall mix of tranches), `share_in_top100k`. |
| `validation_against_paper.json` | Each number printed in the article, the rebuilt value and whether they match (2024: 90 of 90). Order notes record ties printed in a different order. |

## Raw scan output (Zenodo only)

The raw files are too large for git and are in the Zenodo record the article cites,
<https://doi.org/10.5281/zenodo.24837355>:
`<wave>_raw_scan_output.csv.gz` and `<wave>_tranco_<list>_<date>.csv.gz`. The raw
output has one row per retrieved robots.txt file and user-agent string (2024: 843,089
files × 56 strings = 47,212,984 rows); sites whose file was not retrieved have no rows.
Its status values map to the tidy data as follows:

| Raw value | Tidy value |
|---|---|
| `prohibited from access` | `blocked` |
| `allowed to access` | `permitted` |
| `unknown` (with `no_mention_of_this_bot`) | not named: no row in `site_user_agent.csv.gz` |

`pipeline/build_wave.py` performs this conversion and checks it.
