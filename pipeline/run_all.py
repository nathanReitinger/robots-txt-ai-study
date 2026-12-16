"""Run the whole pipeline for every wave in config/waves.json.

For each wave:
  * raw inputs present      -> build_wave (tidy data) + paper_artifacts + findings
  * only tidy data present  -> paper_artifacts + findings (rebuild from data/<wave>/)
  * nothing present         -> skipped, with a note
Then site_data (docs/data/).

Usage: python pipeline/run_all.py [--skip-sha] [--no-raw]
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

from common import load_waves, resolve_input, wave_available

HERE = Path(__file__).resolve().parent


def run(*args):
    print("$", " ".join(args), flush=True)
    r = subprocess.run([sys.executable, *args], cwd=HERE)
    if r.returncode not in (0,):
        raise SystemExit(f"step failed: {' '.join(args)} (exit {r.returncode})")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-sha", action="store_true")
    ap.add_argument("--no-raw", action="store_true", help="never rebuild tidy data from raw inputs")
    args = ap.parse_args()
    for w in load_waves():
        wid = w["id"]
        raw_ok = all(resolve_input(p) for p in w["inputs"].values())
        if raw_ok and not args.no_raw:
            run("build_wave.py", wid, *(["--skip-sha"] if args.skip_sha else []))
        elif not wave_available(wid):
            print(f"[{wid}] no raw inputs and no tidy data - skipping "
                  f"(expected: {', '.join(w['inputs'].values())})")
            continue
        run("paper_artifacts.py", wid)
        run("findings.py", wid)
    run("site_data.py")


if __name__ == "__main__":
    main()
