"""Build the tidy, validated dataset for one measurement wave.

Input  (raw, produced by the original scraper + real_a_best.py):
  * compiled CSV  - one row per (retrieved site x user-agent string), columns
        tranco_target, final_destination, bot, path,
        bot_listed_specifically, allowed_disallowed_to_scrape, rank
  * Tranco list   - rank,domain  (or id,url with a header)
  Both are read where config/waves.json points (or a .gz copy there), or from data/raw/
  under the names they have on Zenodo (see common.wave_input).

Output (data/<wave>/):
  * sites.csv.gz            one row per Tranco rank (1..1,000,000)
  * sites.parquet           same, columnar
  * site_user_agent.csv.gz  one row per (site, user-agent) the robots.txt names
  * user_agent_order.json   order in which the scraper tested user-agents
  * build_meta.json         counts, validation results, input checksums

The compiled CSV is fully recoverable from these files: every user-agent not
listed in site_user_agent for a retrieved site is "no_mention_of_this_bot /
unknown", the path column is always "/", and final_destination is
sites.robots_url.

Usage:  python pipeline/build_wave.py 2024 [--skip-sha]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time

import pandas as pd
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.csv as pv
import pyarrow.parquet as pq

from common import (RAW_STATUS_MAP, ROOT, load_user_agents, sha256_of,
                    tranche_of, wave_config, wave_dir, wave_input, wave_input_hint,
                    write_csv_gz, write_json)

COLS = ["tranco_target", "final_destination", "bot", "path",
        "bot_listed_specifically", "allowed_disallowed_to_scrape", "rank"]


def open_stream(path):
    if str(path).endswith(".gz"):
        return pa.input_stream(str(path), compression="gzip")
    return pa.input_stream(str(path))


def read_tranco(path) -> pd.DataFrame:
    with open(path) if not str(path).endswith(".gz") else __import__("gzip").open(path, "rt") as f:
        first = f.readline().strip().split(",")
    has_header = not first[0].strip().isdigit()
    if has_header:
        df = pd.read_csv(path, dtype=str, keep_default_na=False)
        rank_col = next(c for c in df.columns if c.lower() in ("rank", "id"))
        dom_col = next(c for c in df.columns if c.lower() in ("domain", "url"))
        df = df[[rank_col, dom_col]].rename(columns={rank_col: "rank", dom_col: "domain"})
    else:
        df = pd.read_csv(path, header=None, names=["rank", "domain"], dtype=str,
                         keep_default_na=False)
    df["rank"] = df["rank"].astype(int)
    df = df.sort_values("rank").reset_index(drop=True)
    return df


def stream_compiled(path):
    read_opts = pv.ReadOptions(block_size=1 << 26)
    conv_opts = pv.ConvertOptions(
        column_types={c: pa.string() for c in COLS if c != "rank"} | {"rank": pa.int64()},
        include_columns=COLS)
    reader = pv.open_csv(open_stream(path), read_options=read_opts,
                         convert_options=conv_opts)
    per_rank, mentions = [], []
    n_rows = 0
    first_site_order = None
    value_counts = {"path": {}, "bot_listed_specifically": {},
                    "allowed_disallowed_to_scrape": {}}
    combo_bad = 0
    for batch in reader:
        t = pa.Table.from_batches([batch])
        n_rows += t.num_rows
        if first_site_order is None:
            r0 = t["rank"][0].as_py()
            first = t.filter(pc.equal(t["rank"], r0))
            first_site_order = first["bot"].to_pylist()
        for col in value_counts:
            for d in pc.value_counts(t[col]).to_pylist():
                k = d["values"] if (d["values"] is None or len(d["values"]) < 60) else "<long>"
                value_counts[col][k] = value_counts[col].get(k, 0) + d["counts"]
        mentioned = pc.equal(t["bot_listed_specifically"], "yes_bot_specified")
        status = t["allowed_disallowed_to_scrape"]
        known = pc.is_in(status, value_set=pa.array(["allowed to access", "prohibited from access"]))
        # a mention must resolve to allowed/prohibited and vice versa
        combo_bad += pc.sum(pc.not_equal(mentioned, known)).as_py() or 0
        per_rank.append(t.group_by("rank").aggregate([
            ("tranco_target", "min"), ("tranco_target", "max"),
            ("final_destination", "min"), ("final_destination", "max"),
            ("bot", "count"), ("bot", "count_distinct")]))
        mentions.append(t.filter(mentioned).select(["rank", "bot", "allowed_disallowed_to_scrape"]))
    per_rank = pa.concat_tables(per_rank).group_by("rank").aggregate([
        ("tranco_target_min", "min"), ("tranco_target_max", "max"),
        ("final_destination_min", "min"), ("final_destination_max", "max"),
        ("bot_count", "sum"), ("bot_count_distinct", "sum")]).to_pandas()
    per_rank.columns = ["rank", "tt_min", "tt_max", "fd_min", "fd_max", "n_rows", "n_distinct"]
    mentions = pa.concat_tables(mentions).to_pandas()
    return per_rank, mentions, n_rows, first_site_order, value_counts, combo_bad


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("wave")
    ap.add_argument("--skip-sha", action="store_true", help="skip SHA-256 of raw inputs")
    args = ap.parse_args()

    cfg = wave_config(args.wave)
    compiled = wave_input(cfg, "compiled_csv")
    tranco_path = wave_input(cfg, "tranco_csv")
    if compiled is None or tranco_path is None:
        print(f"[{args.wave}] raw inputs not found: compiled={compiled} tranco={tranco_path}")
        print(f"  -> skipping. Put them at {wave_input_hint(cfg)}.")
        sys.exit(2)

    t0 = time.time()
    out = wave_dir(args.wave)
    print(f"[{args.wave}] reading {compiled}")
    per_rank, mentions, n_rows, order, vcounts, combo_bad = stream_compiled(compiled)
    print(f"[{args.wave}] {n_rows:,} rows, {len(per_rank):,} sites, {len(mentions):,} mentions "
          f"({time.time() - t0:.0f}s)")

    uas = load_user_agents()
    n_ua = len(order)
    checks = {}

    def check(name, ok, detail=""):
        checks[name] = {"ok": bool(ok), "detail": detail}
        print(f"  [{'ok' if ok else 'FAIL'}] {name} {detail}")

    check("rows_per_site_equal_ua_count", (per_rank["n_rows"] == n_ua).all(),
          f"{n_ua} user-agent strings per site; bad sites: {(per_rank['n_rows'] != n_ua).sum()}")
    check("no_duplicate_ua_within_site", (per_rank["n_distinct"] == n_ua).all(),
          f"bad sites: {(per_rank['n_distinct'] != n_ua).sum()}")
    check("one_domain_per_site", (per_rank["tt_min"] == per_rank["tt_max"]).all(),
          f"bad: {(per_rank['tt_min'] != per_rank['tt_max']).sum()}")
    check("one_robots_url_per_site", (per_rank["fd_min"] == per_rank["fd_max"]).all(),
          f"bad: {(per_rank['fd_min'] != per_rank['fd_max']).sum()}")
    check("mention_iff_resolved_status", combo_bad == 0, f"inconsistent rows: {combo_bad}")
    check("path_always_root", set(vcounts["path"]) == {"/"}, str(vcounts["path"]))
    unknown_uas = sorted(set(order) - set(uas["user_agent"]))
    check("all_user_agents_documented", not unknown_uas, f"undocumented: {unknown_uas}")

    # ---- join with the Tranco list ------------------------------------------------
    tranco = read_tranco(tranco_path)
    check("tranco_has_1M_unique_ranks",
          tranco["rank"].is_unique and len(tranco) == 1_000_000 and tranco["rank"].min() == 1,
          f"rows={len(tranco):,}")
    sites = tranco.merge(per_rank[["rank", "tt_min", "fd_min"]], on="rank", how="left",
                         validate="one_to_one")
    retrieved = sites["tt_min"].notna()
    unmatched = per_rank.loc[~per_rank["rank"].isin(tranco["rank"]), "rank"]
    check("every_scraped_rank_in_tranco", unmatched.empty, f"unmatched ranks: {len(unmatched)}")
    mism = retrieved & (sites["tt_min"] != sites["domain"])
    check("scraped_domain_matches_tranco", mism.mean() < 0.001,
          f"mismatched domains: {int(mism.sum())}")
    if mism.any():
        sites.loc[mism, ["rank", "domain", "tt_min"]].head(50).to_csv(out / "domain_mismatches_sample.csv", index=False)

    # ---- per-site summaries ----------------------------------------------------------
    m = mentions.rename(columns={"bot": "user_agent"})
    m["status"] = m["allowed_disallowed_to_scrape"].map(RAW_STATUS_MAP)
    order_idx = {ua: i for i, ua in enumerate(order)}
    m["ua_order"] = m["user_agent"].map(order_idx)
    m = m.sort_values(["rank", "ua_order"]).reset_index(drop=True)

    def joined(status):
        s = m[m["status"] == status].groupby("rank")["user_agent"].agg("|".join)
        return s

    blocked_lists, permitted_lists = joined("blocked"), joined("permitted")
    n_b = m[m["status"] == "blocked"].groupby("rank").size()
    n_p = m[m["status"] == "permitted"].groupby("rank").size()

    sites["tranche"] = tranche_of(sites["rank"]).values
    sites["robots_retrieved"] = retrieved.astype(int)
    sites["robots_url"] = sites["fd_min"].fillna("")
    sites = sites.set_index("rank")
    for col, ser in [("n_blocked", n_b), ("n_permitted", n_p)]:
        sites[col] = ser.reindex(sites.index).fillna(0).astype("Int64")
        sites.loc[sites["robots_retrieved"] == 0, col] = pd.NA
    sites["n_mentioned"] = (sites["n_blocked"] + sites["n_permitted"]).astype("Int64")
    sites["blocked"] = blocked_lists.reindex(sites.index).fillna("")
    sites["permitted"] = permitted_lists.reindex(sites.index).fillna("")
    sites = sites.reset_index()[["rank", "domain", "tranche", "robots_retrieved", "robots_url",
                                 "n_mentioned", "n_blocked", "n_permitted", "blocked", "permitted"]]

    site_ua = m.merge(sites[["rank", "domain"]], on="rank", how="left")[
        ["rank", "domain", "user_agent", "status"]]

    # ---- write --------------------------------------------------------------------
    write_csv_gz(sites, out / "sites.csv.gz")
    pq.write_table(pa.Table.from_pandas(sites, preserve_index=False), out / "sites.parquet",
                   compression="zstd")
    write_csv_gz(site_ua, out / "site_user_agent.csv.gz")
    write_json({"user_agents_in_scraper_order": order}, out / "user_agent_order.json", compact=False)

    n_ret = int(retrieved.sum())
    summary = {
        "sites_in_list": int(len(sites)),
        "robots_retrieved": n_ret,
        "sites_mentioning_any": int((sites["n_mentioned"] > 0).sum()),
        "sites_blocking_any": int((sites["n_blocked"] > 0).sum()),
        "sites_permitting_any": int((sites["n_permitted"] > 0).sum()),
        "site_user_agent_rows": int(len(site_ua)),
        "blocked_rows": int((site_ua["status"] == "blocked").sum()),
        "permitted_rows": int((site_ua["status"] == "permitted").sum()),
        "user_agent_strings": n_ua,
        "compiled_rows": int(n_rows),
    }
    meta = {
        "wave": args.wave,
        "built_utc": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
        "inputs": {
            "compiled_csv": {"file": compiled.name, "bytes": compiled.stat().st_size,
                             "sha256": None if args.skip_sha else sha256_of(compiled)},
            "tranco_csv": {"file": tranco_path.name, "bytes": tranco_path.stat().st_size,
                           "sha256": None if args.skip_sha else sha256_of(tranco_path)},
        },
        "summary": summary,
        "raw_value_counts": vcounts,
        "checks": checks,
    }
    write_json(meta, out / "build_meta.json", compact=False)
    print(json.dumps(summary, indent=2))
    failed = [k for k, v in checks.items() if not v["ok"]]
    if failed:
        print(f"[{args.wave}] FAILED checks: {failed}")
        sys.exit(1)
    print(f"[{args.wave}] done in {time.time() - t0:.0f}s -> {out.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
