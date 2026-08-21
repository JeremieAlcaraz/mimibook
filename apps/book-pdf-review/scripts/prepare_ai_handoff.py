#!/usr/bin/env python3
"""Turn one exported PDF-review annotation batch into an AI-ready edit packet.

This command deliberately does not invoke a model or modify manuscript files.
It validates one explicit annotation JSON file, preserves its editorial evidence in
normalized form, and writes a concise brief for a human-requested agent session.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from book_context import book_root_from_env, book_id, load_registry, repo_relative

TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_OUTPUT_ROOT = TOOL_ROOT / "out" / "ai-handoff"
ALLOWED_SOURCE_PREFIX = "book/manuscript/chapters/"
RELIABILITY_STATUSES = {"reliable", "verify", "unsupported"}


class ValidationError(ValueError):
    """Raised when an export cannot safely become an edit handoff."""


def require_object(value: Any, field: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValidationError(f"{field} must be an object")
    return value


def require_string(value: Any, field: str, *, allow_empty: bool = False) -> str:
    if not isinstance(value, str) or (not allow_empty and not value.strip()):
        qualifier = "a string" if allow_empty else "a non-empty string"
        raise ValidationError(f"{field} must be {qualifier}")
    return value


def source_is_allowed(source_file: str, allowed_prefixes: tuple[str, ...] = (ALLOWED_SOURCE_PREFIX,)) -> bool:
    path = Path(source_file)
    return (
        not path.is_absolute()
        and ".." not in path.parts
        and any(source_file.startswith(prefix) for prefix in allowed_prefixes)
        and source_file.endswith(".md")
    )


def normalize_annotation(
    annotation: Any,
    index: int,
    allowed_prefixes: tuple[str, ...] = (ALLOWED_SOURCE_PREFIX,),
    repo_root: Path = REPO_ROOT,
    book_root: Path | None = None,
) -> dict[str, Any]:
    item = require_object(annotation, f"annotations[{index}]")
    comment = require_string(item.get("comment"), f"annotations[{index}].comment")
    quote = require_string(item.get("quote", ""), f"annotations[{index}].quote", allow_empty=True)
    reliability = require_object(item.get("reliability"), f"annotations[{index}].reliability")
    status = require_string(reliability.get("status"), f"annotations[{index}].reliability.status")
    if status not in RELIABILITY_STATUSES:
        raise ValidationError(
            f"annotations[{index}].reliability.status must be one of {sorted(RELIABILITY_STATUSES)}"
        )
    warnings = reliability.get("warnings", [])
    if not isinstance(warnings, list) or not all(isinstance(warning, str) for warning in warnings):
        raise ValidationError(f"annotations[{index}].reliability.warnings must be a list of strings")

    source = item.get("source")
    normalized_source: dict[str, Any] | None = None
    if source is not None:
        source = require_object(source, f"annotations[{index}].source")
        source_file = require_string(source.get("file"), f"annotations[{index}].source.file")
        if not source_is_allowed(source_file, allowed_prefixes):
            raise ValidationError(
                f"annotations[{index}].source.file must target a canonical manuscript chapter, got {source_file!r}"
            )
        source_path = repo_root / source_file
        if not source_path.is_file() and source_file.startswith(ALLOWED_SOURCE_PREFIX) and book_root is not None:
            source_path = book_root / source_file[len("book/"):]
        if not source_path.is_file():
            raise ValidationError(f"annotations[{index}].source.file does not exist: {source_file}")
        line_start = source.get("line_start")
        line_end = source.get("line_end")
        if not isinstance(line_start, int) or line_start < 1:
            raise ValidationError(f"annotations[{index}].source.line_start must be a positive integer")
        if not isinstance(line_end, int) or line_end < line_start:
            raise ValidationError(f"annotations[{index}].source.line_end must be >= line_start")
        normalized_source = {
            "file": source_file,
            "line_start": line_start,
            "line_end": line_end,
            "score": source.get("score"),
            "match_type": source.get("match_type", "single_block"),
        }

    source_context = item.get("source_context")
    if source_context is not None and not isinstance(source_context, dict):
        raise ValidationError(f"annotations[{index}].source_context must be an object or null")

    instructions = item.get("agent_instructions", {})
    if instructions is not None and not isinstance(instructions, dict):
        raise ValidationError(f"annotations[{index}].agent_instructions must be an object")

    return {
        "id": item.get("id", f"annotation-{index + 1}"),
        "created_at": item.get("created_at"),
        "quote": quote,
        "comment": comment,
        "reliability": {"status": status, "warnings": warnings},
        "source": normalized_source,
        "source_context": source_context,
        "agent_instructions": {
            "verify_before_editing": bool((instructions or {}).get("verify_before_editing", status != "reliable")),
            "warnings": (instructions or {}).get("warnings", warnings),
        },
    }


def load_export(path: Path, book_root: Path | None = None) -> dict[str, Any]:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ValidationError(f"annotation batch not found: {path}") from exc
    except json.JSONDecodeError as exc:
        raise ValidationError(f"invalid JSON in {path}: line {exc.lineno}, column {exc.colno}: {exc.msg}") from exc

    payload = require_object(payload, "export")
    if payload.get("schema_version") != 2:
        raise ValidationError("export.schema_version must be 2")
    annotations = payload.get("annotations")
    if not isinstance(annotations, list) or not annotations:
        raise ValidationError("export.annotations must be a non-empty list")
    if payload.get("annotation_count") != len(annotations):
        raise ValidationError("export.annotation_count must match the number of annotations")

    selected_prefix = (repo_relative(book_root.resolve() / "manuscript" / "chapters") + "/") if book_root else ALLOWED_SOURCE_PREFIX
    allowed_prefixes = (selected_prefix, ALLOWED_SOURCE_PREFIX) if book_root else (ALLOWED_SOURCE_PREFIX,)
    normalized = [
        normalize_annotation(annotation, index, allowed_prefixes, REPO_ROOT, book_root.resolve() if book_root else None)
        for index, annotation in enumerate(annotations)
    ]
    return {
        "schema_version": 1,
        "source_export_schema_version": 2,
        "exported_at": payload.get("exported_at"),
        "source_pdf": payload.get("source_pdf"),
        "source_map": payload.get("source_map"),
        "annotation_count": len(normalized),
        "annotations": normalized,
    }


def markdown_code_block(text: str) -> str:
    fence = "```"
    while fence in text:
        fence += "`"
    return f"{fence}\n{text}\n{fence}"


def source_context_text(context: dict[str, Any] | None) -> str:
    if not context:
        return ""
    matched = context.get("text_matched")
    return matched.strip() if isinstance(matched, str) else ""


def render_brief(batch: dict[str, Any], source_path: Path) -> str:
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    unmapped: list[dict[str, Any]] = []
    for annotation in batch["annotations"]:
        source = annotation["source"]
        if source:
            grouped[source["file"]].append(annotation)
        else:
            unmapped.append(annotation)

    lines = [
        "# PDF review annotation handoff",
        "",
        f"- **Input batch:** `{source_path}`",
        f"- **Annotations:** {batch['annotation_count']}",
        "- **Phase:** review",
        "",
        "## Agent contract",
        "",
        "This packet was prepared from one explicitly named annotation batch. Do not start research, journal a writing session, or edit files outside the source paths listed below.",
        "",
        "- Read the active book project's `project/workflows.md` and `agent/skills/review-workflow/SKILL.md` before editing.",
        "- Treat `verify` and `unsupported` annotations as requiring contextual or human verification before any change.",
        "- Apply the smallest useful corrections only to mapped canonical chapters.",
        "- After accepted edits, rebuild with `just pdf` and inspect with `just review`.",
        "- Run `just review-check` before proposing a PR.",
    ]

    for source_file in sorted(grouped):
        lines.extend(["", f"## `{source_file}`"])
        for index, annotation in enumerate(grouped[source_file], start=1):
            source = annotation["source"]
            reliability = annotation["reliability"]
            lines.extend(
                [
                    "",
                    f"### Annotation {index} — `{reliability['status']}`",
                    f"- **Range:** lines {source['line_start']}-{source['line_end']}",
                    f"- **Match:** {source.get('match_type', 'single_block')} (score: {source.get('score', 'unknown')})",
                    f"- **Comment:** {annotation['comment']}",
                ]
            )
            if annotation["quote"]:
                lines.extend(["- **Selected text:**", markdown_code_block(annotation["quote"])])
            warnings = reliability["warnings"]
            if warnings:
                lines.append("- **Warnings:**")
                lines.extend(f"  - {warning}" for warning in warnings)
            context = source_context_text(annotation["source_context"])
            if context:
                lines.extend(["- **Mapped source context:**", markdown_code_block(context)])

    if unmapped:
        lines.extend(["", "## Unmapped annotations — do not edit automatically"])
        for index, annotation in enumerate(unmapped, start=1):
            lines.extend(["", f"### Annotation {index} — `{annotation['reliability']['status']}`", f"- **Comment:** {annotation['comment']}"])
            if annotation["quote"]:
                lines.extend(["- **Selected text:**", markdown_code_block(annotation["quote"])])
            lines.append("- **Action:** identify and verify the intended source with the human before editing.")

    lines.extend(
        [
            "",
            "## Completion checklist",
            "",
            "- [ ] Every `verify` or `unsupported` annotation was inspected before editing.",
            "- [ ] Only the mapped chapter files changed.",
            "- [ ] `just pdf` rebuilt the reader PDF.",
            "- [ ] `just review` was used for visual verification.",
            "- [ ] `just review-check` passed before the PR.",
        ]
    )
    return "\n".join(lines) + "\n"


def output_directory(root: Path) -> Path:
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    candidate = root / stamp
    suffix = 2
    while candidate.exists():
        candidate = root / f"{stamp}-{suffix}"
        suffix += 1
    return candidate


def prepare_handoff(input_path: Path, output_root: Path = DEFAULT_OUTPUT_ROOT, book_root: Path | None = None) -> tuple[Path, Path]:
    batch = load_export(input_path, book_root)
    destination = output_directory(output_root)
    destination.mkdir(parents=True)
    normalized_path = destination / "annotations.normalized.json"
    brief_path = destination / "brief.md"
    normalized_path.write_text(json.dumps(batch, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    brief_path.write_text(render_brief(batch, input_path), encoding="utf-8")
    return brief_path, normalized_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Prepare an AI-ready handoff from one PDF review annotation batch.")
    parser.add_argument("batch", type=Path, help="Explicit exported review-annotations JSON file")
    parser.add_argument("--book-root", type=Path, default=None, help="Explicit book project root")
    parser.add_argument("--output-root", type=Path, default=None, help="Directory for ignored handoff packets")
    args = parser.parse_args()
    try:
        explicit_root = args.book_root or (Path(os.environ["PDF_REVIEW_BOOK_ROOT"]) if "PDF_REVIEW_BOOK_ROOT" in os.environ else None)
        book_root = book_root_from_env(str(explicit_root)) if explicit_root else None
        output_root = args.output_root.expanduser() if args.output_root else (DEFAULT_OUTPUT_ROOT / book_id(load_registry(book_root)) if book_root else DEFAULT_OUTPUT_ROOT)
        brief, normalized = prepare_handoff(args.batch.expanduser(), output_root, book_root)
    except ValidationError as exc:
        print(f"pdf-review-handoff: {exc}", file=sys.stderr)
        return 2
    print(f"Handoff brief: {brief}")
    print(f"Normalized annotations: {normalized}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
