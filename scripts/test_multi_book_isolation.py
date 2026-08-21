#!/usr/bin/env python3
"""End-to-end proof that the real book and a second fixture stay isolated."""
from __future__ import annotations

import importlib.util
import json
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REAL_BOOK = ROOT / "books" / "le-monde-va-vite-pas-nous"
SECOND_BOOK = ROOT / "tests" / "fixtures" / "books" / "second-book"
CLI = ROOT / "packages" / "book-project" / "dist" / "src" / "cli.js"


def run(*command: str) -> None:
    subprocess.run(command, cwd=ROOT, check=True, text=True)


def compile_registry(book: Path) -> dict:
    run("node", str(CLI), "compile", "--book-root", str(book), "--output-root", "build")
    # Resolve the registry deterministically from book.yaml's id without a YAML dependency.
    book_id = next(line.split(":", 1)[1].strip() for line in (book / "book.yaml").read_text(encoding="utf-8").splitlines() if line.startswith("id:"))
    path = ROOT / "build" / book_id / "book.registry.json"
    return json.loads(path.read_text(encoding="utf-8"))


def load_review_context():
    path = ROOT / "apps" / "book-pdf-review" / "scripts" / "book_context.py"
    spec = importlib.util.spec_from_file_location("book_context", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main() -> None:
    real = compile_registry(REAL_BOOK)
    second = compile_registry(SECOND_BOOK)
    assert real["book"]["id"] != second["book"]["id"]
    assert real["sourceFingerprint"]["sha256"] != second["sourceFingerprint"]["sha256"]

    real_panels = {panel["id"] for panel in real["cover"]["panels"]}
    second_panels = {panel["id"] for panel in second["cover"]["panels"]}
    assert real_panels == {"front", "spine", "back"}
    assert second_panels == {"front", "spine", "back", "insideFront", "insideBack"}
    assert second["cover"]["panels"][0]["markdown"]["content"].startswith("# Second fixture")

    review = load_review_context()
    real_root = review.book_root_from_env(str(REAL_BOOK))
    second_root = review.book_root_from_env(str(SECOND_BOOK))
    assert review.book_id(real) != review.book_id(second)
    assert review.public_root(real_root and real) != review.public_root(second_root and second)

    with tempfile.TemporaryDirectory(prefix="book-factory-t12-") as temp:
        output = Path(temp)
        run("python3", "scripts/build_reader_pdf.py", "--book-root", str(REAL_BOOK), "--output", str(output / "real.pdf"))
        run("python3", "scripts/build_reader_pdf.py", "--book-root", str(SECOND_BOOK), "--output", str(output / "second.pdf"))
        run("python3", str(ROOT / "apps/book-pdf-review/scripts/build_blocks.py"), "--book-root", str(REAL_BOOK), "--pdf", str(output / "real.pdf"), "--output", str(output / "real-source-map.json"))
        run("python3", str(ROOT / "apps/book-pdf-review/scripts/build_blocks.py"), "--book-root", str(SECOND_BOOK), "--pdf", str(output / "second.pdf"), "--output", str(output / "second-source-map.json"))
        assert (output / "real.pdf").stat().st_size > 0
        assert (output / "second.pdf").stat().st_size > 0
        page_counts = {}
        for name in ("real.pdf", "second.pdf"):
            info = subprocess.run(["pdfinfo", str(output / name)], check=True, capture_output=True, text=True).stdout
            page_counts[name] = int(next(line.split(":", 1)[1] for line in info.splitlines() if line.startswith("Pages:")))
        assert page_counts == {"real.pdf": 204, "second.pdf": 33}
        assert (output / "real-source-map.json").read_bytes() != (output / "second-source-map.json").read_bytes()
        real_map = json.loads((output / "real-source-map.json").read_text(encoding="utf-8"))
        second_map = json.loads((output / "second-source-map.json").read_text(encoding="utf-8"))
        assert all(anchor["page_start"] is not None for anchor in real_map["file_anchors"])
        second_starts = [anchor["page_start"] for anchor in second_map["file_anchors"]]
        assert second_starts[0] == 1
        assert all(start is not None for start in second_starts)
        assert second_starts == sorted(second_starts)

    print("PASS multi-book isolation: registries, five-face cover, PDFs, source maps and review namespaces are distinct")


if __name__ == "__main__":
    main()
