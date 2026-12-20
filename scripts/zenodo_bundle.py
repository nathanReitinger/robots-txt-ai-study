"""Assemble the files to add to the Zenodo record the article cites.

Zenodo records hold a flat list of files (no folders). The bundle has two parts:

  zenodo_upload/description.html    the record's description: open it in a browser,
                                    copy everything, paste into Zenodo's Description box
  zenodo_upload/files/              the files the record should hold (steps below):

  README.md                         the same description, as a file in the deposit
  CODEBOOK.md                       column-by-column documentation (data/README.md, with
                                    its links pointed at the record's files)
  <wave>_raw_scan_output.csv.gz     the scraper's compiled output, one row per retrieved
                                    robots.txt x user-agent string
  <wave>_tranco_<id>_<date>.csv.gz  the Tranco list the scan used
  <wave>_tidy_data.zip              data/<wave>/: sites, site x UA rows, derived tables
  user_agents.csv, waves.json, published_values.json
  code_and_site.zip                 pipeline, scripts, website (with its data)
  SHA256SUMS.txt

In a git checkout, the zips hold only the files git tracks, so the bundle matches the
commit (the script warns about uncommitted changes and names the files it leaves out
because git does not track them); elsewhere, everything on disk.

Usage:
  python scripts/zenodo_bundle.py               # full bundle (compresses the raw CSVs)
  python scripts/zenodo_bundle.py --skip-raw    # everything except the raw inputs (fast)
  python scripts/zenodo_bundle.py --force       # recompress raw inputs even if cached

Then, on Zenodo: open https://zenodo.org/records/24838189 -> Edit -> Files: "Edit published
files" -> delete every file that is not in zenodo_upload/files/ or whose MD5 (the record
page shows it; this script prints the new ones) differs -> upload the files of
zenodo_upload/files/ that the record no longer holds -> replace the description with
description.html -> Publish. Zenodo will not take a file under a name the record already
holds, hence the deletions. The link and DOI stay the same. Zenodo allows this within 30
days of publication (the record was published 4 December 2026). A "New version" would get
a new link instead, so do not use it. A bundle that lacks any of the record's files
(made with --skip-raw, or without the raw inputs or a scan's tidy data) is for checking
only: the script says so and prints no upload steps.
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import hashlib
import html
import json
import posixpath
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
from common import human_bytes as human  # noqa: E402
from common import load_waves, wave_available, wave_input, zenodo_raw_names  # noqa: E402

DATA = ROOT / "data"
SITE_JSON = ROOT / "docs" / "data" / "site.json"
STORED = {".gz", ".parquet", ".zip", ".png", ".jpg"}  # already compressed
SKIP_NAMES = {".DS_Store", "Thumbs.db"}
SKIP_REASON = "left out with --skip-raw"
CODE_PATHS = ["pipeline", "scripts", "config", "docs", ".github",
              "Makefile", "README.md", "LICENSE", "LICENSE-DATA", "CITATION.cff",
              "requirements.txt", ".gitignore", "data/README.md"]
# Repository files the record also holds, flat, under these names.
COPIED = {"config/user_agents.csv": "user_agents.csv", "config/waves.json": "waves.json",
          "config/published_values.json": "published_values.json", "data/README.md": "CODEBOOK.md"}


def git(*args: str) -> str | None:
    try:
        return subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True,
                              text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return None


def tracked_paths() -> set[str] | None:
    """Files git tracks, relative to the repository root; None when this folder is not
    the top of a git checkout (an unzipped code_and_site.zip), so everything is bundled."""
    top = git("rev-parse", "--show-toplevel")
    if top is None or Path(top.strip()).resolve() != ROOT.resolve():
        return None
    out = git("ls-files", "-z")
    return None if out is None else set(filter(None, out.split("\0")))


def digests(path: Path) -> tuple[str, str]:
    """SHA-256 (for SHA256SUMS.txt) and MD5 (what Zenodo shows for each file), in one read."""
    sha, md5 = hashlib.sha256(), hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 24), b""):
            sha.update(chunk)
            md5.update(chunk)
    return sha.hexdigest(), md5.hexdigest()


def walk(base: Path, tracked: set[str] | None):
    for p in ([base] if base.is_file() else sorted(base.rglob("*"))):
        if not p.is_file() or p.name in SKIP_NAMES or "__pycache__" in p.parts:
            continue
        if tracked is not None and p.relative_to(ROOT).as_posix() not in tracked:
            continue  # untracked: not part of the commit (e.g. a local helper script)
        yield p


def make_zip(dest: Path, sources: list[Path], tracked: set[str] | None) -> int:
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    n = 0
    with zipfile.ZipFile(tmp, "w") as z:
        for src in sources:
            for p in walk(src, tracked):
                arc = p.relative_to(ROOT).as_posix()
                method = zipfile.ZIP_STORED if p.suffix in STORED else zipfile.ZIP_DEFLATED
                z.write(p, arc, compress_type=method, compresslevel=9 if method else None)
                n += 1
    tmp.replace(dest)
    if not n:
        print(f"warning: {dest.name} is empty (no files{' tracked by git' if tracked is not None else ''} "
              f"under {', '.join(s.relative_to(ROOT).as_posix() for s in sources)})")
    return n


def codebook(md: str, repo: str) -> str:
    """data/README.md for the record, which holds its files flat: a relative link to a
    file the record also holds points at that file; any other relative link points at
    the repository on GitHub."""
    def fix(m: re.Match) -> str:
        text, target = m.group(1), m.group(2)
        if re.match(r"[A-Za-z][A-Za-z0-9+.-]*:|#|/", target):
            return m.group(0)  # absolute URL, anchor or site-absolute path: leave it
        path = posixpath.normpath(posixpath.join("data", target))
        if path in COPIED:
            return f"[{text}]({COPIED[path]})"
        return f"[{text}](https://github.com/{repo}/blob/main/{path})" if repo else m.group(0)
    return re.sub(r"\[([^\]]*)\]\(([^)\s]+)\)", fix, md)


def gzip_file(src: Path, dest: Path, force: bool) -> str:
    """Compress src to dest (or copy it if it is already gzipped). Cached by mtime."""
    if dest.exists() and not force and dest.stat().st_mtime >= src.stat().st_mtime and dest.stat().st_size > 0:
        return "cached"
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    if src.suffix == ".gz":
        shutil.copyfile(src, tmp)
    elif shutil.which("gzip"):
        with open(tmp, "wb") as out:
            subprocess.run(["gzip", "-6", "-n", "-c", str(src)], stdout=out, check=True)
    else:
        with open(src, "rb") as fi, open(tmp, "wb") as fo, \
                gzip.GzipFile(filename="", mode="wb", fileobj=fo, mtime=0, compresslevel=6) as gz:
            shutil.copyfileobj(fi, gz, 1 << 24)
    tmp.replace(dest)
    return "written"


def _inline(text: str) -> str:
    # Code spans are set aside first, so a placeholder URL in one (`http://<domain>`)
    # does not become a link and a `*` in one does not start emphasis.
    codes: list[str] = []

    def keep(m: re.Match) -> str:
        codes.append(m.group(1))
        return f"\x00{len(codes) - 1}\x00"

    t = re.sub(r"`([^`]+)`", keep, html.escape(text.replace("\x00", ""), quote=False))
    t = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", t)
    t = re.sub(r"(?<![*\w])\*([^*]+)\*(?![*\w])", r"<em>\1</em>", t)
    t = re.sub(r"(https?://[^\s<)\x00]+)", r'<a href="\1">\1</a>', t)
    return re.sub(r"\x00(\d+)\x00", lambda m: f"<code>{codes[int(m.group(1))]}</code>", t)


def md_to_html(md: str) -> str:
    """Just enough Markdown for readme(): headings, paragraphs, lists, tables."""
    out, lines, i = [], md.split("\n"), 0
    while i < len(lines):
        ln = lines[i]
        if not ln.strip():
            i += 1
        elif ln.startswith("#"):
            lvl = len(ln) - len(ln.lstrip("#"))
            out.append(f"<h{lvl}>{_inline(ln[lvl:].strip())}</h{lvl}>")
            i += 1
        elif ln.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")])
                i += 1
            head = "".join(f"<th>{_inline(c)}</th>" for c in rows[0])
            body = "".join("<tr>" + "".join(f"<td>{_inline(c)}</td>" for c in r) + "</tr>" for r in rows[2:])
            out.append(f"<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>")
        elif ln.startswith("- "):
            items = []
            while i < len(lines) and lines[i].startswith("- "):
                items.append(f"<li>{_inline(lines[i][2:])}</li>")
                i += 1
            out.append("<ul>" + "".join(items) + "</ul>")
        else:
            para = []
            while i < len(lines) and lines[i].strip() and not lines[i].startswith(("#", "|", "- ")):
                para.append(lines[i])
                i += 1
            out.append(f"<p>{_inline(' '.join(para))}</p>")
    return "\n".join(out)


def readme(site: dict, files: list[tuple[str, int, str]], missing: list[tuple[str, str]]) -> str:
    art, zen = site["article"], site["zenodo"]
    repo = site.get("github_repo") or ""
    waves = [w for w in site["waves"] if w.get("available")]
    lines = [
        f"# {site['title']}",
        "",
        f"Data and code for the article *{art['title']}* by {art['author']}, "
        f"{art['venue']}.",
        "",
        "The scan requested the robots.txt file of every site on the Tranco top-million list "
        "and checked each file it retrieved for 56 user-agent strings of AI crawlers and agents. "
        "For each retrieved file and string the data records whether the file names the string and, if so, "
        "whether that user agent may fetch the site's root page (`/`).",
        "",
    ]
    if repo:
        owner, name = repo.split("/", 1)
        lines += [f"- Website (figures, look-up, downloads): https://{owner.lower()}.github.io/{name}/",
                  f"- Code: https://github.com/{repo}", ""]
    lines += ["## The scan" if len(waves) == 1 else "## Scans in this version", "",
              "| Scan | Tranco list | Sites | robots.txt retrieved | Name ≥1 AI bot | Block ≥1 | Permit ≥1 |",
              "|---|---|---:|---:|---:|---:|---:|"]
    for w in waves:
        s, t = w["summary"], w["tranco"]
        ret = s["robots_retrieved"]
        pct = lambda k: f"{s[k]:,} ({100 * s[k] / ret:.1f}%)"  # noqa: E731
        lines.append(f"| {w['label']}{' (used in the article)' if w['in_paper'] else ''} | "
                     f"{t['list_id']} ({t['list_date']}) | {s['sites_in_list']:,} | {ret:,} | "
                     f"{pct('sites_mentioning_any')} | {pct('sites_blocking_any')} | {pct('sites_permitting_any')} |")
    lines += ["", "Percentages are shares of retrieved robots.txt files.", "",
              "## Files", "", "| File | Size | Contents |", "|---|---:|---|"]
    lines += [f"| `{n}` | {human(b)} | {d} |" for n, b, d in files]
    if missing:
        lines += ["", "Not included in this bundle: "
                  + "; ".join(f"`{m}` ({why})" for m, why in missing) + "."]
    lines += [
        "", "`README.md` holds this text, the record's description. `SHA256SUMS.txt` lists a "
        "checksum for every file except itself; check with `shasum -a 256 -c SHA256SUMS.txt`.",
        "",
        "## Definitions", "",
        "- **Retrieved**: the scan obtained a robots.txt file for the site (after following the "
        "redirects of `http://<domain>`, normally the file at the final host's root).",
        "- **Names a bot**: the file contains the user-agent string. Matching is a case-sensitive "
        "substring search, as in the original scraper, so counts are lower bounds for files that "
        "use other capitalisations, and some short strings also match longer names.",
        "- **Blocked / permitted**: the file names the bot and a robots.txt parser says the bot may "
        "not / may fetch `/`. Rules for `User-agent: *` alone are not counted.",
        "- **Tranches**: popularity bands by Tranco rank, labelled as in the article: "
        "[1,100) = ranks 1–99, [100,1K), [1K,10K), [10K,100K), [100K,1M) (includes rank 1,000,000).",
        "",
        "`CODEBOOK.md` documents every column.",
        "",
    ]
    raw = [f"`{n}`" for w in waves for n in zenodo_raw_names(w).values()]
    tidy = [f"`{n}`" for n, _, _ in files if n.endswith("_tidy_data.zip")]
    if raw:
        lines += [
            f"To rebuild everything from the raw scan output, unzip `code_and_site.zip` into an "
            f"empty folder, create a `data/raw/` folder in it, put {' and '.join(raw)} there as "
            "downloaded (still gzipped), install the requirements in a virtual environment (Python "
            "3.10 or later: `python3 -m venv .venv && . .venv/bin/activate && python -m pip install "
            "-r requirements.txt`) and run `make all`. It rebuilds the "
            "tidy data, every derived table and every figure of the article; `make check` then "
            "compares the 90 numbers printed in the article."
            + (f" Without the raw files, unzip {' and '.join(tidy)} into the same folder instead: "
               "`make all` then works from the tidy data and says so." if tidy else ""),
            "",
        ]
    if tidy:
        lines += [
            f"To run the website locally, unzip `code_and_site.zip` and {' and '.join(tidy)} into "
            "the same folder (the tidy data fill `data/`, which the site's download links serve) "
            "and run `make serve` there.",
            "",
        ]
    # The dataset's year is the record's publication year, not the year the bundle is built.
    year = (zen.get("published") or "")[:4] or str(dt.date.today().year)
    lines += [
        "## Citation", "",
        f"{art['author']}, \"{art['title']}\", {art['venue']}.",
        "",
        f"Dataset: {art['author'].split()[-1]}, {art['author'].split()[0][0]}. ({year}). "
        f"{art['title']} [Data set]. Zenodo. https://doi.org/{zen['doi']}",
        "",
        "Domain ranks come from the Tranco list (https://tranco-list.eu/); please also cite "
        "Le Pochat et al., \"Tranco: A Research-Oriented Top Sites Ranking Hardened Against "
        "Manipulation\", NDSS 2019.",
        "",
        "## License", "",
        "Data: CC BY 4.0. Code: MIT. The website loads Highcharts, which is free for "
        "non-commercial use under Highsoft's license.",
        "",
    ]
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=str(ROOT / "zenodo_upload"))
    ap.add_argument("--skip-raw", action="store_true", help="leave out the raw scan output and Tranco lists")
    ap.add_argument("--force", action="store_true", help="recompress raw inputs even if a cached copy exists")
    args = ap.parse_args()

    if not SITE_JSON.exists():
        raise SystemExit("docs/data/site.json not found: run `make derived` (or `make all`) first.")
    site = json.load(open(SITE_JSON))
    base = Path(args.out)
    out = base / "files"
    out.mkdir(parents=True, exist_ok=True)
    files: list[tuple[str, str]] = []  # (name, description)
    missing: list[tuple[str, str]] = []  # (name, reason): files of the record this bundle lacks
    empty: list[str] = []  # zips with no files in them

    tracked = tracked_paths()
    if tracked is None:
        print("not a git checkout: bundling every file on disk")
    else:
        head = (git("rev-parse", "--short", "HEAD") or "?").strip()
        print(f"bundling the files git tracks at commit {head}")
        status = (git("status", "--porcelain", "--", *CODE_PATHS, "data") or "").splitlines()
        changed = [s for s in status if not s.startswith("??")]
        untracked = [s[3:] for s in status if s.startswith("??")]
        if changed:
            print(f"warning: uncommitted changes, so the bundle will not match commit {head}:\n"
                  + "\n".join(changed))
        if untracked:
            print("left out, because git does not track them: " + ", ".join(untracked))

    for w in load_waves():
        wid = w["id"]
        if not wave_available(wid):
            print(f"[{wid}] no tidy data in data/{wid}/ - skipped")
            why = f"no tidy data in data/{wid}/"
            missing += [(n, why) for n in zenodo_raw_names(w).values()] + [(f"{wid}_tidy_data.zip", why)]
            continue
        names = zenodo_raw_names(w)
        raw_targets = [
            ("compiled_csv", names["compiled_csv"],
             f"{w['label']}: the scraper's compiled output, one row per retrieved robots.txt file and user-agent string (gzip)."),
            ("tranco_csv", names["tranco_csv"],
             f"{w['label']}: the Tranco list the scan used (rank, domain; gzip)."),
        ]
        for key, name, desc in raw_targets:
            if args.skip_raw:
                missing.append((name, SKIP_REASON))
                continue
            src = wave_input(w, key)
            if not src:
                print(f"[{wid}] raw input not found: {w['inputs'][key]} (or data/raw/{name})")
                missing.append((name, "input file not found"))
                continue
            print(f"[{wid}] {name} <- {src} ...", flush=True)
            state = gzip_file(Path(src), out / name, args.force)
            print(f"[{wid}] {name}: {state}")
            files.append((name, desc))
        name = f"{wid}_tidy_data.zip"
        print(f"[{wid}] {name} ...", flush=True)
        if not make_zip(out / name, [DATA / wid], tracked):
            empty.append(name)
        files.append((name, f"{w['label']}: `data/{wid}/` - sites (CSV and Parquet), site × user-agent rows, "
                            "the article's tables and figure data, findings, build log."))

    for name, desc in [("user_agents.csv", "The 56 user-agent strings searched for, with operator, category and (except for two concatenation artifacts) the article's Table 7 entry."),
                       ("waves.json", "Scan metadata: Tranco list ID and date, scan window."),
                       ("published_values.json", "Numbers transcribed from the article, used to validate the rebuild.")]:
        shutil.copyfile(ROOT / "config" / name, out / name)
        files.append((name, desc))

    (out / "CODEBOOK.md").write_text(
        codebook((DATA / "README.md").read_text(encoding="utf-8"), site.get("github_repo") or ""),
        encoding="utf-8")
    print("code_and_site.zip ...", flush=True)
    if not make_zip(out / "code_and_site.zip", [ROOT / p for p in CODE_PATHS if (ROOT / p).exists()], tracked):
        empty.append("code_and_site.zip")
    files.append(("code_and_site.zip", "The repository: pipeline, website (with its data), configuration."))
    files.append(("CODEBOOK.md", "Column-by-column documentation of every data file."))

    # drop stale files from an earlier run (e.g. a wave no longer produced), but keep raw
    # copies this run left out (--skip-raw, or input not found): a full run reuses them
    keep = {n for n, _ in files} | {"README.md", "SHA256SUMS.txt"}
    skipped = {m for m, _ in missing}
    for p in out.iterdir():
        if p.is_file() and p.name not in keep:
            if p.name in skipped:
                print(f"keeping {p.name} from an earlier run (not part of this bundle)")
                continue
            print(f"removing stale {p.name}")
            p.unlink()

    sized = [(n, (out / n).stat().st_size, d) for n, d in files]
    md = readme(site, sized, missing)
    (out / "README.md").write_text(md, encoding="utf-8")
    # The description box on Zenodo is rich text: paste rendered HTML, minus the title
    # (Zenodo shows the record's title separately).
    body = md_to_html("\n".join(md.split("\n")[1:]))
    (base / "description.html").write_text(
        "<!doctype html><meta charset=\"utf-8\"><title>Zenodo description - copy all, paste into "
        "the record's Description</title>\n<!-- Open in a browser, select all, copy, and paste into "
        "Zenodo's Description field. Do not upload this file. -->\n" + body + "\n", encoding="utf-8")
    names = sorted(n for n in keep if n != "SHA256SUMS.txt")
    sums = {n: digests(out / n) for n in names}
    (out / "SHA256SUMS.txt").write_text("".join(f"{sums[n][0]}  {n}\n" for n in names))
    sums["SHA256SUMS.txt"] = digests(out / "SHA256SUMS.txt")

    total = sum((out / n).stat().st_size for n in sums)
    print(f"\n{len(sums)} files, {human(total)} in {out}")
    print(f"  {'size':>10}  {'MD5 (as Zenodo shows it)':<32}  file")
    for n in names + ["SHA256SUMS.txt"]:
        print(f"  {human((out / n).stat().st_size):>10}  {sums[n][1]}  {n}")
    if missing or empty:
        print("\nnot included: " + "; ".join([f"{m} ({why})" for m, why in missing]
                                            + [f"{n} (empty)" for n in empty]))
        only_skipped = not empty and all(why == SKIP_REASON for _, why in missing)
        print("Incomplete bundle: for checking only. Do not upload it to Zenodo"
              + (" (run without --skip-raw for the full bundle)." if only_skipped else "."))
        return
    print(f"\nNext: {site['zenodo']['record']} -> Edit -> Files: Edit published files\n"
          f"      -> delete every file there that is not in {out}, or whose MD5 differs from the\n"
          f"         one above (Zenodo will not take a file under a name the record already holds)\n"
          f"      -> upload the files from {out} that the record no longer holds\n"
          f"      -> open {base / 'description.html'} in a browser, copy it, paste it as the description -> Publish.\n"
          f"      Same record, same link and DOI. Do not use New version (it gets a new link).")


if __name__ == "__main__":
    main()
