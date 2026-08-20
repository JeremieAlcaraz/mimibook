from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from build_reader_pdf import BookProject, project_path, select_profile, strip_section  # noqa: E402


class ReaderPdfTests(unittest.TestCase):
    def setUp(self) -> None:
        self.project = BookProject(
            root=Path("/tmp/example-book"),
            registry_path=Path("/tmp/build/example-book/book.registry.json"),
            registry={
                "schemaVersion": 1,
                "book": {"id": "example-book", "title": "Example", "authors": []},
                "publication": {
                    "defaultProfile": "reader-pocket",
                    "profiles": [
                        {"id": "reader-pocket", "format": "pocket", "output": "releases/v1/reader.pdf"},
                        {"id": "review-a4", "format": "a4", "output": "build/review/reader-a4.pdf"},
                    ],
                },
            },
        )

    def test_default_and_explicit_profiles_are_selected(self) -> None:
        self.assertEqual(select_profile(self.project, None)["id"], "reader-pocket")
        self.assertEqual(select_profile(self.project, "review-a4")["format"], "a4")
        self.assertEqual(
            self.project.registry["publication"]["profiles"][0]["output"],
            "releases/v1/reader.pdf",
        )
        self.assertNotEqual(
            self.project.registry["publication"]["profiles"][0]["output"],
            self.project.registry["publication"]["profiles"][1]["output"],
        )

    def test_invalid_profile_is_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "Unknown publication profile"):
            select_profile(self.project, "missing")

    def test_registry_paths_cannot_escape_book_root(self) -> None:
        with self.assertRaisesRegex(ValueError, "escapes the book root"):
            project_path(self.project, "../outside.pdf")

    def test_open_citations_section_is_removed(self) -> None:
        source = "# Chapter\n\nText.\n\n## Open Citations\n\nInternal note.\n\n## Next\n\nKept.\n"
        rendered = strip_section(source)
        self.assertNotIn("Open Citations", rendered)
        self.assertNotIn("Internal note", rendered)
        self.assertIn("## Next", rendered)
        self.assertIn("Kept.", rendered)


if __name__ == "__main__":
    unittest.main()
