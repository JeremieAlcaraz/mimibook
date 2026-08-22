#!/usr/bin/env python3
"""Create the ignored browser context consumed by the Book Cover dev workspace."""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def book_id(book_root: Path) -> str:
    for line in (book_root / "book.yaml").read_text(encoding="utf-8").splitlines():
        if line.startswith("id:"):
            return line.split(":", 1)[1].strip()
    raise ValueError(f"Missing id in {book_root / 'book.yaml'}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--book-root", type=Path, required=True)
    parser.add_argument("--pdf", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=ROOT / "apps/book-cover/public/book-context.json")
    args = parser.parse_args()

    book_root = args.book_root.expanduser().resolve()
    pdf = args.pdf.expanduser().resolve()
    registry_path = ROOT / "build" / book_id(book_root) / "book.registry.json"
    registry = json.loads(registry_path.read_text(encoding="utf-8"))
    pdf_bytes = pdf.read_bytes()
    pdfinfo = subprocess.run(["pdfinfo", str(pdf)], check=True, capture_output=True, text=True).stdout
    match = re.search(r"^Pages:\s+(\d+)$", pdfinfo, re.MULTILINE)
    if not match:
        raise RuntimeError(f"pdfinfo did not report a page count for {pdf}")
    pages = int(match.group(1))

    assets: dict[str, str] = {}
    for asset in registry["cover"]["assets"]:
        path = (book_root / asset["path"]).resolve()
        path.relative_to(book_root)
        assets[asset["path"]] = base64.b64encode(path.read_bytes()).decode("ascii")

    registry_bytes = registry_path.read_bytes()
    composite_path = registry_path.parent / "cover" / "back-composite.png"
    composite_manifest_path = registry_path.parent / "cover" / "back-composite.manifest.json"
    back_composite = None
    if composite_path.is_file() and composite_manifest_path.is_file():
        manifest = json.loads(composite_manifest_path.read_text(encoding="utf-8"))
        back_composite = {
            "data": base64.b64encode(composite_path.read_bytes()).decode("ascii"),
            "manifest": manifest,
            "current": manifest.get("sources", {}).get("registrySha256") == hashlib.sha256(registry_bytes).hexdigest(),
        }

    payload = {
        "registry": registry,
        "interiorFingerprint": {
            "algorithm": "sha256",
            "sha256": hashlib.sha256(pdf_bytes).hexdigest(),
            "byteSize": len(pdf_bytes),
            "pageCount": pages,
        },
        "assets": assets,
        **({"backComposite": back_composite} if back_composite else {}),
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(args.output)


if __name__ == "__main__":
    main()
