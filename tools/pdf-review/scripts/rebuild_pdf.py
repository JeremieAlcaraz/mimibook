#!/usr/bin/env python3
"""Rebuild the POC PDF and source map from local copied chapters.

This is intentionally local to the pdf-review-poc repository. It does not touch
or depend on the original book-generator checkout.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHAPTERS = ROOT / "chapters"
PUBLIC = ROOT / "public"
BUILD = ROOT / "build"
OUT_PDF = PUBLIC / "book.pdf"
STATUS = PUBLIC / "build-status.json"


def chapter_files() -> list[Path]:
    files = sorted(CHAPTERS.glob("*.md"))
    if not files:
        raise RuntimeError(f"No chapters found in {CHAPTERS}")
    return files


def require_command(name: str) -> str:
    path = shutil.which(name)
    if not path:
        raise RuntimeError(f"Required command not found: {name}")
    return path


def write_status(state: str, **extra: object) -> None:
    payload = {
        "status": state,
        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        **extra,
    }
    STATUS.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def run(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=ROOT, text=True, capture_output=True, check=False)


def rebuild(output: Path = OUT_PDF) -> dict[str, object]:
    require_command("pandoc")
    require_command("typst")
    PUBLIC.mkdir(parents=True, exist_ok=True)
    BUILD.mkdir(parents=True, exist_ok=True)
    started = time.time()
    write_status("running", output=str(output.relative_to(ROOT)))

    temp_pdf = BUILD / f"book.{int(started)}.tmp.pdf"
    cmd = [
        "pandoc",
        *[str(path.relative_to(ROOT)) for path in chapter_files()],
        "--from",
        "markdown+smart",
        "--pdf-engine=typst",
        "--toc",
        "--toc-depth=2",
        "-V",
        "title=Le monde va vite, pas nous",
        "-V",
        "author=Jeremie Alcaraz",
        "-V",
        "papersize=a4",
        "-V",
        "mainfont=New Computer Modern",
        "-o",
        str(temp_pdf.relative_to(ROOT)),
    ]
    pdf_result = run(cmd)
    if pdf_result.returncode != 0:
        write_status("failed", step="pdf", returncode=pdf_result.returncode, stderr=pdf_result.stderr[-4000:])
        raise RuntimeError(f"pandoc/typst failed with code {pdf_result.returncode}:\n{pdf_result.stderr}")

    output.parent.mkdir(parents=True, exist_ok=True)
    temp_pdf.replace(output)

    map_result = run([sys.executable, "scripts/build_blocks.py"])
    if map_result.returncode != 0:
        write_status("failed", step="source-map", returncode=map_result.returncode, stderr=map_result.stderr[-4000:])
        raise RuntimeError(f"source-map rebuild failed with code {map_result.returncode}:\n{map_result.stderr}")

    elapsed_ms = round((time.time() - started) * 1000)
    result = {
        "status": "ok",
        "pdf": str(output.relative_to(ROOT)),
        "source_map": "public/source-map.json",
        "pdf_bytes": output.stat().st_size,
        "elapsed_ms": elapsed_ms,
        "stdout": "\n".join(part for part in [pdf_result.stdout.strip(), map_result.stdout.strip()] if part),
    }
    write_status("ok", **result)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Rebuild public/book.pdf and public/source-map.json from local chapters.")
    parser.add_argument("--output", default=str(OUT_PDF), help="PDF output path (default: public/book.pdf).")
    args = parser.parse_args()
    try:
        result = rebuild(Path(args.output).resolve() if Path(args.output).is_absolute() else ROOT / args.output)
    except Exception as exc:  # noqa: BLE001 - command-line tool should print concise failure
        print(f"rebuild failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
