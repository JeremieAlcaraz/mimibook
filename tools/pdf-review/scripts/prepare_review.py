#!/usr/bin/env python3
"""Prepare PDF review runtime assets from the latest produced release PDF."""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]
PUBLIC = TOOL_ROOT / "public"
OUT_PDF = PUBLIC / "book.pdf"
STATUS = PUBLIC / "build-status.json"


def latest_release_pdf() -> Path | None:
    candidates = sorted((REPO_ROOT / "releases").rglob("*.pdf"), key=lambda path: path.stat().st_mtime, reverse=True)
    return candidates[0] if candidates else None


def write_status(state: str, **extra: object) -> None:
    payload = {"status": state, "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), **extra}
    STATUS.parent.mkdir(parents=True, exist_ok=True)
    STATUS.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def run_build_blocks() -> str:
    result = subprocess.run(
        [sys.executable, "tools/pdf-review/scripts/build_blocks.py"],
        cwd=REPO_ROOT,
        text=True,
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError(f"source-map build failed with code {result.returncode}:\n{result.stderr}")
    return result.stdout.strip()


def build_canonical() -> dict[str, object]:
    build = subprocess.run(
        [sys.executable, "tools/pdf-review/scripts/rebuild_pdf.py"],
        cwd=REPO_ROOT,
        text=True,
        capture_output=True,
        check=False,
    )
    if build.returncode != 0:
        raise RuntimeError(build.stderr or build.stdout)
    return json.loads(build.stdout)


def prepare(pdf: Path | None = None, build: bool = False) -> dict[str, object]:
    PUBLIC.mkdir(parents=True, exist_ok=True)
    started = time.time()
    if build:
        return build_canonical()
    source = pdf or latest_release_pdf()
    mode = "latest-release-pdf"
    if source is None:
        raise FileNotFoundError("No releases/*.pdf release found. Run with --build to generate the canonical reader PDF.")

    source = source.expanduser().resolve()
    if not source.exists():
        raise FileNotFoundError(f"PDF not found: {source}")
    shutil.copy2(source, OUT_PDF)
    stdout = run_build_blocks()
    elapsed_ms = round((time.time() - started) * 1000)
    payload = {
        "status": "ok",
        "mode": mode,
        "source_pdf": str(source.relative_to(REPO_ROOT) if source.is_relative_to(REPO_ROOT) else source),
        "pdf": str(OUT_PDF.relative_to(TOOL_ROOT)),
        "source_map": "public/source-map.json",
        "pdf_bytes": OUT_PDF.stat().st_size,
        "elapsed_ms": elapsed_ms,
        "stdout": stdout,
    }
    write_status("ok", **payload)
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Prepare PDF review assets from the latest releases/*.pdf release.")
    parser.add_argument("--pdf", type=Path, default=None, help="Explicit PDF to review. Defaults to newest releases/*.pdf unless --build is used.")
    parser.add_argument("--build", action="store_true", help="Build the canonical reader PDF into the review tool instead of using releases/*.pdf.")
    args = parser.parse_args()
    try:
        payload = prepare(args.pdf, args.build)
    except Exception as exc:  # noqa: BLE001
        print(f"prepare failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
