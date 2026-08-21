#!/usr/bin/env python3
"""Contract for book-scoped PDF Review runtime cleanup."""
from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "clean_runtime.py"
SPEC = importlib.util.spec_from_file_location("pdf_review_clean_runtime", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"Could not load {SCRIPT}")
clean_runtime = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(clean_runtime)


class CleanRuntimeTest(unittest.TestCase):
    def test_targets_only_the_selected_book_namespace(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            tool_root = Path(directory)
            selected = tool_root / "public" / "selected-book"
            other = tool_root / "public" / "other-book"
            selected.mkdir(parents=True)
            other.mkdir(parents=True)
            with mock.patch.object(clean_runtime, "TOOL_ROOT", tool_root), mock.patch.object(
                clean_runtime, "load_registry", return_value={"book": {"id": "selected-book"}}
            ):
                self.assertEqual(
                    clean_runtime.targets(Path("/book")),
                    [
                        tool_root / "public" / "selected-book",
                        tool_root / "data" / "selected-book",
                        tool_root / "out" / "ai-handoff" / "selected-book",
                    ],
                )
            self.assertTrue(selected.exists())
            self.assertTrue(other.exists())


if __name__ == "__main__":
    unittest.main()
