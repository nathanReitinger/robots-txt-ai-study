"""Recompute the paper's Tables 1-2 and Figures 1-2 for a wave, and (for the
2024 wave) verify every number against the published article.

The computations mirror real_a_best.py exactly, including two details that
matter for exact reproduction:

* Figure 1 bins Tranco *rank* into 1,000-wide bins whose edges run from 0 to
  the number of retrieved sites (843,089 -> last edge 843,000). Sites ranked
  above that edge fall outside every bin, so the published figure covers ranks
  1-843,000. Figure 2 does the same with 10,000-wide bins (last edge 840,000).
  We output both the "published" range and the "full" 1-1,000,000 range.
* Table 1 ranks user-agents with collections.Counter.most_common, whose ties
  keep first-seen order (sites in rank order, user-agents in scraper order).

Outputs go to data/<wave>/derived/.
Usage: python pipeline/paper_artifacts.py 2024
"""
from __future__ import annotations

import argparse
import json
import sys

import numpy as np
import pandas as pd

from common import (CONFIG, DATA, TRANCHE_SIZES, TRANCHES, load_site_ua,
                    load_sites, tranche_of, write_csv, write_json)

PAPER_HIGHLIGHT = ["GPTBot", "CCBot", "Google-Extended", "ChatGPT-User", "PetalBot"]


def bin_label(start, end):
    return f"({start}, {end}]"


