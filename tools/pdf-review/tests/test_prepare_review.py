#!/usr/bin/env python3
"""Contracts for selecting the PDF Review document source."""
from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "prepare_review.py"
SPEC = importlib.util.spec_from_file_location("pdf_review_prepare", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"Could not load {SCRIPT}")
prepare_review = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(prepare_review)


class PrepareReviewTest(unittest.TestCase):
    def test_default_builds_the_selected_book(self) -> None:
        book_root = Path(__file__).resolve().parents[3] / "books" / "le-monde-va-vite-pas-nous"
        registry = {"book": {"id": "le-monde-va-vite-pas-nous"}}
        expected = {"status": "ok", "mode": "isolated-dual-reader-build"}
        with (
            mock.patch.object(prepare_review, "load_registry", return_value=registry),
            mock.patch.object(prepare_review, "public_root", return_value=Path("/tmp/review-public")),
            mock.patch.object(prepare_review, "build_canonical", return_value=expected) as build,
        ):
            self.assertEqual(prepare_review.prepare(book_root=book_root), expected)
        build.assert_called_once_with(book_root)

    def test_explicit_pdf_is_the_only_copy_mode(self) -> None:
        with tempfile.TemporaryDirectory(prefix="pdf-review-explicit-") as directory:
            root = Path(directory)
            book_root = root / "book"
            book_root.mkdir()
            source = root / "release.pdf"
            public = root / "public"
            output = public / "book.pdf"
            work_output = public / "work.pdf"
            source.write_bytes(b"explicit release")
            public.mkdir(parents=True)
            work_output.write_bytes(b"stale work composition")
            registry = {"book": {"id": "fixture"}}
            with (
                mock.patch.object(prepare_review, "load_registry", return_value=registry),
                mock.patch.object(prepare_review, "public_root", return_value=public),
                mock.patch.object(prepare_review, "run_build_blocks", return_value="map ok"),
            ):
                result = prepare_review.prepare(source, book_root=book_root)
            self.assertEqual(result["mode"], "explicit-pdf")
            self.assertEqual(output.read_bytes(), b"explicit release")
            self.assertFalse(work_output.exists())


if __name__ == "__main__":
    unittest.main()
