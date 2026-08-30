#!/usr/bin/env python3
"""Build the existing book contracts into one deployable Mimibook runtime."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BOOKS_ROOT = ROOT / "books"


class RuntimeBuildError(RuntimeError):
    pass


def run(command: list[str], *, env: dict[str, str] | None = None) -> str:
    result = subprocess.run(command, cwd=ROOT, env=env, text=True, capture_output=True, check=False)
    if result.returncode != 0:
        raise RuntimeBuildError((result.stderr or result.stdout).strip() or f"Command failed: {' '.join(command)}")
    return result.stdout


def book_roots() -> list[Path]:
    return sorted(path for path in BOOKS_ROOT.iterdir() if path.is_dir() and (path / "book.yaml").is_file())


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live",
        action="store_true",
        help="Prepare book registries, PDFs and cover contexts without building static web bundles.",
    )
    args = parser.parse_args(argv)

    books = book_roots()
    if not books:
        raise RuntimeBuildError("No declarative book project exists under books/.")

    built: list[dict[str, str]] = []
    for book_root in books:
        relative_root = book_root.relative_to(ROOT)
        review = json.loads(run([
            sys.executable,
            "apps/book-pdf-review/scripts/prepare_review.py",
            "--book-root",
            str(relative_root),
            "--build",
        ]))
        book_id = str(review["book_id"])
        pdf = ROOT / "apps" / "book-pdf-review" / "public" / book_id / "book.pdf"
        context = ROOT / "build" / book_id / "book-cover-context.json"
        run([
            sys.executable,
            "scripts/prepare_book_cover_context.py",
            "--book-root",
            str(relative_root),
            "--pdf",
            str(pdf),
            "--output",
            str(context),
        ])
        built.append({"id": book_id, "root": str(relative_root)})

    if not args.live:
        isolated_env = {**os.environ, "NPM_CONFIG_USERCONFIG": "/dev/null"}
        run(["pnpm", "--dir", "apps/book-pdf-review/chat", "build"], env=isolated_env)
        run(["pnpm", "--dir", "apps/book-pdf-review/webapp", "build"], env=isolated_env)
        run(["pnpm", "--dir", "apps/book-cover", "build"], env={**isolated_env, "MIMIBOOK_LAUNCHPAD": "true"})
    print(json.dumps({"status": "ok", "mode": "live" if args.live else "static", "books": built}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except RuntimeBuildError as error:
        print(f"Mimibook runtime build failed: {error}", file=sys.stderr)
        raise SystemExit(1)
