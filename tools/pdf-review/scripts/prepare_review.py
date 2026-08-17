#!/usr/bin/env python3
"""Prepare PDF Review assets from the canonical manuscript or an explicit PDF."""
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
WORK_PDF = PUBLIC / "work.pdf"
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
    # The supported default must follow the current manuscript. A historical
    # release is reviewable only when the operator explicitly supplies --pdf.
    if build or pdf is None:
        return build_canonical()
    source = pdf
    mode = "explicit-pdf"

    source = source.expanduser().resolve()
    if not source.exists():
        raise FileNotFoundError(f"PDF not found: {source}")
    shutil.copy2(source, OUT_PDF)
    # An explicit historical/external PDF has no genuine A4 companion. Never
    # leave a stale work artifact that the profile selector could mislabel.
    WORK_PDF.unlink(missing_ok=True)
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
    parser = argparse.ArgumentParser(description="Prepare PDF Review assets from the canonical manuscript.")
    parser.add_argument("--pdf", type=Path, default=None, help="Explicit PDF to review instead of the canonical manuscript build.")
    parser.add_argument("--build", action="store_true", help="Explicitly request the canonical manuscript build (also the default).")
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
