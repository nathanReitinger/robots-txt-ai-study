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
| **Retrieved** | The scan obtained a robots.txt file. The scraper opened `http://<domain>`, followed redirects, and fetched `/robots.txt`, normally at the root of the final host (see `robots_url`). 843,089 of 1,000,000 sites in 2024. |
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
| `robots_url` | string | URL the robots.txt was fetched from, after redirects (for example `https://www.google.com/robots.txt`, or `https://aws.amazon.com/robots.txt` for amazonaws.com). Empty when not retrieved. For 36 retrieved sites, none of which names a string, the recorded URL is not at a host's root, for example `about:blank.about:blank/robots.txt` (11 sites) or `/robots.txt` (rank 804,116). |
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
[`config/user_agents.csv`](../config/user_agents.csv), described below.

## `config/user_agents.csv`

One row for each of the 56 strings (in the Zenodo record, `user_agents.csv`):

| Column | Description |
|---|---|
| `user_agent` | The string, exactly as searched for. |
| `table7_entry` | The bot's entry in the article's Table 7, which lists 40 bots; variants share their primary string's entry. Empty for the two artifacts. |
| `operator` | The company or organisation behind the bot. |
| `category` | What the bot is for: `training`, `assistant & AI search`, `data & analytics`, `general`, `tool`, `undisclosed`, or `artifact`. |
| `string_type` | `primary` (the name in Table 7); `variant`, `case variant`, `spelling variant` or `version variant` of a primary string; or `artifact`: `YouBotAmazonbot` and `YouBotApplebot-Extended`, two concatenation errors in the original list that no file contains. |
| `variant_of` | For a variant, the primary string it belongs to. Empty otherwise. |
| `note` | A short description of the string. |

## `config/waves.json` and `config/published_values.json`

[`config/waves.json`](../config/waves.json) describes each scan the pipeline builds: `id`,
`label`, `short_label`, `in_paper` (whether the article uses it), `tranco` (the list's ID,
date, type and permalink, and how the ID was established), `scan_window`, `inputs` (the
paths of its raw files) and `wayback_timestamp` (the date the website's links to archived
copies of robots.txt files ask the Wayback Machine for). [`config/published_values.json`](../config/published_values.json) holds
the numbers printed in the article (Part IV and Tables 1–2); `pipeline/paper_artifacts.py`
compares them with the rebuilt values and writes `derived/validation_against_paper.json`.

## `build_meta.json`

How the tidy files were built from the raw scan output: file names, sizes and SHA-256
of the raw inputs, row counts, the raw value counts of each status column, and the
results of consistency checks (56 rows per retrieved site, one robots.txt URL per site,
every scraped rank on the Tranco list, and so on).

## `domain_mismatches_sample.csv`

Sites whose domain in the raw scan output differs from the Tranco list (`rank`, Tranco
`domain`, the raw value `tt_min`). In 2024 there is one: rank 804,116, recorded as
`.data:` instead of `retri.xyz`. The Tranco domain is used everywhere.

## `derived/`

| File | Contents |
|---|---|
| `table1_top_user_agents.csv` | The article's Table 1. Columns: `tranche`, `list` (`most_blocked`, `most_permitted`, `least_blocked`, `least_permitted`), `position` (1–5), `user_agent`, `count` (sites). Ties keep the original code's order. |
| `table2_tranche_summary.csv` | The article's Table 2: one row per `tranche` plus a `Sum` row. `ranks_in_tranche`; `files` = robots.txt files retrieved and `files_pct` = their share of the ranks; `mention` / `block` / `permit` = sites naming / blocking / permitting at least one bot, and `mention_pct` / `block_pct` / `permit_pct` = their share of retrieved files. The `*_pct` columns are percentages (0–100). |
| `figure1_bins1000_published_range.csv` | Data for Figure 1: 1,000-rank bins up to the article's last edge (2024: 843,000). `bin` labels the interval `(bin_start, bin_end]`, for example `(0, 1000]`; `sites` = retrieved files in the bin; `sites_block`, `sites_permit`, `sites_mention` = files blocking / permitting / naming at least one bot; `pct_block`, `pct_permit`, `pct_mention` = those counts ÷ `sites`, as fractions (0–1). |
| `figure1_bins1000_full_range.csv` | The same for all 1,000,000 ranks. |
| `figure2_bins10000_published_range.csv` | Data for Figure 2: per `user_agent` and 10,000-rank bin (`bin`, `bin_start`, `bin_end`, as in Figure 1), the number of sites that block it (`blocked`) and permit it (`permitted`), up to the article's last edge (2024: 840,000). |
| `figure2_bins10000_full_range.csv` | The same for all ranks. |
| `figure_meta.json` | The figures' last bin edges, the number of retrieved files beyond them, the five bots highlighted in Figure 2. |
| `user_agent_totals.csv` | Per `user_agent`: sites naming (`mentioned`), blocking (`blocked`) and permitting (`permitted`) it, and the blocked and permitted counts per tranche (`blocked_[1,100)` … `blocked_[100K,1M)`, `permitted_[1,100)` … `permitted_[100K,1M)`). |
| `user_agent_counts_by_tranche_long.csv` | The per-tranche counts in long form: `tranche`, `status` (`blocked` or `permitted`), `user_agent`, `count`, and `first_rank` (the highest-ranked site in the tranche with that status). |
| `findings.json` | Every analysis on the website's Findings page (list sizes, copied lists, the rank-190K spike, company-level patterns, co-blocking, top-level domains, where files were served from). |
| `findings_top_blocklist_templates.csv` | The 20 most common identical blocklists naming three or more strings: `user_agents` (`\|`-separated), `sites` using exactly that list, `n_user_agents` (strings in the list), the rank range and median of those sites (`rank_min`, `rank_median`, `rank_max`), their most common top-level domain (`top_tld`) and its share (`top_tld_share`, 0–1), and `examples`: up to six of the sites, highest-ranked first (`\|`-separated). |
| `findings_top_permitlist_templates.csv` | The same for the 12 most common permit lists naming three or more strings. |
| `findings_tld.csv` | The 30 top-level domains with the most retrieved files (each has at least 1,000): `tld`, `sites` (retrieved files), and as fractions (0–1) `block_rate`, `permit_rate`, `mention_rate`, `block_rate_popularity_adjusted` (directly standardised to the overall mix of tranches), `share_in_top100k`. |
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

The columns of `<wave>_raw_scan_output.csv.gz`, as the original scraper wrote them:

| Column | Description |
|---|---|
| `tranco_target` | The domain visited, from the Tranco list. In 2024 it differs from the Tranco domain only at rank 804,116 (see `domain_mismatches_sample.csv`). |
| `final_destination` | URL of the robots.txt that was read, after following redirects from `http://<domain>` (`robots_url` in `sites.csv.gz`, including its 36 irregular values). |
| `bot` | The user-agent string searched for: one of the 56. |
| `path` | The path tested: always `/`. |
| `bot_listed_specifically` | `yes_bot_specified` if the file contains the string (case-sensitive substring), otherwise `no_mention_of_this_bot`. |
| `allowed_disallowed_to_scrape` | The parser's verdict for the string on `/`: `prohibited from access`, `allowed to access`, or `unknown` when the file does not name it. |
| `rank` | Tranco rank. |

`<wave>_tranco_<list>_<date>.csv.gz` is the Tranco list the scan used. Unlike the other
CSVs, it has no header row: two columns, the rank and the domain (2024: 1,000,000 rows).
