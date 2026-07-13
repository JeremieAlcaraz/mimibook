#!/usr/bin/env python3
"""Prepare and launch the integrated PDF review tool."""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]


def main() -> int:
    parser = argparse.ArgumentParser(description="Launch PDF review against the latest produced reader PDF.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--pdf", type=Path, default=None, help="Explicit PDF to review. Defaults to newest dist/*.pdf unless --build is used.")
    parser.add_argument("--build", action="store_true", help="Build the canonical reader PDF into the review tool before launching.")
    args = parser.parse_args()

    prepare_cmd = [sys.executable, "tools/pdf-review/scripts/prepare_review.py"]
    if args.pdf:
        prepare_cmd.extend(["--pdf", str(args.pdf)])
    if args.build:
        prepare_cmd.append("--build")
    prepare = subprocess.run(prepare_cmd, cwd=REPO_ROOT, text=True, capture_output=True, check=False)
    if prepare.returncode != 0:
        print(prepare.stderr or prepare.stdout, file=sys.stderr)
        return prepare.returncode
    payload = json.loads(prepare.stdout)
    url = f"http://{args.host}:{args.port}/public/index.html"
    print(f"Prepared PDF review assets from {payload.get('source_pdf', payload.get('mode'))}")
    print(f"Opening PDF review at {url}")
    print("Press Ctrl-C to stop the server.")
    return subprocess.run(
        [sys.executable, "tools/pdf-review/scripts/dev_server.py", "--host", args.host, "--port", str(args.port)],
        cwd=REPO_ROOT,
        check=False,
    ).returncode


if __name__ == "__main__":
    raise SystemExit(main())
