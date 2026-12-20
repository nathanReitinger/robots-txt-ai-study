"""Export everything the static website needs into docs/data/.

* docs/data/site.json                 waves, DOIs, build info, validation summary
* docs/data/user_agents.json          user-agent metadata (Table 7 + flags)
* docs/data/validation.json           published-vs-reproduced check table
* docs/data/downloads.json            downloadable files with sizes/checksums
* docs/data/<wave>/overview.json      headline counts, Table 2, retrieval rates
* docs/data/<wave>/figure1.json       1,000-rank bins (full range; client slices)
* docs/data/<wave>/figure2.json       10,000-rank bins per user-agent
* docs/data/<wave>/tables.json        Table 1 + per-tranche user-agent counts
* docs/data/<wave>/findings.json      extra analyses
* docs/data/<wave>/explorer.json.gz   every site that names >=1 AI user-agent
* docs/data/lookup/<wave>/<xx>.json.gz  1M-domain lookup, 256 hash shards
* docs/data/<wave>/status.bin.gz      one byte per rank: whether a robots.txt was retrieved, and what it says
* docs/data/ranks/<wave>/<nn>.json.gz   domains by rank, 10,000 per file
* docs/data/suggest/<wave>/<key>.json.gz  autocomplete: domains by first two characters

Usage: python pipeline/site_data.py
"""
from __future__ import annotations

import datetime as dt
import gzip
import json
import shutil

import numpy as np
import pandas as pd

from common import (DATA, DOCS_DATA, ROOT, TRANCHES, file_info, load_site_ua,
                    load_sites, load_user_agents, load_waves, wave_available,
                    write_json)

SITE_CONFIG = {
    "title": "robots.txt and AI bots: one million websites",
    "article": {
        "title": "robots.txt",
        "author": "Nathan Reitinger",
        "venue": "Northwestern Journal of Technology and Intellectual Property",
    },
    # Zenodo. The article prints the DOI that covers every version of the record
    # (10.5281/zenodo.24837355); it always opens the newest version, records/24838189,
    # which holds the files. "version_doi" is that version's own DOI. "published" is the
    # record's publication date, which gives the dataset citation its year (the Zenodo
    # bundle uses it; the site's citations take theirs from ZENODO_PUBLISHED in core.js).
    "zenodo": {"record": "https://zenodo.org/records/24838189",
               "doi": "10.5281/zenodo.24837355",
               "version_doi": "10.5281/zenodo.24838189",
               "published": "2026-12-04"},
    # GitHub repository (owner/name); used for the footer, Data and Methods links.
    "github_repo": "nathanReitinger/robots-txt-ai-study",
}


