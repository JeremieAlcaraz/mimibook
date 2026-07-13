#!/usr/bin/env python3
"""Build the canonical reader PDF into the integrated PDF review tool."""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]
PUBLIC = TOOL_ROOT / "public"
OUT_PDF = PUBLIC / "book.pdf"
STATUS = PUBLIC / "build-status.json"


def write_status(state: str, **extra: object) -> None:
    payload = {
        "status": state,
        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        **extra,
    }
    STATUS.parent.mkdir(parents=True, exist_ok=True)
    STATUS.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def run(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=REPO_ROOT, text=True, capture_output=True, check=False)


def rebuild(output: Path = OUT_PDF) -> dict[str, object]:
    PUBLIC.mkdir(parents=True, exist_ok=True)
    started = time.time()
    output = output.resolve()
    write_status("running", output=str(output))

    pdf_result = run([sys.executable, "scripts/build_reader_pdf.py", "--output", str(output)])
    if pdf_result.returncode != 0:
        write_status("failed", step="pdf", returncode=pdf_result.returncode, stderr=pdf_result.stderr[-4000:])
        raise RuntimeError(f"canonical reader PDF build failed with code {pdf_result.returncode}:\n{pdf_result.stderr}")

    map_result = run([sys.executable, "tools/pdf-review/scripts/build_blocks.py"])
    if map_result.returncode != 0:
        write_status("failed", step="source-map", returncode=map_result.returncode, stderr=map_result.stderr[-4000:])
        raise RuntimeError(f"source-map rebuild failed with code {map_result.returncode}:\n{map_result.stderr}")

    elapsed_ms = round((time.time() - started) * 1000)
    result = {
        "status": "ok",
        "pdf": str(output.relative_to(TOOL_ROOT)),
        "source_map": "public/source-map.json",
        "pdf_bytes": output.stat().st_size,
        "elapsed_ms": elapsed_ms,
        "mode": "canonical-reader-build",
        "stdout": "\n".join(part for part in [pdf_result.stdout.strip(), map_result.stdout.strip()] if part),
    }
    write_status("ok", **result)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the canonical reader PDF into tools/pdf-review/public/book.pdf.")
    parser.add_argument("--output", default=str(OUT_PDF), help="PDF output path (default: tools/pdf-review/public/book.pdf).")
    args = parser.parse_args()
    output = Path(args.output).expanduser()
    if not output.is_absolute():
        output = REPO_ROOT / output
    try:
        result = rebuild(output)
    except Exception as exc:  # noqa: BLE001 - command-line tool should print concise failure
        print(f"rebuild failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
