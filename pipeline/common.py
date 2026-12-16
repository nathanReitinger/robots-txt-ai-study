"""Shared helpers for the robots.txt / AI-bot data pipeline."""
from __future__ import annotations

import csv
import gzip
import hashlib
import io
import json
import os
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config"
DATA = ROOT / "data"
DOCS_DATA = ROOT / "docs" / "data"

# Popularity tranches used in the paper (Table 1 / Table 2), following
# Englehardt & Narayanan (2016). Labels are kept exactly as published.
# Note: the last tranche also contains rank 1,000,000.
TRANCHES = ["[1,100)", "[100,1K)", "[1K,10K)", "[10K,100K)", "[100K,1M)"]
# Number of Tranco ranks in each tranche, as used for the "% files" column
# of the published Table 2 (the code divided by 99, 900, 9000, 90000, 900000).
TRANCHE_SIZES = {"[1,100)": 99, "[100,1K)": 900, "[1K,10K)": 9_000,
                 "[10K,100K)": 90_000, "[100K,1M)": 900_000}

STATUS_BLOCKED = "blocked"
STATUS_PERMITTED = "permitted"

RAW_STATUS_MAP = {
    "prohibited from access": STATUS_BLOCKED,
    "allowed to access": STATUS_PERMITTED,
    "unknown": None,
}


def tranche_of(rank):
    """Vectorised tranche assignment identical to real_a_best.py."""
    r = pd.Series(rank)
    out = pd.Series(TRANCHES[4], index=r.index, dtype="object")
    out[r < 100_000] = TRANCHES[3]
    out[r < 10_000] = TRANCHES[2]
    out[r < 1_000] = TRANCHES[1]
    out[r < 100] = TRANCHES[0]
    return out


def load_waves() -> list[dict]:
    with open(CONFIG / "waves.json") as f:
        return json.load(f)["waves"]


def wave_config(wave_id: str) -> dict:
    for w in load_waves():
        if w["id"] == wave_id:
            return w
    raise KeyError(f"unknown wave {wave_id!r}")


def resolve_input(path_str: str) -> Path | None:
    """Resolve an input path relative to the repo root; accept a .gz sibling."""
    p = Path(path_str)
    if not p.is_absolute():
        p = (ROOT / p).resolve()
    if p.exists():
        return p
    gz = p.with_name(p.name + ".gz")
    if gz.exists():
        return gz
    return None


def wave_dir(wave_id: str) -> Path:
    d = DATA / wave_id
    d.mkdir(parents=True, exist_ok=True)
    return d


def wave_available(wave_id: str) -> bool:
    return (DATA / wave_id / "sites.csv.gz").exists()


def load_user_agents() -> pd.DataFrame:
    return pd.read_csv(CONFIG / "user_agents.csv", keep_default_na=False)


def load_sites(wave_id: str) -> pd.DataFrame:
    return pd.read_csv(DATA / wave_id / "sites.csv.gz",
                       dtype={"domain": str, "robots_url": str,
                              "blocked": str, "permitted": str},
                       keep_default_na=False, na_values={"n_blocked": [""],
                                                         "n_permitted": [""],
                                                         "n_mentioned": [""]})


def load_site_ua(wave_id: str) -> pd.DataFrame:
    return pd.read_csv(DATA / wave_id / "site_user_agent.csv.gz",
                       keep_default_na=False)


def sha256_of(path: Path, chunk: int = 1 << 24) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def write_csv_gz(df: pd.DataFrame, path: Path) -> None:
    """Deterministic gzip CSV (mtime=0 so identical data -> identical bytes)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    buf = io.StringIO()
    df.to_csv(buf, index=False, lineterminator="\n", quoting=csv.QUOTE_MINIMAL)
    with open(path, "wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0,
                           compresslevel=9) as gz:
            gz.write(buf.getvalue().encode("utf-8"))


def write_csv(df: pd.DataFrame, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(path, index=False, lineterminator="\n")


def write_json(obj, path: Path, compact: bool = True) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w") as f:
        if compact:
            json.dump(obj, f, separators=(",", ":"), ensure_ascii=False,
                      allow_nan=False)
        else:
            json.dump(obj, f, indent=2, ensure_ascii=False, allow_nan=False)
        f.write("\n")


def human_bytes(n: int) -> str:
    for unit in ["B", "KB", "MB", "GB"]:
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} GB"


def file_info(path: Path) -> dict:
    return {"path": os.path.relpath(path, ROOT), "bytes": path.stat().st_size,
            "size": human_bytes(path.stat().st_size), "sha256": sha256_of(path)}
