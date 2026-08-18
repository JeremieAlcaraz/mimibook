#!/usr/bin/env python3
"""Build the reader-facing PDF for the manuscript.

This script intentionally does more than raw `pandoc --pdf-engine=typst`:
- strips internal `Open Citations` sections from chapter sources;
- keeps an explicit canonical chapter order;
- uses the tracked Typst reader template so the title page, TOC, and chapters
  have book-like page boundaries.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = Path.home() / "Downloads" / "le-monde-va-vite-pas-nous-reader.pdf"
PUBLICATION_DIR = ROOT / "book" / "publication"
TEMPLATE = PUBLICATION_DIR / "reader.typ"
CHAPTER_MANIFEST = PUBLICATION_DIR / "chapters.txt"

# Lulu recommends these mirrored margins for a 151–400-page, non-full-bleed
# paperback interior. Source and recto-verso rationale:
# book/publication/lulu-pocket-interior.md
POCKET_INSIDE_MARGIN_MM = 25
POCKET_OUTSIDE_MARGIN_MM = 13


@dataclass(frozen=True)
class ReaderProfile:
    page: str
    body_size: str
    paragraph: str
    heading_leading: str
    heading_size: str


PROFILES = {
    "book": ReaderProfile(
        page=(
            "width: 108mm,\n  height: 175mm,\n  margin: "
            f"(top: 15mm, bottom: 18mm, inside: {POCKET_INSIDE_MARGIN_MM}mm, "
            f"outside: {POCKET_OUTSIDE_MARGIN_MM}mm),"
        ),
        body_size="10.25pt",
        paragraph="leading: 0.6em, first-line-indent: 1.1em, spacing: 0.6em",
        heading_leading="0.35em",
        heading_size="20pt",
    ),
    "work": ReaderProfile(
        page='paper: "a4",\n  margin: (top: 22.5mm, bottom: 22.5mm, left: 28.5mm, right: 25.5mm),',
        body_size="11.5pt",
        paragraph="leading: 1.05em, first-line-indent: 1.25em, spacing: 0.72em",
        heading_leading="0.45em",
        heading_size="22pt",
    ),
}


def chapter_paths() -> list[Path]:
    """Read the single canonical reader order from the tracked manifest."""
    chapters = [
        Path(line.strip())
        for line in CHAPTER_MANIFEST.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    ]
    if not chapters:
        raise RuntimeError(f"Chapter manifest is empty: {CHAPTER_MANIFEST}")
    missing = [path for path in chapters if not (ROOT / path).is_file()]
    if missing:
        raise FileNotFoundError("Missing chapter(s): " + ", ".join(map(str, missing)))
    return chapters


def strip_section(markdown: str, section_name: str = "Open Citations") -> str:
    """Remove a Markdown section by heading text, preserving following peers.

    If a heading named `section_name` is found at any level, remove it and all
    content until the next heading of equal or higher level, or EOF.
    """
    lines = markdown.splitlines()
    kept: list[str] = []
    i = 0
    pattern = re.compile(r"^(#{1,6})\s+" + re.escape(section_name) + r"\s*$")

    while i < len(lines):
        match = pattern.match(lines[i])
        if not match:
            kept.append(lines[i])
            i += 1
            continue

        level = len(match.group(1))
        i += 1
        while i < len(lines):
            heading = re.match(r"^(#{1,6})\s+", lines[i])
            if heading and len(heading.group(1)) <= level:
                break
            i += 1

    return "\n".join(kept).rstrip() + "\n"


def typst_content_escape(value: str) -> str:
    """Escape a small string for Typst content brackets."""
    return value.replace("\\", "\\\\").replace("]", "\\]")


def build_reader_typst(output: Path, toc_depth: int, keep_typst: Path | None, profile_name: str = "book") -> None:
    profile = PROFILES[profile_name]
    with tempfile.TemporaryDirectory(prefix="book-reader-pdf-") as tmp:
        tmpdir = Path(tmp)
        clean_md = tmpdir / "reader.md"
        body_typ = tmpdir / "body.typ"
        full_typ = keep_typst or tmpdir / "reader.typ"

        clean_md.write_text(
            "\n\n".join(
                strip_section((ROOT / chapter).read_text(encoding="utf-8"))
                for chapter in chapter_paths()
            ),
            encoding="utf-8",
        )

        subprocess.run(
            ["pandoc", str(clean_md), "-t", "typst", "--wrap=auto", "-o", str(body_typ)],
            check=True,
            cwd=ROOT,
        )

        template = TEMPLATE.read_text(encoding="utf-8")
        rendered = (
            template.replace("%%TITLE%%", typst_content_escape("Le monde va vite, pas nous"))
            .replace("%%AUTHOR%%", typst_content_escape("Jeremie Alcaraz"))
            .replace("%%DATE%%", typst_content_escape("Version de lecture"))
            .replace("%%TOC_DEPTH%%", str(toc_depth))
            .replace("%%PAGE_CONFIG%%", profile.page)
            .replace("%%BODY_SIZE%%", profile.body_size)
            .replace("%%PARAGRAPH_CONFIG%%", profile.paragraph)
            .replace("%%HEADING_LEADING%%", profile.heading_leading)
            .replace("%%HEADING_SIZE%%", profile.heading_size)
            .replace("%%BODY%%", body_typ.read_text(encoding="utf-8"))
        )
        full_typ.write_text(rendered, encoding="utf-8")

        if "Open Citations" in rendered:
            raise RuntimeError("Internal Open Citations section leaked into reader Typst")

        output.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["typst", "compile", str(full_typ), str(output)], check=True, cwd=ROOT)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build reader-facing PDF")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--toc-depth", type=int, default=2)
    parser.add_argument(
        "--profile",
        choices=tuple(PROFILES),
        default="book",
        help="Reader composition profile (default: book, the canonical Lulu release).",
    )
    parser.add_argument(
        "--keep-typst",
        type=Path,
        default=None,
        help="Optional path to keep the generated Typst file for debugging.",
    )
    args = parser.parse_args()

    build_reader_typst(args.output.expanduser(), args.toc_depth, args.keep_typst, args.profile)
    print(args.output.expanduser())


if __name__ == "__main__":
    main()
