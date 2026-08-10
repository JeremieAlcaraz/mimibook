#!/usr/bin/env python3
"""Create and remove a disposable PDF Review manual-validation lab."""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_LAB = Path("/tmp/book-generator-pdf-review-lab")
MARKER = ".pdf-review-manual-validation-lab"


def run(*args: str, cwd: Path | None = None) -> str:
    return subprocess.run(args, cwd=cwd, check=True, text=True, capture_output=True).stdout.strip()


def manifest_path(lab: Path) -> Path:
    return lab / "qa" / "manual-validation" / "lab-manifest.json"


def prepare(lab: Path, force: bool) -> None:
    if lab.exists():
        if not force:
            raise SystemExit(f"Lab already exists: {lab} (use clean first or --force).")
        clean(lab)

    status = run("git", "status", "--porcelain", cwd=REPO_ROOT)
    if status:
        raise SystemExit("Refusing to snapshot a dirty repository; commit or stash changes first.")

    print(f"Cloning {REPO_ROOT} -> {lab}")
    run("git", "clone", "--local", "--no-hardlinks", str(REPO_ROOT), str(lab))
    (lab / MARKER).write_text("Disposable PDF Review manual-validation lab. Safe to remove.\n", encoding="utf-8")

    # Reuse installed dependencies without copying them into the disposable clone.
    for relative in ("tools/pdf-review/webapp/node_modules", "tools/pdf-review/chat/node_modules"):
        destination = lab / relative
        source = REPO_ROOT / relative
        if source.exists() and not destination.exists():
            destination.symlink_to(source, target_is_directory=True)

    exclude = lab / ".git" / "info" / "exclude"
    exclude.parent.mkdir(parents=True, exist_ok=True)
    existing_excludes = exclude.read_text(encoding="utf-8") if exclude.exists() else ""
    exclude.write_text(existing_excludes + "\n# PDF Review manual-validation lab\n" + f"/{MARKER}\n/qa/manual-validation/lab-manifest.json\n/tools/pdf-review/webapp/node_modules\n/tools/pdf-review/chat/node_modules\n", encoding="utf-8")

    qa_dir = lab / "qa" / "manual-validation"
    qa_dir.mkdir(parents=True, exist_ok=True)
    manifest = {
        "kind": "pdf-review-manual-validation-lab",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "source_repository": str(REPO_ROOT),
        "source_commit": run("git", "rev-parse", "HEAD", cwd=REPO_ROOT),
        "lab_path": str(lab),
        "representative_cases": [
            "text highlight: single word and multi-line quote",
            "visual capture: margin/table/image/whitespace",
            "rebuild: agent-resolved versus human-verified",
        ],
        "canonical_manuscript_mutated": False,
    }
    manifest_path(lab).write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, indent=2))
    print("\nNext steps:")
    print(f"  cd {lab}")
    print("  just pdf-review")


def clean(lab: Path) -> None:
    if not lab.exists():
        print(f"Nothing to clean: {lab}")
        return
    if not (lab / MARKER).is_file() or not manifest_path(lab).is_file():
        raise SystemExit(f"Refusing to remove a directory without the lab marker: {lab}")
    shutil.rmtree(lab)
    print(f"Removed disposable lab: {lab}")


def status(lab: Path) -> None:
    if not manifest_path(lab).is_file():
        raise SystemExit(f"No manual-validation lab found at {lab}")
    print(manifest_path(lab).read_text(encoding="utf-8"), end="")
    print("Git status:")
    print(run("git", "status", "--short", cwd=lab) or "clean")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("prepare", "status", "clean"))
    parser.add_argument("--lab", type=Path, default=DEFAULT_LAB)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    if args.command == "prepare":
        prepare(args.lab, args.force)
    elif args.command == "status":
        status(args.lab)
    else:
        clean(args.lab)


if __name__ == "__main__":
    main()
