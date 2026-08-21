#!/usr/bin/env python3
"""Remove ignored PDF Review runtime state for one explicit book project."""
from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from book_context import book_id, book_root_from_env, load_registry

TOOL_ROOT = Path(__file__).resolve().parents[1]


def targets(book_root: Path) -> list[Path]:
    identifier = book_id(load_registry(book_root))
    return [
        TOOL_ROOT / "public" / identifier,
        TOOL_ROOT / "data" / identifier,
        TOOL_ROOT / "out" / "ai-handoff" / identifier,
    ]


def main() -> int:
    parser = argparse.ArgumentParser(description="Remove ignored PDF Review runtime state for one explicit book project.")
    parser.add_argument("--book-root", type=Path, required=True)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    root = book_root_from_env(str(args.book_root))
    for target in targets(root):
        print(target)
        if not args.dry_run:
            shutil.rmtree(target, ignore_errors=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
