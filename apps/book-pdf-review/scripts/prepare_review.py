#!/usr/bin/env python3
"""Prepare PDF Review assets for one explicit book project or PDF."""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from book_context import book_root_from_env, load_registry, public_root


def run_build_blocks(book_root: Path, output: Path) -> str:
    result = subprocess.run(
        [sys.executable, "apps/book-pdf-review/scripts/build_blocks.py", "--book-root", str(book_root), "--pdf", str(output_pdf), "--output", str(output)],
        cwd=Path(__file__).resolve().parents[3],
        text=True,
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError(f"source-map build failed with code {result.returncode}:\n{result.stderr}")
    return result.stdout.strip()


def build_canonical(book_root: Path) -> dict[str, object]:
    result = subprocess.run(
        [sys.executable, "apps/book-pdf-review/scripts/rebuild_pdf.py", "--book-root", str(book_root)],
        cwd=Path(__file__).resolve().parents[3],
        text=True,
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr or result.stdout)
    return json.loads(result.stdout)


def prepare(pdf: Path | None = None, build: bool = False, book_root: Path | None = None) -> dict[str, object]:
    book_root = book_root_from_env(str(book_root) if book_root else None)
    registry = load_registry(book_root)
    public = public_root(registry)
    output_pdf = public / "book.pdf"
    work_pdf = public / "work.pdf"
    source_map = public / "source-map.json"
    public.mkdir(parents=True, exist_ok=True)
    started = time.time()
    if build or pdf is None:
        return build_canonical(book_root)
    source = pdf.expanduser().resolve()
    if not source.exists():
        raise FileNotFoundError(f"PDF not found: {source}")
    shutil.copy2(source, output_pdf)
    work_pdf.unlink(missing_ok=True)
    stdout = run_build_blocks(book_root, source_map)
    elapsed_ms = round((time.time() - started) * 1000)
    repo_root = Path(__file__).resolve().parents[3]
    payload = {
        "status": "ok",
        "book_id": registry["book"]["id"],
        "book_root": str(book_root),
        "mode": "explicit-pdf",
        "source_pdf": str(source.relative_to(repo_root) if source.is_relative_to(repo_root) else source),
        "pdf": str(output_pdf.relative_to(public.parent.parent)),
        "source_map": str(source_map.relative_to(public.parent.parent)),
        "elapsed_ms": elapsed_ms,
        "stdout": stdout,
    }
    (public / "build-status.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Prepare PDF Review assets for one explicit book project.")
    parser.add_argument("--book-root", type=Path, default=None)
    parser.add_argument("--pdf", type=Path, default=None, help="Explicit PDF to review instead of rebuilding the book.")
    parser.add_argument("--build", action="store_true", help="Explicitly rebuild the selected book.")
    args = parser.parse_args()
    try:
        payload = prepare(args.pdf, args.build, args.book_root)
    except Exception as exc:  # noqa: BLE001
        print(f"prepare failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
