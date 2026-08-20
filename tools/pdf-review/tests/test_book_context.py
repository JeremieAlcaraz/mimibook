from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "book_context.py"
SPEC = importlib.util.spec_from_file_location("pdf_review_book_context", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"Could not load {SCRIPT}")
book_context = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(book_context)


class BookContextTests(unittest.TestCase):
    def test_runtime_namespace_is_book_specific(self) -> None:
        current = {"book": {"id": "le-monde-va-vite-pas-nous"}}
        fixture = {"book": {"id": "minimal-book"}}
        self.assertEqual(book_context.book_id(current), "le-monde-va-vite-pas-nous")
        self.assertEqual(book_context.book_id(fixture), "minimal-book")
        self.assertNotEqual(book_context.public_root(current), book_context.public_root(fixture))


if __name__ == "__main__":
    unittest.main()
