"""Run the whole pipeline for every wave in config/waves.json.

For each wave:
  * raw inputs present      -> build_wave (tidy data) + paper_artifacts + findings
  * only tidy data present  -> paper_artifacts + findings (rebuild from data/<wave>/), with a note
  * nothing present         -> skipped, with a note
Raw inputs are found where config/waves.json points, or in data/raw/ under the names
they have on Zenodo (see common.wave_input). Then site_data (docs/data/).

Usage: python pipeline/run_all.py [--skip-sha] [--no-raw]
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

from common import load_waves, wave_available, wave_input_hint, wave_inputs_missing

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
    built, raw_unused = 0, False
    waves = load_waves()
    for w in waves:
        wid = w["id"]
        missing = wave_inputs_missing(w)
        if not missing and not args.no_raw:
            run("build_wave.py", wid, *(["--skip-sha"] if args.skip_sha else []))
        elif not wave_available(wid):
            if not missing:  # --no-raw (make derived): the raw inputs are there but unused
                raw_unused = True
                print(f"[{wid}] no tidy data in data/{wid}/ - skipping (the raw inputs are "
                      "there, but make derived / --no-raw does not use them)", flush=True)
            else:
                print(f"[{wid}] no tidy data in data/{wid}/ and {missing} - skipping "
                      f"(raw inputs expected at {wave_input_hint(w)})", flush=True)
            continue
        elif not args.no_raw:
            print(f"[{wid}] {missing} - rebuilding from the tidy data in data/{wid}/ instead "
                  f"(to rebuild from the raw scan, put {wave_input_hint(w)})", flush=True)
        run("paper_artifacts.py", wid)
        run("findings.py", wid)
        built += 1
    if not built:
        # site_data needs at least one scan; say what to do instead of failing inside it.
        if not waves:
            raise SystemExit("nothing to build: config/waves.json lists no scans.")
        zips = " or ".join(f"{w['id']}_tidy_data.zip" for w in waves)
        holds = f"data/{waves[0]['id']}/" if len(waves) == 1 else "data/<scan>/"
        raise SystemExit("nothing to build (see above): " + (
            "run make all to build from the raw inputs." if raw_unused else
            f"unzip {zips} from Zenodo in this folder (it holds {holds}), "
            "or put the raw files in data/raw/ and run make all."))
    run("site_data.py")


if __name__ == "__main__":
    main()
