from __future__ import annotations

import runpy
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


class ReaderProfileContractTests(unittest.TestCase):
    def test_book_remains_canonical_default_and_profiles_are_real_compositions(self) -> None:
        namespace = runpy.run_path(str(ROOT / "scripts" / "build_reader_pdf.py"), run_name="reader_profiles")
        profiles = namespace["PROFILES"]

        self.assertEqual(set(profiles), {"book", "work"})
        self.assertIn("width: 108mm", profiles["book"].page)
        self.assertIn("height: 175mm", profiles["book"].page)
        self.assertIn('paper: "a4"', profiles["work"].page)
        self.assertEqual(profiles["book"].body_size, "10.25pt")
        self.assertEqual(profiles["work"].body_size, "11.5pt")

    def test_reader_template_exposes_every_profile_token(self) -> None:
        template = (ROOT / "book" / "publication" / "reader.typ").read_text(encoding="utf-8")
        for token in (
            "%%PAGE_CONFIG%%",
            "%%BODY_SIZE%%",
            "%%PARAGRAPH_CONFIG%%",
            "%%HEADING_LEADING%%",
            "%%HEADING_SIZE%%",
        ):
            self.assertIn(token, template)


if __name__ == "__main__":
    unittest.main()