def fnv1a(s: str) -> int:
    h = 0x811C9DC5
    for b in s.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def gz_json(obj, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    with open(path, "wb") as f:
        with gzip.GzipFile(filename="", mode="wb", fileobj=f, mtime=0, compresslevel=9) as gz:
            gz.write(raw)
    return len(raw)


def url_code(domain: str, url: str):
    if not url:
        return None
    for code, tpl in ((1, "https://www.{d}/robots.txt"), (2, "https://{d}/robots.txt"),
                      (3, "http://www.{d}/robots.txt"), (4, "http://{d}/robots.txt")):
        if url == tpl.format(d=domain):
            return code
    return url


def nz(x):
    if x is None:
        return None
    if isinstance(x, (float, np.floating)) and np.isnan(x):
        return None
    return round(float(x), 6)


def tidy_summary(sites: pd.DataFrame, sua: pd.DataFrame) -> dict:
    """Headline counts computed from the tidy tables, so they never depend on how a
    wave's data was built (build_wave.py writes the same numbers to build_meta.json)."""
    ret = sites["robots_retrieved"] == 1
    r = sites.loc[ret]
    return {
        "sites_in_list": int(len(sites)),
        "robots_retrieved": int(ret.sum()),
        "sites_mentioning_any": int((r["n_mentioned"] > 0).sum()),
        "sites_blocking_any": int((r["n_blocked"] > 0).sum()),
        "sites_permitting_any": int((r["n_permitted"] > 0).sum()),
        "site_user_agent_rows": int(len(sua)),
        "blocked_rows": int((sua["status"] == "blocked").sum()),
        "permitted_rows": int((sua["status"] == "permitted").sum()),
    }


def export_wave(wave: dict, ua_index: dict):
    wid = wave["id"]
    der = DATA / wid / "derived"
    out = DOCS_DATA / wid
    sites = load_sites(wid)
    sua = load_site_ua(wid)
    order = json.load(open(DATA / wid / "user_agent_order.json"))["user_agents_in_scraper_order"]
    fmeta = json.load(open(der / "figure_meta.json"))
    bpath = DATA / wid / "build_meta.json"
    build = json.load(open(bpath)) if bpath.exists() else {}
    tidy = tidy_summary(sites, sua)
    prior = build.get("summary") or {}
    for k, v in tidy.items():
        if k in prior and prior[k] != v:
            print(f"  [{wid}] note: build_meta {k}={prior[k]} differs from tidy data {v}; using tidy data")
    build["summary"] = {**prior, **tidy}

    # overview ---------------------------------------------------------------
    t2 = pd.read_csv(der / "table2_tranche_summary.csv")
    findings = json.load(open(der / "findings.json"))
    write_json({
        "wave": wid, "label": wave["label"], "summary": build["summary"],
        "table2": [{k: (nz(v) if isinstance(v, float) else v) for k, v in r.items()}
                   for r in t2.to_dict("records")],
        "retrieval_by_tranche": findings["retrieval_by_tranche"],
        "figure_meta": fmeta,
    }, out / "overview.json")

    # figure 1 ----------------------------------------------------------------
    f1 = pd.read_csv(der / "figure1_bins1000_full_range.csv")
    write_json({
        "width": 1000, "published_last_edge": fmeta["figure1_published_last_edge"],
        "spike_peak": (findings["spike"]["template"]["peak_bin_start"]
                       if (findings.get("spike") or {}).get("found") else None),
        "columns": ["bin_start", "sites", "sites_block", "sites_permit", "sites_mention"],
        "rows": f1[["bin_start", "sites", "sites_block", "sites_permit", "sites_mention"]]
        .astype(int).values.tolist(),
    }, out / "figure1.json")

    # figure 2 ----------------------------------------------------------------
    f2 = pd.read_csv(der / "figure2_bins10000_full_range.csv")
    starts = sorted(f2["bin_start"].unique().tolist())
    series = {}
    for ua, g in f2.groupby("user_agent", sort=False):
        g = g.sort_values("bin_start")
        series[ua] = {"b": g["blocked"].astype(int).tolist(), "p": g["permitted"].astype(int).tolist()}
    write_json({"width": 10_000, "published_last_edge": fmeta["figure2_published_last_edge"],
                "starts": starts, "order": order, "highlight": fmeta["paper_highlight_user_agents"],
                "series": series}, out / "figure2.json")

    # tables ------------------------------------------------------------------
    t1 = pd.read_csv(der / "table1_top_user_agents.csv")
    tot = pd.read_csv(der / "user_agent_totals.csv")
    write_json({"table1": t1.to_dict("records"),
                "totals": tot.to_dict("records"), "tranches": TRANCHES}, out / "tables.json")

    # findings ----------------------------------------------------------------
    write_json(findings, out / "findings.json")

    # explorer: every site naming at least one AI user-agent ----------------------
    sua = sua.copy()
    sua["i"] = sua["user_agent"].map(ua_index)
    b = sua[sua["status"] == "blocked"].groupby("rank")["i"].apply(list)
    p = sua[sua["status"] == "permitted"].groupby("rank")["i"].apply(list)
    ment = sites[(sites["robots_retrieved"] == 1) & (sites["n_mentioned"].fillna(0) > 0)]
    rows = [[int(r), d, b.get(r, []), p.get(r, [])] for r, d in zip(ment["rank"], ment["domain"])]
    raw = gz_json({"wave": wid, "columns": ["rank", "domain", "blocked", "permitted"],
                   "rows": rows}, out / "explorer.json.gz")
    print(f"  [{wid}] explorer rows={len(rows):,} raw={raw/1e6:.1f}MB gz={(out/'explorer.json.gz').stat().st_size/1e6:.2f}MB")

    # lookup shards ---------------------------------------------------------------
    look = DOCS_DATA / "lookup" / wid
    if look.exists():
        shutil.rmtree(look)
    shards = [dict() for _ in range(256)]
    bd, pdict = b.to_dict(), p.to_dict()
    for r, d, ok, url in zip(sites["rank"], sites["domain"], sites["robots_retrieved"], sites["robots_url"]):
        d = d.lower()
        if not ok:
            entry = [int(r)]
        else:
            u = url_code(d, url)
            bl, pl = bd.get(r), pdict.get(r)
            entry = [int(r), u] if (bl is None and pl is None) else [int(r), u, bl or [], pl or []]
        shards[fnv1a(d) >> 24][d] = entry
    tot_raw = 0
    for i, sh in enumerate(shards):
        tot_raw += gz_json({"wave": wid, "e": sh}, look / f"{i:02x}.json.gz")
    gz_total = sum(f.stat().st_size for f in look.iterdir())
    print(f"  [{wid}] lookup shards raw={tot_raw/1e6:.1f}MB gz={gz_total/1e6:.1f}MB")
    export_rank_data(wid, sites)
    return build


def suggest_key(domain: str) -> str:
    """Autocomplete shard of a domain: its first two characters, anything outside
    a-z, 0-9 and "-" written as "_" (the site's JavaScript does the same)."""
    return "".join(c if ("a" <= c <= "z" or "0" <= c <= "9" or c == "-") else "_" for c in domain[:2].ljust(2, "_"))


def export_rank_data(wid: str, sites: pd.DataFrame):
    """Per-rank files for the dot map, the bin drill-downs and the autocomplete.

    status.bin.gz holds one byte per rank (index = rank - 1): 0 no robots.txt
    retrieved, 1 names no AI bot, 2 names AI bots only to permit them, 2 + k
    blocks k of the 56 user-agent strings. ranks/ holds the domains in rank order. suggest/ holds every
    domain under its two-character key, most popular first, with a status code
    (0 none, 1 names none, 2 permits only, 3 blocks); _top.json.gz has the top 2,000.
    """
    s = sites.sort_values("rank").reset_index(drop=True)
    n = len(s)
    assert s["rank"].iloc[0] == 1 and s["rank"].iloc[-1] == n, "ranks must run 1..N without gaps"
    dom = s["domain"].str.lower().tolist()
    ok = s["robots_retrieved"].fillna(0).astype(int).to_numpy()
    nb = s["n_blocked"].fillna(0).astype(int).to_numpy()
    nm = s["n_mentioned"].fillna(0).astype(int).to_numpy()
    status = np.where(ok == 0, 0, np.where(nb > 0, 2 + nb, np.where(nm > 0, 2, 1))).astype(np.uint8)
    out = DOCS_DATA / wid
    (out / "status.bin.gz").write_bytes(gzip.compress(status.tobytes(), compresslevel=9, mtime=0))

    ranks_dir = DOCS_DATA / "ranks" / wid
    if ranks_dir.exists():
        shutil.rmtree(ranks_dir)
    chunk = 10_000
    for k in range(0, n, chunk):
        gz_json({"wave": wid, "start": k + 1, "d": dom[k:k + chunk]}, ranks_dir / f"{k // chunk:02d}.json.gz")

    code = np.minimum(np.where(ok == 0, 0, np.where(nb > 0, 3, np.where(nm > 0, 2, 1))), 3)
    sug_dir = DOCS_DATA / "suggest" / wid
    if sug_dir.exists():
        shutil.rmtree(sug_dir)
    groups: dict[str, list[int]] = {}
    for i, d in enumerate(dom):
        groups.setdefault(suggest_key(d), []).append(i)
    for key, idx in groups.items():
        gz_json({"d": [dom[i] for i in idx], "r": [i + 1 for i in idx],
                 "s": "".join(str(int(code[i])) for i in idx)}, sug_dir / f"{key}.json.gz")
    top = range(min(2000, n))
    gz_json({"d": [dom[i] for i in top], "r": [i + 1 for i in top],
             "s": "".join(str(int(code[i])) for i in top)}, sug_dir / "_top.json.gz")
    size = lambda d: sum(f.stat().st_size for f in d.iterdir()) / 1e6
    print(f"  [{wid}] status.bin.gz {(out / 'status.bin.gz').stat().st_size / 1e3:.0f}KB; "
          f"ranks {size(ranks_dir):.1f}MB; suggest {len(groups) + 1} files {size(sug_dir):.1f}MB")


def downloads(waves):
    files = []
    desc = {
        "sites.csv.gz": "One row per Tranco rank (1,000,000 rows): domain, popularity tranche, whether robots.txt was retrieved, the robots.txt URL after redirects, counts and lists of AI user-agents blocked or permitted.",
        "sites.parquet": "Same table as sites.csv.gz in Apache Parquet (zstd).",
        "site_user_agent.csv.gz": "Long format: one row per (site, AI user-agent) pair that the site's robots.txt names, with status blocked/permitted.",
        "build_meta.json": "Build log: row counts, validation checks, SHA-256 of the raw inputs.",
        "user_agent_order.json": "The order in which the scraper tested the user-agent strings.",
    }
    dder = {
        "table1_top_user_agents.csv": "Table 1: top-5 (and bottom-5) user-agents blocked/permitted per tranche, ranked exactly as the original code.",
        "table2_tranche_summary.csv": "Table 2: files retrieved, sites mentioning / blocking / permitting per tranche.",
        "user_agent_totals.csv": "Per user-agent: sites blocking and permitting, overall and per tranche.",
        "user_agent_counts_by_tranche_long.csv": "Long format of user-agent counts per tranche and status.",
        "figure1_bins1000_published_range.csv": "Figure 1 data, ranks 1–843,000 as in the published figure.",
        "figure1_bins1000_full_range.csv": "Figure 1 data extended to the full 1–1,000,000 range.",
        "figure2_bins10000_published_range.csv": "Figure 2 data (blocked and permitted per user-agent per 10,000 ranks), published range.",
        "figure2_bins10000_full_range.csv": "Figure 2 data, full range.",
        "validation_against_paper.json": "Every number printed in the article compared with the value recomputed here.",
        "findings.json": "Additional analyses shown on the Findings page.",
        "findings_tld.csv": "Blocking rates by top-level domain.",
        "findings_top_blocklist_templates.csv": "The 20 most common identical blocklists naming three or more strings, with example sites.",
        "findings_top_permitlist_templates.csv": "The 12 most common identical permit lists naming three or more strings, with example sites.",
    }
    for w in waves:
        if not wave_available(w["id"]):
            continue
        base = DATA / w["id"]
        for name, d in desc.items():
            pth = base / name
            if pth.exists():
                files.append({"wave": w["id"], "group": "data", "name": name, "description": d,
                              **file_info(pth)})
        for name, d in dder.items():
            pth = base / "derived" / name
            if pth.exists():
                files.append({"wave": w["id"], "group": "derived", "name": name, "description": d,
                              **file_info(pth)})
    for pth, d in [(ROOT / "config" / "user_agents.csv", "The AI user-agent strings searched for, with operator, category and notes (paper Table 7)."),
                   (ROOT / "config" / "published_values.json", "Numbers transcribed from the article, used for validation."),
                   (ROOT / "config" / "waves.json", "Scan metadata: Tranco list ID and scan window.")]:
        files.append({"wave": "all", "group": "config", "name": pth.name, "description": d, **file_info(pth)})
    return files


def main():
    waves = load_waves()
    uas = load_user_agents()
    DOCS_DATA.mkdir(parents=True, exist_ok=True)
    avail = [w for w in waves if wave_available(w["id"])]
    # one global user-agent index shared by every wave
    order = json.load(open(DATA / avail[0]["id"] / "user_agent_order.json"))["user_agents_in_scraper_order"]
    ua_index = {ua: i for i, ua in enumerate(order)}
    meta = uas.set_index("user_agent").reindex(order).reset_index()
    write_json({"order": order, "rows": meta.to_dict("records")}, DOCS_DATA / "user_agents.json")

    builds = {}
    for w in avail:
        builds[w["id"]] = export_wave(w, ua_index)

    val_path = DATA / "2024" / "derived" / "validation_against_paper.json"
    val = json.load(open(val_path)) if val_path.exists() else None
    if val:
        write_json(val, DOCS_DATA / "validation.json")

    write_json(downloads(waves), DOCS_DATA / "downloads.json")

    site = dict(SITE_CONFIG)
    site["built_utc"] = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    site["waves"] = [{
        "id": w["id"], "label": w["label"], "short_label": w["short_label"],
        "in_paper": w["in_paper"], "tranco": w["tranco"], "scan_window": w["scan_window"],
        "wayback_timestamp": w.get("wayback_timestamp"),
        "available": wave_available(w["id"]),
        "summary": builds.get(w["id"], {}).get("summary"),
    } for w in waves]
    if val:
        site["validation"] = {"n_values_checked": val["n_values_checked"],
                              "n_values_matching": val["n_values_matching"],
                              "all_values_match": val["all_values_match"],
                              "order_notes": len(val["order_notes"])}
    write_json(site, DOCS_DATA / "site.json", compact=False)
    print("site data written to", DOCS_DATA.relative_to(ROOT))


if __name__ == "__main__":
    main()
