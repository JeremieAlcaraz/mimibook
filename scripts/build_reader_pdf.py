#!/usr/bin/env python3
"""Build a reader-facing PDF from an explicit book project registry.

The registry is the derived publication contract: it supplies the book
metadata, chapter order, Typst template, profile and output path. This script
intentionally does more than raw ``pandoc --pdf-engine=typst``:
- strips internal ``Open Citations`` sections from chapter sources;
- preserves the canonical chapter order from the selected registry;
- uses the selected tracked Typst reader template;
- keeps title, TOC and chapters on intentional page boundaries.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BOOK_ROOT = REPOSITORY_ROOT / "books" / "le-monde-va-vite-pas-nous"
DEFAULT_BUILD_ROOT = REPOSITORY_ROOT / "build"
DEFAULT_TOC_DEPTH = 2

# Lulu recommends these mirrored margins for a 151–400-page, non-full-bleed
# paperback interior. Source and recto-verso rationale:
# books/le-monde-va-vite-pas-nous/publication/lulu-pocket-interior.md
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
    "pocket": ReaderProfile(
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
    "a4": ReaderProfile(
        page='paper: "a4",\n  margin: (top: 22.5mm, bottom: 22.5mm, left: 28.5mm, right: 25.5mm),',
        body_size="11.5pt",
        paragraph="leading: 1.05em, first-line-indent: 1.25em, spacing: 0.72em",
        heading_leading="0.45em",
        heading_size="22pt",
    ),
}


@dataclass(frozen=True)
class BookProject:
    root: Path
    registry_path: Path
    registry: dict[str, Any]

    @property
    def book_id(self) -> str:
        return self.registry["book"]["id"]


def project_path(project: BookProject, relative_path: str) -> Path:
    """Resolve a registry path while keeping it confined to the book root."""
    candidate = Path(relative_path)
    if candidate.is_absolute() or ".." in candidate.parts:
        raise ValueError(f"Registry path escapes the book root: {relative_path}")
    resolved = (project.root / candidate).resolve()
    try:
        resolved.relative_to(project.root.resolve())
    except ValueError as exc:
        raise ValueError(f"Registry path escapes the book root: {relative_path}") from exc
    return resolved


def load_book_project(book_root: Path, registry_path: Path | None = None) -> BookProject:
    root = book_root.expanduser().resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"Book root is missing: {root}")
    path = (registry_path or (DEFAULT_BUILD_ROOT / root.name / "book.registry.json")).expanduser().resolve()
    if not path.is_file() and registry_path is None:
        for candidate in sorted(DEFAULT_BUILD_ROOT.glob("*/book.registry.json")):
            try:
                candidate_registry = json.loads(candidate.read_text(encoding="utf-8"))
                if all((root / chapter["path"]).is_file() for chapter in candidate_registry["publication"]["chapters"]):
                    path = candidate
                    break
            except (KeyError, TypeError, json.JSONDecodeError):
                continue
    try:
        registry = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise FileNotFoundError(
            f"Book registry is missing: {path}. Compile it first with "
            f"`just book-project-compile {root.relative_to(REPOSITORY_ROOT)}`."
        ) from exc
    except json.JSONDecodeError as exc:
        raise ValueError(f"Book registry is not valid JSON: {path}") from exc

    if registry.get("schemaVersion") != 1:
        raise ValueError(f"Unsupported book registry schema: {registry.get('schemaVersion')!r}")
    if not isinstance(registry.get("book"), dict) or not registry["book"].get("id"):
        raise ValueError(f"Book registry has no valid book identity: {path}")
    return BookProject(root=root, registry_path=path, registry=registry)


def select_profile(project: BookProject, profile_id: str | None) -> dict[str, Any]:
    profiles = project.registry.get("publication", {}).get("profiles", [])
    requested = profile_id or project.registry["publication"].get("defaultProfile")
    for profile in profiles:
        if profile.get("id") == requested:
            if profile.get("format") not in PROFILES:
                raise ValueError(f"Unsupported publication format for profile {requested}: {profile.get('format')!r}")
            return profile
    available = ", ".join(str(profile.get("id")) for profile in profiles)
    raise ValueError(f"Unknown publication profile {requested!r}; available profiles: {available}")


def chapter_paths(project: BookProject) -> list[Path]:
    """Read the canonical reader order from the selected registry."""
    chapters = project.registry.get("publication", {}).get("chapters", [])
    ordered = sorted(chapters, key=lambda chapter: chapter["order"])
    paths = [project_path(project, chapter["path"]) for chapter in ordered]
    if not paths:
        raise RuntimeError(f"Chapter manifest is empty: {project.registry_path}")
    missing = [path for path in paths if not path.is_file()]
    if missing:
        raise FileNotFoundError("Missing chapter(s): " + ", ".join(map(str, missing)))
    return paths


def strip_section(markdown: str, section_name: str = "Open Citations") -> str:
    """Remove a Markdown section by heading text, preserving following peers."""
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


def build_reader_typst(
    project: BookProject,
    profile: dict[str, Any],
    output: Path,
    toc_depth: int,
    keep_typst: Path | None,
) -> None:
    composition = PROFILES[profile["format"]]
    template_path = project_path(project, profile["template"]["path"])
    if not template_path.is_file():
        raise FileNotFoundError(f"Missing publication template: {template_path}")

    with tempfile.TemporaryDirectory(prefix=f"{project.book_id}-reader-pdf-") as tmp:
        tmpdir = Path(tmp)
        clean_md = tmpdir / "reader.md"
        body_typ = tmpdir / "body.typ"
        full_typ = keep_typst or tmpdir / "reader.typ"
        registry_book = project.registry["book"]
        authors = ", ".join(author["name"] for author in registry_book["authors"])

        clean_md.write_text(
            "\n\n".join(
                strip_section(chapter.read_text(encoding="utf-8"))
                for chapter in chapter_paths(project)
            ),
            encoding="utf-8",
        )

        subprocess.run(
            ["pandoc", str(clean_md), "-t", "typst", "--wrap=auto", "-o", str(body_typ)],
            check=True,
            cwd=project.root,
        )

        template = template_path.read_text(encoding="utf-8")
        rendered = (
            template.replace("%%TITLE%%", typst_content_escape(registry_book["title"]))
            .replace("%%AUTHOR%%", typst_content_escape(authors))
            .replace("%%DATE%%", typst_content_escape("Version de lecture"))
            .replace("%%TOC_DEPTH%%", str(toc_depth))
            .replace("%%PAGE_CONFIG%%", composition.page)
            .replace("%%BODY_SIZE%%", composition.body_size)
            .replace("%%PARAGRAPH_CONFIG%%", composition.paragraph)
            .replace("%%HEADING_LEADING%%", composition.heading_leading)
            .replace("%%HEADING_SIZE%%", composition.heading_size)
            .replace("%%BODY%%", body_typ.read_text(encoding="utf-8"))
        )
        full_typ.write_text(rendered, encoding="utf-8")

        if "Open Citations" in rendered:
            raise RuntimeError("Internal Open Citations section leaked into reader Typst")

        output.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["typst", "compile", str(full_typ), str(output)], check=True, cwd=project.root)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build a reader-facing PDF from a book registry")
    parser.add_argument("--book-root", type=Path, default=DEFAULT_BOOK_ROOT)
    parser.add_argument("--registry", type=Path, default=None, help="Override the derived registry path")
    parser.add_argument("--profile", default=None, help="Publication profile id; defaults to the registry default")
    parser.add_argument("--output", type=Path, default=None, help="Override the profile output path")
    parser.add_argument("--toc-depth", type=int, default=DEFAULT_TOC_DEPTH)
    parser.add_argument("--keep-typst", type=Path, default=None, help="Keep the generated Typst file for debugging")
    args = parser.parse_args()

    project = load_book_project(args.book_root, args.registry)
    profile = select_profile(project, args.profile)
    output = args.output or project_path(project, profile["output"])
    build_reader_typst(project, profile, output.expanduser(), args.toc_depth, args.keep_typst)
    print(output.expanduser())


if __name__ == "__main__":
    main()
