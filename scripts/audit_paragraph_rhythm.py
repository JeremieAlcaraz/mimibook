#!/usr/bin/env python3
"""Audit manuscript paragraph rhythm without enforcing formatting rules.

The metrics are advisory. They help spot places where prose may have become
visually mechanical, especially repeated medium-paragraph -> one-line patterns.
Use the output to guide reader-first editorial decisions: merge, cut, condense,
or lightly reflow. Do not add text merely to satisfy a metric.
"""

from __future__ import annotations

import argparse
import math
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

DEFAULT_CHAPTER_GLOB = "books/le-monde-va-vite-pas-nous/manuscript/chapters/*.md"
DEFAULT_LINE_WIDTH = 86

WORD_RE = re.compile(r"\b[\wÀ-ÿ'’\-]+\b")


@dataclass(frozen=True)
class Paragraph:
    text: str
    words: int
    visual_lines: int


@dataclass(frozen=True)
class Audit:
    path: Path
    paragraphs: list[Paragraph]
    distribution: dict[str, int]
    one_line_ratio: float
    medium_to_one: int
    repeated_alternations: int
    warnings: list[str]


def iter_markdown_paragraphs(text: str, *, line_width: int) -> Iterable[Paragraph]:
    """Yield prose paragraphs, skipping common Markdown structural blocks."""

    in_code = False
    current: list[str] = []

    def flush() -> Paragraph | None:
        if not current:
            return None
        raw = " ".join(part.strip() for part in current).strip()
        current.clear()
        if not raw:
            return None
        words = len(WORD_RE.findall(raw))
        if words < 3:
            return None
        visual_lines = max(1, math.ceil(len(raw) / line_width))
        return Paragraph(text=raw, words=words, visual_lines=visual_lines)

    for line in text.splitlines():
        stripped = line.strip()

        if stripped.startswith("```") or stripped.startswith("~~~"):
            maybe = flush()
            if maybe:
                yield maybe
            in_code = not in_code
            continue
        if in_code:
            continue

        if not stripped:
            maybe = flush()
            if maybe:
                yield maybe
            continue

        if is_structural_markdown_line(stripped):
            maybe = flush()
            if maybe:
                yield maybe
            continue

        current.append(stripped)

    maybe = flush()
    if maybe:
        yield maybe


def is_structural_markdown_line(stripped: str) -> bool:
    if stripped.startswith("#"):
        return True
    if stripped.startswith((">", "- ", "* ", "+ ")):
        return True
    if re.match(r"^\d+[.)]\s+", stripped):
        return True
    if stripped.startswith("|") and stripped.endswith("|"):
        return True
    return False


def line_bucket(lines: int) -> str:
    return "6+" if lines >= 6 else str(lines)


def rhythm_symbol(lines: int) -> str:
    if lines == 1:
        return "1"
    if lines == 2:
        return "2"
    if lines == 3:
        return "3"
    if 4 <= lines <= 5:
        return "M"
    return "L"


def audit_file(path: Path, *, line_width: int) -> Audit:
    paragraphs = list(iter_markdown_paragraphs(path.read_text(encoding="utf-8"), line_width=line_width))
    distribution = {"1": 0, "2": 0, "3": 0, "4": 0, "5": 0, "6+": 0}
    for paragraph in paragraphs:
        distribution[line_bucket(paragraph.visual_lines)] += 1

    total = len(paragraphs)
    one_line = distribution["1"]
    one_line_ratio = one_line / total if total else 0.0

    lines = [paragraph.visual_lines for paragraph in paragraphs]
    medium_to_one = sum(1 for previous, current in zip(lines, lines[1:]) if 3 <= previous <= 5 and current == 1)

    symbols = "".join(rhythm_symbol(line) for line in lines)
    repeated_alternations = count_repeated_alternations(symbols)

    warnings = build_warnings(
        total=total,
        one_line_ratio=one_line_ratio,
        medium_to_one=medium_to_one,
        repeated_alternations=repeated_alternations,
        distribution=distribution,
    )

    return Audit(
        path=path,
        paragraphs=paragraphs,
        distribution=distribution,
        one_line_ratio=one_line_ratio,
        medium_to_one=medium_to_one,
        repeated_alternations=repeated_alternations,
        warnings=warnings,
    )


def count_repeated_alternations(symbols: str) -> int:
    """Count mechanical alternations involving one-line and 3-5 line paragraphs."""

    count = 0
    for index in range(max(0, len(symbols) - 3)):
        window = symbols[index : index + 4]
        if window in {"1M1M", "M1M1", "1313", "3131", "1M13", "3M1M", "M1M3", "31M1"}:
            count += 1
    return count


def build_warnings(
    *,
    total: int,
    one_line_ratio: float,
    medium_to_one: int,
    repeated_alternations: int,
    distribution: dict[str, int],
) -> list[str]:
    warnings: list[str] = []
    if total == 0:
        warnings.append("no prose paragraphs detected")
        return warnings

    if one_line_ratio >= 0.35:
        warnings.append("high one-line paragraph ratio; check for decorative isolated lines")
    elif one_line_ratio >= 0.25:
        warnings.append("moderate one-line paragraph ratio; review whether each isolated line earns its place")

    if medium_to_one >= max(8, total // 8):
        warnings.append("frequent 3-5 line -> 1 line transitions; check for repeated visual cadence")

    if repeated_alternations >= max(4, total // 20):
        warnings.append("repeated alternation patterns detected; consider fusion, cut, or light reflow")

    long_ratio = distribution["6+"] / total
    if long_ratio >= 0.15:
        warnings.append("many 6+ line paragraphs; check for heavy blocks that could be gently reflowed")

    return warnings


def print_audit(audit: Audit) -> None:
    total = len(audit.paragraphs)
    dist = audit.distribution
    print(f"{audit.path}")
    print(f"  paragraphs: {total}")
    print(
        "  visual lines: "
        f"1={dist['1']} 2={dist['2']} 3={dist['3']} 4={dist['4']} 5={dist['5']} 6+={dist['6+']}"
    )
    print(f"  one-line ratio: {audit.one_line_ratio:.1%}")
    print(f"  3-5 -> 1 transitions: {audit.medium_to_one}")
    print(f"  repeated alternation windows: {audit.repeated_alternations}")
    if audit.warnings:
        print("  warnings:")
        for warning in audit.warnings:
            print(f"    - {warning}")
    else:
        print("  warnings: none")
    print("  corrective moves: merge, cut, condense, or lightly reflow; do not add text for metrics")


def resolve_paths(args: list[str]) -> list[Path]:
    if args:
        paths = [Path(arg) for arg in args]
    else:
        paths = sorted(Path().glob(DEFAULT_CHAPTER_GLOB))
    return [path for path in paths if path.is_file()]


def main() -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Audit paragraph rhythm in manuscript Markdown. Metrics are advisory and serve reader experience, "
            "not mechanical formatting."
        )
    )
    parser.add_argument(
        "paths",
        nargs="*",
        help=f"Markdown files to audit. Defaults to {DEFAULT_CHAPTER_GLOB}.",
    )
    parser.add_argument(
        "--line-width",
        type=int,
        default=DEFAULT_LINE_WIDTH,
        help=f"Approximate visual line width in characters (default: {DEFAULT_LINE_WIDTH}).",
    )
    args = parser.parse_args()

    if args.line_width < 40:
        parser.error("--line-width must be at least 40 characters")

    paths = resolve_paths(args.paths)
    if not paths:
        print("No Markdown files found to audit.")
        return 1

    for index, path in enumerate(paths):
        if index:
            print()
        print_audit(audit_file(path, line_width=args.line_width))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
