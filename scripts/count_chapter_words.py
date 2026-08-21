#!/usr/bin/env python3
"""Count manuscript words in canonical Book Sprout chapter files.

The count is intended for `<book-root>/project/progress.md`, not for source/research audit.
It excludes per-file drafting metadata, `## Intention` planning notes, and
`Open Citations` sections so totals reflect manuscript prose rather than
operational scaffolding.
"""

from __future__ import annotations

import argparse
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BOOK_ROOT = ROOT / "books" / "le-monde-va-vite-pas-nous"
WORD_RE = re.compile(r"\b[\wÀ-ÖØ-öø-ÿ’'-]+\b", re.UNICODE)


def manuscript_body(text: str) -> str:
    """Return prose intended to count toward manuscript length."""
    text = re.split(r"\n##+ Open Citations\b", text, maxsplit=1)[0]
    text = re.sub(r"(?m)^Statut du draft\s*:.*\n", "", text)
    text = re.sub(r"(?m)^Longueur cible\s*:.*\n", "", text)
    text = re.sub(r"(?ms)^## Intention\n\n.*?(?=\n## )", "", text)
    return text


def count_words(text: str) -> int:
    return len(WORD_RE.findall(text))


def manuscript_root(book_root: Path) -> Path:
    """Resolve the declared manuscript root without adding a YAML dependency."""
    book_yaml = book_root / "book.yaml"
    declared = re.search(r"^\s+manuscriptRoot:\s*([^#\s]+)", book_yaml.read_text(encoding="utf-8"), re.MULTILINE)
    relative_root = declared.group(1) if declared else "manuscript/chapters"
    root = (book_root / relative_root).resolve()
    chapters = root / "chapters"
    return chapters if chapters.is_dir() else root


def chapter_counts(book_root: Path) -> list[tuple[Path, int]]:
    chapter_dir = manuscript_root(book_root)
    return [
        (path, count_words(manuscript_body(path.read_text(encoding="utf-8"))))
        for path in sorted(chapter_dir.glob("*.md"))
    ]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--markdown",
        action="store_true",
        help="print rows suitable for copying into a markdown table",
    )
    parser.add_argument(
        "--book-root",
        type=Path,
        default=DEFAULT_BOOK_ROOT,
        help="book project root (defaults to the canonical book)",
    )
    args = parser.parse_args()
    book_root = args.book_root.expanduser().resolve()

    counts = chapter_counts(book_root)
    total = sum(count for _, count in counts)

    if args.markdown:
        print("| File | Manuscript words |")
        print("|---|---:|")
        for path, count in counts:
            print(f"| `{path.relative_to(ROOT)}` | ~{count:,} |")
        print(f"| **Total** | **~{total:,}** |")
        return

    for path, count in counts:
        print(f"{path.relative_to(ROOT)}\t{count}")
    print(f"TOTAL\t{total}")


if __name__ == "__main__":
    main()