def table2(ret: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for t in TRANCHES:
        g = ret[ret["tranche"] == t]
        files = len(g)
        rows.append({
            "tranche": t, "ranks_in_tranche": TRANCHE_SIZES[t],
            "files": files, "files_pct": 100 * files / TRANCHE_SIZES[t],
            "mention": int((g["n_mentioned"] > 0).sum()),
            "block": int((g["n_blocked"] > 0).sum()),
            "permit": int((g["n_permitted"] > 0).sum()),
        })
    df = pd.DataFrame(rows)
    for c in ["mention", "block", "permit"]:
        df[f"{c}_pct"] = 100 * df[c] / df["files"]
    total = {"tranche": "Sum", "ranks_in_tranche": 1_000_000,  # all ranks, incl. rank 1,000,000
             "files": int(df["files"].sum()), "mention": int(df["mention"].sum()),
             "block": int(df["block"].sum()), "permit": int(df["permit"].sum())}
    total["files_pct"] = 100 * total["files"] / 1_000_000
    for c in ["mention", "block", "permit"]:
        total[f"{c}_pct"] = 100 * total[c] / total["files"]
    df = pd.concat([df, pd.DataFrame([total])], ignore_index=True)
    return df[["tranche", "ranks_in_tranche", "files", "files_pct", "mention", "mention_pct",
               "block", "block_pct", "permit", "permit_pct"]]


def ua_tranche_counts(sua: pd.DataFrame, order: list[str]) -> pd.DataFrame:
    """Counts of sites per (tranche, status, user_agent) + Counter tie-break key."""
    order_idx = {ua: i for i, ua in enumerate(order)}
    g = sua.groupby(["tranche", "status", "user_agent"]).agg(
        count=("rank", "size"), first_rank=("rank", "min")).reset_index()
    g["ua_order"] = g["user_agent"].map(order_idx)
    return g.sort_values(["tranche", "status", "count", "first_rank", "ua_order"],
                         ascending=[True, True, False, True, True])


def table1(counts: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for t in TRANCHES:
        for status, most_key, least_key in [("blocked", "most_blocked", "least_blocked"),
                                            ("permitted", "most_permitted", "least_permitted")]:
            g = counts[(counts["tranche"] == t) & (counts["status"] == status)]
            for i, r in enumerate(g.head(5).itertuples(), 1):
                rows.append({"tranche": t, "list": most_key, "position": i,
                             "user_agent": r.user_agent, "count": int(r.count)})
            for i, r in enumerate(g.tail(5).itertuples(), 1):
                rows.append({"tranche": t, "list": least_key, "position": i,
                             "user_agent": r.user_agent, "count": int(r.count)})
    return pd.DataFrame(rows)


def figure1(ret: pd.DataFrame, width: int, last_edge: int) -> pd.DataFrame:
    k = (ret["rank"].to_numpy() - 1) // width
    df = pd.DataFrame({"k": k, "block": (ret["n_blocked"] > 0).to_numpy(),
                       "permit": (ret["n_permitted"] > 0).to_numpy(),
                       "mention": (ret["n_mentioned"] > 0).to_numpy()})
    agg = df.groupby("k").agg(sites=("block", "size"), sites_block=("block", "sum"),
                              sites_permit=("permit", "sum"),
                              sites_mention=("mention", "sum"))
    n_bins = last_edge // width
    agg = agg.reindex(range(n_bins), fill_value=0)
    agg["bin_start"] = agg.index * width
    agg["bin_end"] = agg["bin_start"] + width
    agg["bin"] = [bin_label(s, e) for s, e in zip(agg["bin_start"], agg["bin_end"])]
    for c in ["block", "permit", "mention"]:
        agg[f"pct_{c}"] = np.where(agg["sites"] > 0, agg[f"sites_{c}"] / agg["sites"].clip(lower=1), np.nan)
    return agg.reset_index(drop=True)[["bin", "bin_start", "bin_end", "sites", "sites_block",
                                       "sites_permit", "sites_mention", "pct_block",
                                       "pct_permit", "pct_mention"]]


def figure2(sua: pd.DataFrame, order: list[str], width: int, last_edge: int) -> pd.DataFrame:
    n_bins = last_edge // width
    s = sua.copy()
    s["k"] = (s["rank"] - 1) // width
    s = s[s["k"] < n_bins]
    piv = s.groupby(["user_agent", "status", "k"]).size().unstack("status", fill_value=0)
    idx = pd.MultiIndex.from_product([order, range(n_bins)], names=["user_agent", "k"])
    piv = piv.reindex(idx, fill_value=0).reset_index()
    for c in ["blocked", "permitted"]:
        if c not in piv:
            piv[c] = 0
    piv["bin_start"] = piv["k"] * width
    piv["bin_end"] = piv["bin_start"] + width
    piv["bin"] = [bin_label(a, b) for a, b in zip(piv["bin_start"], piv["bin_end"])]
    return piv[["user_agent", "bin", "bin_start", "bin_end", "blocked", "permitted"]]


def ua_totals(sua: pd.DataFrame, order: list[str]) -> pd.DataFrame:
    p = sua.groupby(["user_agent", "status"]).size().unstack(fill_value=0)
    p = p.reindex(order, fill_value=0)
    for c in ["blocked", "permitted"]:
        if c not in p:
            p[c] = 0
    p["mentioned"] = p["blocked"] + p["permitted"]
    by_t = sua.groupby(["user_agent", "tranche", "status"]).size().unstack(["status", "tranche"], fill_value=0)
    out = p[["mentioned", "blocked", "permitted"]].copy()
    for status in ["blocked", "permitted"]:
        for t in TRANCHES:
            col = (status, t)
            out[f"{status}_{t}"] = by_t[col].reindex(order, fill_value=0) if col in by_t else 0
    out.index.name = "user_agent"
    return out.reset_index()


def validate(published: dict, t2: pd.DataFrame, t1: pd.DataFrame, sites: pd.DataFrame,
             totals: pd.DataFrame) -> dict:
    checks = []

    def add(group, item, pub, rep, note=""):
        checks.append({"group": group, "item": item, "published": pub, "reproduced": rep,
                       "match": pub == rep, "note": note})

    ret = sites[sites["robots_retrieved"] == 1]
    tot = totals.set_index("user_agent")
    txt = published["text"]
    add("text", "sites visited", txt["sites_visited"], int(len(sites)))
    add("text", "robots.txt retrieved", txt["robots_retrieved"], int(len(ret)))
    add("text", "sites mentioning >=1 AI bot", txt["sites_mentioning_any"], int((ret["n_mentioned"] > 0).sum()))
    add("text", "sites blocking >=1 AI bot", txt["sites_blocking_any"], int((ret["n_blocked"] > 0).sum()))
    add("text", "GPTBot blocked (sites)", txt["gptbot_blocked_sites"], int(tot.loc["GPTBot", "blocked"]))
    add("text", "Applebot permitted (sites)", txt["applebot_permitted_sites"], int(tot.loc["Applebot", "permitted"]))

    t2i = t2.set_index("tranche")
    for tranche, vals in published["table2"].items():
        for k, v in vals.items():
            add("table2", f"{tranche} {k}", v, int(t2i.loc[tranche, k]))

    for lst, by_tr in published["table1"].items():
        for tranche, pub_rows in by_tr.items():
            rep = t1[(t1["list"] == lst) & (t1["tranche"] == tranche)].sort_values("position")
            rep_rows = list(zip(rep["user_agent"], rep["count"].astype(int)))
            pub_map = {ua: c for ua, c in pub_rows}
            rep_map = {ua: c for ua, c in rep_rows}
            for ua, c in pub_rows:
                add("table1", f"{lst} {tranche} {ua}", c, rep_map.get(ua, int(
                    totals.set_index("user_agent").loc[ua, f"{'blocked' if 'blocked' in lst else 'permitted'}_{tranche}"])))
            order_ok = [u for u, _ in pub_rows] == [u for u, _ in rep_rows]
            note = "" if order_ok else ("published row order differs from computed ranking: computed "
                                        + ", ".join(f"{u} {c}" for u, c in rep_rows))
            checks.append({"group": "table1-order", "item": f"{lst} {tranche}",
                           "published": [u for u, _ in pub_rows], "reproduced": [u for u, _ in rep_rows],
                           "match": order_ok, "note": note})
            del pub_map, rep_map
    value_checks = [c for c in checks if c["group"] != "table1-order"]
    return {"n_values_checked": len(value_checks),
            "n_values_matching": sum(c["match"] for c in value_checks),
            "all_values_match": all(c["match"] for c in value_checks),
            "order_notes": [c for c in checks if c["group"] == "table1-order" and not c["match"]],
            "checks": checks}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("wave")
    args = ap.parse_args()
    wave = args.wave
    sites = load_sites(wave)
    sua = load_site_ua(wave)
    order = json.load(open(DATA / wave / "user_agent_order.json"))["user_agents_in_scraper_order"]
    sua["tranche"] = tranche_of(sua["rank"]).values
    ret = sites[sites["robots_retrieved"] == 1].copy()
    out = DATA / wave / "derived"

    t2 = table2(ret)
    counts = ua_tranche_counts(sua, order)
    t1 = table1(counts)
    totals = ua_totals(sua, order)

    n_ret = len(ret)
    n_unique_targets = ret["domain"].nunique()
    f1_pub = figure1(ret, 1000, (n_ret // 1000) * 1000)
    f1_full = figure1(ret, 1000, 1_000_000)
    f2_pub = figure2(sua, order, 10_000, (n_unique_targets // 10_000) * 10_000)
    f2_full = figure2(sua, order, 10_000, 1_000_000)

    write_csv(t2, out / "table2_tranche_summary.csv")
    write_csv(t1, out / "table1_top_user_agents.csv")
    write_csv(counts.drop(columns=["ua_order"]), out / "user_agent_counts_by_tranche_long.csv")
    write_csv(totals, out / "user_agent_totals.csv")
    write_csv(f1_pub, out / "figure1_bins1000_published_range.csv")
    write_csv(f1_full, out / "figure1_bins1000_full_range.csv")
    write_csv(f2_pub, out / "figure2_bins10000_published_range.csv")
    write_csv(f2_full, out / "figure2_bins10000_full_range.csv")
    meta = {"wave": wave, "figure1_published_last_edge": int((n_ret // 1000) * 1000),
            "figure2_published_last_edge": int((n_unique_targets // 10_000) * 10_000),
            "retrieved_sites": int(n_ret), "paper_highlight_user_agents": PAPER_HIGHLIGHT,
            "excluded_from_published_figure1": int((ret["rank"] > (n_ret // 1000) * 1000).sum()),
            "excluded_from_published_figure2": int((ret["rank"] > (n_unique_targets // 10_000) * 10_000).sum())}
    write_json(meta, out / "figure_meta.json", compact=False)
    print(json.dumps(meta, indent=2))

    pub_path = CONFIG / "published_values.json"
    published = json.load(open(pub_path))
    if published.get("wave") == wave:
        v = validate(published, t2, t1, sites, totals)
        write_json(v, out / "validation_against_paper.json", compact=False)
        print(f"validation: {v['n_values_matching']}/{v['n_values_checked']} published values reproduced")
        for c in v["checks"]:
            if not c["match"] and c["group"] != "table1-order":
                print("  MISMATCH", c)
        for c in v["order_notes"]:
            print("  ORDER NOTE", c["item"], "->", c["note"])
        if not v["all_values_match"]:
            sys.exit(1)


if __name__ == "__main__":
    main()
