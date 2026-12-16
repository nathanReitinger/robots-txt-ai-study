"""Additional analyses that go beyond the paper (one wave at a time).

Writes data/<wave>/derived/findings.json plus a few CSVs. Every number shown on
the site's "Findings" page comes from here.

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
TOP_TEMPLATES = 15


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

    # ------------------------------------------------ size of blocklists per site
    blk = ret[ret["n_blocked"] > 0]
    vc = blk["n_blocked"].value_counts().sort_index()
    F["blocklist_size"] = {
        "sites": int(len(blk)), "median": float(blk["n_blocked"].median()),
        "mean": r3(blk["n_blocked"].mean()),
        "exactly_one": int((blk["n_blocked"] == 1).sum()),
        "ten_or_more": int((blk["n_blocked"] >= 10).sum()),
        "distribution": [[int(k), int(v)] for k, v in vc.items()],
    }
    prm = ret[ret["n_permitted"] > 0]
    F["permitlist_size"] = {"sites": int(len(prm)), "median": float(prm["n_permitted"].median()),
                            "distribution": [[int(k), int(v)] for k, v in
                                             prm["n_permitted"].value_counts().sort_index().items()]}

    # ------------------------------------------------- copy-paste "templates"
    # An exact list (same set of user agents) shared by many sites is a template:
    # copied from a blog post, a CMS default, a hosting platform or a corporate network.
    def template_rows(frame, col, top_n):
        rows = []
        for s, n in frame[col].value_counts().head(top_n).items():
            g = frame[frame[col] == s]
            tld = g["domain"].str.rsplit(".", n=1).str[-1].value_counts()
            rows.append({"user_agents": s.split("|"), "sites": int(n),
                         "n_user_agents": len(s.split("|")),
                         "rank_min": int(g["rank"].min()), "rank_median": int(g["rank"].median()),
                         "rank_max": int(g["rank"].max()),
                         "top_tld": tld.index[0], "top_tld_share": r3(tld.iloc[0] / len(g)),
                         "examples": g.sort_values("rank")["domain"].head(6).tolist()})
        return rows

    sig = blk["blocked"].value_counts()
    multi = blk[blk["n_blocked"] >= 3]
    sig_multi = multi["blocked"].value_counts()
    templates = template_rows(blk, "blocked", TOP_TEMPLATES)
    templates_multi = template_rows(multi, "blocked", 20)
    prm_multi = prm[prm["n_permitted"] >= 3]
    permit_templates = template_rows(prm_multi, "permitted", 12)
    F["templates"] = {
        "distinct_blocked_sets": int(len(sig)),
        "top": templates,
        "top_multi": templates_multi,
        "permit_top_multi": permit_templates,
        "permit_multi_sites": int(len(prm_multi)),
        "permit_multi_share_in_sets_used_by_10plus": r3(prm_multi["permitted"].map(prm_multi["permitted"].value_counts()).ge(10).mean()),
        "multi_sites": int(len(multi)),
        "multi_distinct_sets": int(len(sig_multi)),
        "multi_share_in_sets_used_by_10plus": r3(multi["blocked"].map(sig_multi).ge(10).mean()),
        "multi_share_in_sets_used_by_100plus": r3(multi["blocked"].map(sig_multi).ge(100).mean()),
        "single_ua_top": [[s, int(n)] for s, n in sig[sig.index.str.count(r"\|") == 0].head(10).items()],
    }

    # --------------------------------------------- the rank-190k spike, explained
    # Find the 1,000-rank bin past rank 100k with the highest blocking rate, then
    # the blocklist that dominates it, then every site in the list using it.
    tmp = ret[["rank", "n_blocked", "blocked"]].copy()
    tmp["k"] = (tmp["rank"] - 1) // 1000
    rate_k = tmp[tmp["rank"] > 100_000].groupby("k")["n_blocked"].apply(lambda x: (x > 0).mean())
    k_star = int(rate_k.idxmax())
    in_bin = tmp[(tmp["k"] == k_star) & (tmp["n_blocked"] > 0)]["blocked"].value_counts()
    # A spike is reported only when the dominant list is a tight cluster (most of its
    # sites within 25,000 ranks of their median) and the peak bin clearly stands out
    # (blocking rate at least 1.5x the median bin past rank 100,000). Otherwise the
    # "highest bin" is just noise and no spike is claimed for the wave.
    spike_sig = None
    spike_test = {"peak_bin_start": k_star * 1000, "peak_bin_rate": r3(rate_k.max()),
                  "median_bin_rate_past_100k": r3(rate_k.median()),
                  "lift": r3(rate_k.max() / rate_k.median()) if rate_k.median() > 0 else None,
                  "rule": "dominant list in the peak bin: >= 80% of its sites within 25,000 ranks "
                          "of their median, and peak-bin rate >= 1.5x the median bin past rank 100,000"}
    if len(in_bin) and in_bin.iloc[0] >= 10:
        s = in_bin.index[0]
        g = blk[blk["blocked"] == s]
        concentrated = float((g["rank"] - g["rank"].median()).abs().le(25_000).mean())
        spike_test.update({"dominant_list_sites": int(len(g)),
                           "dominant_list_share_within_25k_of_median": r3(concentrated)})
        lift_ok = spike_test["lift"] is not None and spike_test["lift"] >= 1.5
        if not (concentrated >= 0.8 and lift_ok):
            g = None
    else:
        g = None
    if g is not None:
        tld = g["domain"].str.rsplit(".", n=1).str[-1].value_counts()
        spike_sig = {"user_agents": s.split("|"), "sites": int(len(g)),
                     "n_user_agents": len(s.split("|")), "rank_min": int(g["rank"].min()),
                     "rank_median": int(g["rank"].median()), "rank_max": int(g["rank"].max()),
                     "top_tld": tld.index[0], "top_tld_share": r3(tld.iloc[0] / len(g)),
                     "peak_bin_start": k_star * 1000, "peak_bin_rate": r3(rate_k.max()),
                     "peak_bin_sites_with_template": int(in_bin.iloc[0]),
                     "examples": g.sort_values("rank")["domain"].head(8).tolist()}
    if spike_sig:
        lo = max(0, (spike_sig["rank_min"] // 10_000 - 2) * 10_000)
        hi = (spike_sig["rank_max"] // 10_000 + 3) * 10_000
        win = ret[(ret["rank"] > lo) & (ret["rank"] <= hi)].copy()
        win["k"] = (win["rank"] - 1) // 1000
        win["is_t"] = win["blocked"] == s
        g = win.groupby("k").agg(sites=("rank", "size"),
                                 block=("n_blocked", lambda x: int((x > 0).sum())),
                                 template=("is_t", "sum"))
        F["spike"] = {"found": True, "template": spike_sig, "window": [lo, hi], "test": spike_test,
                      "bins": [[int(k * 1000), int(r.sites), int(r.block), int(r.template)]
                               for k, r in g.iterrows()]}
    else:
        F["spike"] = {"found": False, "test": spike_test}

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
    flat = lambda rows: pd.DataFrame([{**t, "user_agents": "|".join(t["user_agents"]),
                                       "examples": "|".join(t["examples"])} for t in rows])
    write_csv(flat(templates_multi), out / "findings_top_blocklist_templates.csv")
    write_csv(flat(permit_templates), out / "findings_top_permitlist_templates.csv")
    print(json.dumps({k: (v if k in ("headline", "training_vs_search", "serving") else "...")
                      for k, v in F.items()}, indent=1))


if __name__ == "__main__":
    main()
