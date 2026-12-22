"""Additional analyses that go beyond the paper (one wave at a time).

Writes data/<wave>/derived/findings.json and findings_tld.csv. Every number shown
on the site's "Findings" page comes from here.

Usage: python pipeline/findings.py 2024
"""
from __future__ import annotations

import argparse
import json
from collections import Counter

import numpy as np
import pandas as pd

from common import (DATA, TRANCHES, load_site_ua, load_sites, load_user_agents,
                    tranche_of, write_csv, write_json)

TOP_N_MATRIX = 15
TOP_TLDS = 30


def r3(x):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), 6)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("wave")
    args = ap.parse_args()
    wave = args.wave
    out = DATA / wave / "derived"

    sites = load_sites(wave)
    sua = load_site_ua(wave)
    uas = load_user_agents()
    order = json.load(open(DATA / wave / "user_agent_order.json"))["user_agents_in_scraper_order"]
    ret = sites[sites["robots_retrieved"] == 1].copy()
    for c in ["n_blocked", "n_permitted", "n_mentioned"]:
        ret[c] = ret[c].astype(int)
    n_ret = len(ret)
    sua["tranche"] = tranche_of(sua["rank"]).values
    files_by_tranche = ret.groupby("tranche").size().reindex(TRANCHES)
    F = {}

    # ---------------------------------------------------------------- headline
    F["headline"] = {
        "sites_in_list": int(len(sites)), "robots_retrieved": n_ret,
        "mention_any": int((ret["n_mentioned"] > 0).sum()),
        "block_any": int((ret["n_blocked"] > 0).sum()),
        "permit_any": int((ret["n_permitted"] > 0).sum()),
        "block_and_permit": int(((ret["n_blocked"] > 0) & (ret["n_permitted"] > 0)).sum()),
        "silent_share_of_retrieved": r3(1 - (ret["n_mentioned"] > 0).mean()),
    }

    # ---------------------------------------------------- per user-agent summary
    p = sua.groupby(["user_agent", "status"]).size().unstack(fill_value=0).reindex(order, fill_value=0)
    for c in ["blocked", "permitted"]:
        if c not in p:
            p[c] = 0
    bt = sua[sua["status"] == "blocked"].groupby(["user_agent", "tranche"]).size().unstack(fill_value=0)
    bt = bt.reindex(index=order, columns=TRANCHES, fill_value=0)
    rate = bt.div(files_by_tranche, axis=1)
    top10k = bt[TRANCHES[:3]].sum(axis=1) / files_by_tranche[TRANCHES[:3]].sum()
    mid = bt[TRANCHES[3]] / files_by_tranche[TRANCHES[3]]
    tail = bt[TRANCHES[4]] / files_by_tranche[TRANCHES[4]]
    meta = uas.set_index("user_agent")
    ua_rows = []
    for ua in order:
        b, pm = int(p.loc[ua, "blocked"]), int(p.loc[ua, "permitted"])
        ua_rows.append({
            "user_agent": ua, "operator": meta.loc[ua, "operator"],
            "category": meta.loc[ua, "category"], "string_type": meta.loc[ua, "string_type"],
            "blocked": b, "permitted": pm, "mentioned": b + pm,
            "blocked_share_of_mentions": r3(b / (b + pm)) if b + pm else None,
            "block_rate_by_tranche": {t: r3(rate.loc[ua, t]) for t in TRANCHES},
            "block_rate_top10k": r3(top10k.loc[ua]), "block_rate_10k_100k": r3(mid.loc[ua]),
            "block_rate_100k_1m": r3(tail.loc[ua]),
            "popularity_ratio": r3(top10k.loc[ua] / tail.loc[ua]) if tail.loc[ua] > 0 else None,
        })
    F["user_agents"] = ua_rows

    # ------------------------------------------- co-blocking (conditional) matrix
    top_blocked = p.sort_values("blocked", ascending=False).head(TOP_N_MATRIX).index.tolist()
    bmat = (sua[(sua["status"] == "blocked") & sua["user_agent"].isin(top_blocked)]
            .assign(v=1).pivot_table(index="rank", columns="user_agent", values="v", fill_value=0)
            .reindex(columns=top_blocked, fill_value=0))
    co = bmat.T.dot(bmat)
    diag = np.diag(co).astype(float)
    cond = (co.T / diag).T  # row A: P(block col | block A)
    F["co_blocking"] = {"user_agents": top_blocked,
                        "counts": co.astype(int).values.tolist(),
                        "p_col_given_row": [[r3(x) for x in row] for row in cond.values]}

    # ------------------------------------------------------- operators (companies)
    op = sua.merge(uas[["user_agent", "operator"]], on="user_agent")
    op = op[~op["operator"].isin(["—"])]
    ops = []
    for name, g in op.groupby("operator"):
        ops.append({"operator": name,
                    "user_agents": sorted(g["user_agent"].unique().tolist(), key=order.index),
                    "sites_blocking_any": int(g.loc[g["status"] == "blocked", "rank"].nunique()),
                    "sites_permitting_any": int(g.loc[g["status"] == "permitted", "rank"].nunique()),
                    "sites_mentioning_any": int(g["rank"].nunique())})
    F["operators"] = sorted(ops, key=lambda d: -d["sites_blocking_any"])

    # ------------------------------------------------------------ TLD patterns
    ret["tld"] = ret["domain"].str.rsplit(".", n=1).str[-1]
    overall_mix = files_by_tranche / files_by_tranche.sum()
    overall_block = (ret["n_blocked"] > 0).mean()
    tl = []
    for tld, g in ret.groupby("tld"):
        if len(g) < 1000:
            continue
        by_t = g.groupby("tranche").agg(n=("rank", "size"), b=("n_blocked", lambda x: (x > 0).mean()))
        by_t = by_t.reindex(TRANCHES)
        # direct standardisation to the overall popularity mix (missing tranches -> tail rate)
        rates = by_t["b"].fillna(by_t["b"].iloc[-1])
        std = float((rates * overall_mix).sum())
        tl.append({"tld": tld, "sites": int(len(g)),
                   "block_rate": r3((g["n_blocked"] > 0).mean()),
                   "permit_rate": r3((g["n_permitted"] > 0).mean()),
                   "mention_rate": r3((g["n_mentioned"] > 0).mean()),
                   "block_rate_popularity_adjusted": r3(std),
                   "share_in_top100k": r3((g["rank"] < 100_000).mean())})
    tl = sorted(tl, key=lambda d: -d["sites"])[:TOP_TLDS]
    F["tld"] = {"overall_block_rate": r3(overall_block), "rows": tl}

    # ---------------------------------------------- substring / naming effects
    piv = sua.pivot_table(index="rank", columns="user_agent", values="status", aggfunc="first")

    def col(ua):
        return piv[ua] if ua in piv else pd.Series(index=piv.index, dtype=object)

    subs = []
    for short, longer in [("Applebot", "Applebot-Extended"), ("GoogleOther", "GoogleOther-Image"),
                          ("GoogleOther", "GoogleOther-Video"), ("Omgili", "Omgilibot"),
                          ("omgili", "omgilibot"), ("Omigili", "OmigiliBot"),
                          ("Peer39_crawler", "Peer39_crawler/1.0")]:
        a, b = col(short), col(longer)
        named = a.notna()
        subs.append({"short": short, "longer": longer,
                     "short_named": int(named.sum()),
                     "short_named_with_longer": int((named & b.notna()).sum()),
                     "short_permitted": int((a == "permitted").sum()),
                     "short_permitted_with_longer": int(((a == "permitted") & b.notna()).sum()),
                     "short_blocked": int((a == "blocked").sum()),
                     "short_blocked_with_longer": int(((a == "blocked") & b.notna()).sum())})
    F["substring_effects"] = subs

    # Anthropic strings: which combinations do sites block?
    names = ["anthropic-ai", "Claude-Web", "ClaudeBot"]
    blocked_any = (piv.reindex(columns=names) == "blocked")
    combos = Counter(tuple(n for n in names if row[n]) for _, row in blocked_any[blocked_any.any(axis=1)].iterrows())
    F["anthropic_combos"] = [{"blocked": list(k), "sites": int(v)} for k, v in combos.most_common()]
    names2 = ["GPTBot", "ChatGPT-User", "OAI-SearchBot"]
    b2 = (piv.reindex(columns=names2) == "blocked")
    combos2 = Counter(tuple(n for n in names2 if row[n]) for _, row in b2[b2.any(axis=1)].iterrows())
    F["openai_combos"] = [{"blocked": list(k), "sites": int(v)} for k, v in combos2.most_common()]
    # "search yes / training no" pairs
    ap_ = col("Applebot"); ape = col("Applebot-Extended")
    gpt = col("GPTBot"); oai = col("OAI-SearchBot")
    F["training_vs_search"] = {
        "applebot_extended_blocked": int((ape == "blocked").sum()),
        "applebot_extended_blocked_applebot_permitted": int(((ape == "blocked") & (ap_ == "permitted")).sum()),
        "gptbot_blocked": int((gpt == "blocked").sum()),
        "gptbot_blocked_oai_searchbot_permitted": int(((gpt == "blocked") & (oai == "permitted")).sum()),
        "gptbot_blocked_oai_searchbot_blocked": int(((gpt == "blocked") & (oai == "blocked")).sum()),
        "gptbot_blocked_oai_searchbot_not_named": int(((gpt == "blocked") & oai.isna()).sum()),
    }

    # ------------------------------------------------- where robots.txt was served
    url = ret["robots_url"]
    host = url.str.extract(r"^[a-z]+://([^/:]+)", expand=False).fillna("")
    same = pd.Series([h == d or h.endswith("." + d) for h, d in zip(host, ret["domain"])],
                     index=ret.index)
    F["serving"] = {
        "https_share": r3(url.str.startswith("https://").mean()),
        "http_share": r3(url.str.startswith("http://").mean()),
        "www_share": r3(host.str.startswith("www.").mean()),
        "other_site_share": r3((~same & (host != "")).mean()),
        "other_site_n": int((~same & (host != "")).sum()),
        "nonstandard_url_n": int((~url.str.match(r"^https?://[^/]+/robots\.txt$")).sum()),
        "other_site_examples": ret.loc[~same & (host != ""), ["domain", "robots_url"]].head(8).values.tolist(),
    }
    tr = sites.groupby("tranche")["robots_retrieved"].mean().reindex(TRANCHES)
    F["retrieval_by_tranche"] = {t: r3(v) for t, v in tr.items()}

    write_json(F, out / "findings.json", compact=False)
    write_csv(pd.DataFrame(tl), out / "findings_tld.csv")
    print(json.dumps({k: (v if k in ("headline", "training_vs_search", "serving") else "...")
                      for k, v in F.items()}, indent=1))


if __name__ == "__main__":
    main()
