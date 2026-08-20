from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_BOOK_ROOT = REPO_ROOT / "books" / "le-monde-va-vite-pas-nous"


def book_root_from_env(value: str | None = None) -> Path:
    root = Path(value or os.environ.get("PDF_REVIEW_BOOK_ROOT", DEFAULT_BOOK_ROOT)).expanduser().resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"Book root does not exist: {root}")
    return root


def registry_path(book_root: Path) -> Path:
    direct = REPO_ROOT / "build" / book_root.name / "book.registry.json"
    if direct.is_file():
        return direct
    candidates = sorted((REPO_ROOT / "build").glob("*/book.registry.json"))
    for candidate in candidates:
        try:
            document = json.loads(candidate.read_text(encoding="utf-8"))
            profiles = document["publication"]["profiles"]
            chapters = document["publication"]["chapters"]
            if all((book_root / chapter["path"]).is_file() for chapter in chapters) and all(
                (book_root / profile["template"]["path"]).is_file() for profile in profiles
            ):
                return candidate
        except (KeyError, TypeError, json.JSONDecodeError):
            continue
    return direct


def load_registry(book_root: Path) -> dict[str, Any]:
    path = registry_path(book_root)
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise FileNotFoundError(
            f"Book registry is missing: {path}. Run `just book-project-compile {book_root}` first."
        ) from exc
    if document.get("schemaVersion") != 1 or not document.get("book", {}).get("id"):
        raise ValueError(f"Invalid book registry: {path}")
    return document


def book_id(registry: dict[str, Any]) -> str:
    return str(registry["book"]["id"])


def public_root(registry: dict[str, Any]) -> Path:
    return TOOL_ROOT / "public" / book_id(registry)


def repo_relative(path: Path) -> str:
    return path.resolve().relative_to(REPO_ROOT.resolve()).as_posix()
