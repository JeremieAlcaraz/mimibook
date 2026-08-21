#!/usr/bin/env python3
"""Smoke-test the explicit PDF annotation handoff command."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPT = REPO_ROOT / "apps" / "book-pdf-review" / "scripts" / "prepare_ai_handoff.py"
FIXTURE = REPO_ROOT / "apps" / "book-pdf-review" / "tests" / "fixtures" / "review-annotations.json"
BOOK_ROOT = REPO_ROOT / "books" / "le-monde-va-vite-pas-nous"


def run(*args: str, with_book_root: bool = True) -> subprocess.CompletedProcess[str]:
    context = ["--book-root", str(BOOK_ROOT)] if with_book_root else []
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args, *context],
        cwd=REPO_ROOT,
        text=True,
        capture_output=True,
        check=False,
    )


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="pdf-review-handoff-smoke-") as temporary:
        root = Path(temporary)
        output_root = root / "out"
        valid = run(str(FIXTURE), "--output-root", str(output_root))
        if valid.returncode != 0:
            print(valid.stderr, file=sys.stderr)
            return 1

        implicit = run(str(FIXTURE), "--output-root", str(output_root), with_book_root=False)
        if implicit.returncode == 0 or "does not exist" not in implicit.stderr:
            print("Implicit book fallback did not fail clearly", file=sys.stderr)
            return 1

        packets = list(output_root.iterdir())
        if len(packets) != 1:
            print(f"Expected one handoff packet, found {len(packets)}", file=sys.stderr)
            return 1
        packet = packets[0]
        brief = (packet / "brief.md").read_text(encoding="utf-8")
        normalized = json.loads((packet / "annotations.normalized.json").read_text(encoding="utf-8"))
        required_brief_fragments = [
            "book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md",
            "Raccourcir la phrase finale",
            "`verify`",
            "generated table-of-contents text",
            "just review-check",
        ]
        missing = [fragment for fragment in required_brief_fragments if fragment not in brief]
        if missing:
            print(f"Brief is missing required fragments: {missing}", file=sys.stderr)
            return 1
        if normalized["annotation_count"] != 2 or normalized["annotations"][1]["reliability"]["status"] != "verify":
            print("Normalized handoff did not preserve annotation reliability", file=sys.stderr)
            return 1

        invalid = root / "invalid.json"
        invalid.write_text("{not json", encoding="utf-8")
        invalid_result = run(str(invalid), "--output-root", str(output_root))
        if invalid_result.returncode == 0 or "invalid JSON" not in invalid_result.stderr:
            print("Invalid JSON did not fail clearly", file=sys.stderr)
            return 1

        missing_result = run(str(root / "missing.json"), "--output-root", str(output_root))
        if missing_result.returncode == 0 or "not found" not in missing_result.stderr:
            print("Missing input did not fail clearly", file=sys.stderr)
            return 1

        bad_source = json.loads(FIXTURE.read_text(encoding="utf-8"))
        bad_source["annotations"][0]["source"]["file"] = "book/manuscript/chapters/missing.md"
        bad_source_path = root / "bad-source.json"
        bad_source_path.write_text(json.dumps(bad_source), encoding="utf-8")
        bad_source_result = run(str(bad_source_path), "--output-root", str(output_root))
        if bad_source_result.returncode == 0 or "does not exist" not in bad_source_result.stderr:
            print("Unknown source path did not fail clearly", file=sys.stderr)
            return 1

    print("PASS AI handoff smoke")
    print("✓ valid batch produces a grouped brief and normalized JSON")
    print("✓ verify warnings are preserved")
    print("✓ invalid, missing, unknown-source, and implicit-book batches fail clearly")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
