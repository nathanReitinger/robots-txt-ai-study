#!/usr/bin/env python3
"""Serve the website locally the way GitHub Pages will publish it.

    docs/      ->  /
    data/      ->  /download/data/
    config/    ->  /download/config/

The Pages workflow (.github/workflows/pages.yml) copies data/ and config/ into
the published site under download/, so the same links work in both places.

Usage: python scripts/serve.py [--port 8000] [--host 127.0.0.1]
"""
from __future__ import annotations

import argparse
import http.server
import posixpath
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
MOUNTS = {"/download/data/": ROOT / "data", "/download/config/": ROOT / "config"}


def safe_join(base: Path, rel: str) -> Path:
    parts = [p for p in posixpath.normpath("/" + rel).split("/") if p not in ("", ".", "..")]
    return base.joinpath(*parts)


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript", ".json": "application/json", ".gz": "application/gzip",
        ".parquet": "application/vnd.apache.parquet", ".svg": "image/svg+xml",
        ".csv": "text/csv", ".md": "text/markdown",
    }

    def translate_path(self, path: str) -> str:
        path = urllib.parse.unquote(urllib.parse.urlsplit(path).path)
        for prefix, base in MOUNTS.items():
            if path.startswith(prefix):
                return str(safe_join(base, path[len(prefix):]))
        return str(safe_join(DOCS, path))

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):  # quieter log: method, path, status
        if len(args) >= 2 and str(args[1]).startswith(("2", "3")):
            return
        super().log_message(fmt, *args)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--host", default="127.0.0.1")
    a = ap.parse_args()
    srv = http.server.ThreadingHTTPServer((a.host, a.port), Handler)
    print(f"Serving {DOCS.relative_to(ROOT)}/ at http://{a.host}:{a.port}/  (data under /download/)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
