#!/usr/bin/env python3
"""Build isolated Pocket/A4 review artifacts for one explicit book project."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from book_context import REPO_ROOT, TOOL_ROOT, book_id, book_root_from_env, load_registry, public_root



def write_status(status_path: Path, state: str, **extra: object) -> None:
    payload = {
        "status": state,
        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        **extra,
    }
    status_path.parent.mkdir(parents=True, exist_ok=True)
    status_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def run(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=REPO_ROOT, text=True, capture_output=True, check=False)


def profile_id(registry: dict[str, object], format_name: str) -> str:
    for profile in registry["publication"]["profiles"]:
        if profile["format"] == format_name:
            return str(profile["id"])
    raise RuntimeError(f"Book registry has no {format_name} publication profile")


def rebuild(
    book_root: Path | None = None,
    output: Path | None = None,
    work_output: Path | None = None,
) -> dict[str, object]:
    book_root = book_root_from_env(str(book_root) if book_root else None)
    runtime_root = os.environ.get("MIMIBOOK_RUNTIME_REPO_ROOT")
    compile_command = (
        ["node", str(Path(runtime_root) / "packages/book-project/dist/src/cli.js"), "compile", "--book-root", str(book_root), "--output-root", "build"]
        if runtime_root
        else ["just", "book-project-compile", str(book_root), "build"]
    )
    compile_result = run(compile_command)
    if compile_result.returncode != 0:
        raise RuntimeError(f"book registry compilation failed:\n{compile_result.stderr or compile_result.stdout}")
    registry = load_registry(book_root)
    root = public_root(registry)
    output = (output or root / "book.pdf").resolve()
    work_output = (work_output or root / "work.pdf").resolve()
    status_path = root / "build-status.json"
    root.mkdir(parents=True, exist_ok=True)
    started = time.time()
    write_status(status_path, "running", book_id=book_id(registry), book_root=str(book_root), output=str(output), work_output=str(work_output))

    pdf_result = run([
        sys.executable,
        "scripts/build_reader_pdf.py",
        "--book-root",
        str(book_root),
        "--profile",
        profile_id(registry, "pocket"),
        "--output",
        str(output),
    ])
    if pdf_result.returncode != 0:
        write_status(status_path, "failed", book_id=book_id(registry), step="book-pdf", returncode=pdf_result.returncode, stderr=pdf_result.stderr[-4000:])
        raise RuntimeError(f"Pocket reader PDF build failed with code {pdf_result.returncode}:\n{pdf_result.stderr}")

    work_result = run([
        sys.executable,
        "scripts/build_reader_pdf.py",
        "--book-root",
        str(book_root),
        "--profile",
        profile_id(registry, "a4"),
        "--output",
        str(work_output),
    ])
    if work_result.returncode != 0:
        write_status(status_path, "failed", book_id=book_id(registry), step="work-pdf", returncode=work_result.returncode, stderr=work_result.stderr[-4000:])
        raise RuntimeError(f"A4 reader PDF build failed with code {work_result.returncode}:\n{work_result.stderr}")

    map_result = run([
        sys.executable,
        "apps/book-pdf-review/scripts/build_blocks.py",
        "--book-root",
        str(book_root),
        "--pdf",
        str(output),
        "--output",
        str(root / "source-map.json"),
    ])
    if map_result.returncode != 0:
        write_status(status_path, "failed", book_id=book_id(registry), step="source-map", returncode=map_result.returncode, stderr=map_result.stderr[-4000:])
        raise RuntimeError(f"Source-map rebuild failed with code {map_result.returncode}:\n{map_result.stderr}")

    elapsed_ms = round((time.time() - started) * 1000)
    result = {
        "status": "ok",
        "book_id": book_id(registry),
        "book_root": str(book_root),
        "pdf": str(output.relative_to(TOOL_ROOT)),
        "work_pdf": str(work_output.relative_to(TOOL_ROOT)),
        "source_map": str((root / "source-map.json").relative_to(TOOL_ROOT)),
        "pdf_bytes": output.stat().st_size,
        "work_pdf_bytes": work_output.stat().st_size,
        "elapsed_ms": elapsed_ms,
        "mode": "isolated-dual-reader-build",
        "stdout": "\n".join(part for part in [compile_result.stdout.strip(), pdf_result.stdout.strip(), work_result.stdout.strip(), map_result.stdout.strip()] if part),
    }
    write_status(status_path, result["status"], **{key: value for key, value in result.items() if key != "status"})
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Build isolated PDF Review artifacts for one book project.")
    parser.add_argument("--book-root", type=Path, default=None)
    parser.add_argument("--output", default=None, help="Pocket PDF output path")
    parser.add_argument("--work-output", default=None, help="A4 PDF output path")
    args = parser.parse_args()
    try:
        result = rebuild(
            args.book_root,
            Path(args.output).expanduser() if args.output else None,
            Path(args.work_output).expanduser() if args.work_output else None,
        )
    except Exception as exc:  # noqa: BLE001
        print(f"rebuild failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
