from __future__ import annotations

import runpy
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


class ReaderProfileContractTests(unittest.TestCase):
    def test_book_remains_canonical_default_and_profiles_are_real_compositions(self) -> None:
        namespace = runpy.run_path(str(ROOT / "scripts" / "build_reader_pdf.py"), run_name="reader_profiles")
        profiles = namespace["PROFILES"]

        self.assertEqual(set(profiles), {"pocket", "a4"})
        self.assertIn("width: 108mm", profiles["pocket"].page)
        self.assertIn("height: 175mm", profiles["pocket"].page)
        self.assertIn('paper: "a4"', profiles["a4"].page)
        self.assertEqual(profiles["pocket"].body_size, "10.25pt")
        self.assertEqual(profiles["a4"].body_size, "11.5pt")

    def test_pocket_margin_contract_matches_its_source_backed_documentation(self) -> None:
        namespace = runpy.run_path(str(ROOT / "scripts" / "build_reader_pdf.py"), run_name="reader_profiles")
        inside = namespace["POCKET_INSIDE_MARGIN_MM"]
        outside = namespace["POCKET_OUTSIDE_MARGIN_MM"]
        profile = namespace["PROFILES"]["pocket"]
        documentation = (ROOT / "books" / "le-monde-va-vite-pas-nous" / "publication" / "lulu-pocket-interior.md").read_text(encoding="utf-8")

        self.assertEqual((inside, outside), (25, 13))
        self.assertIn(f"inside: {inside}mm", profile.page)
        self.assertIn(f"outside: {outside}mm", profile.page)
        self.assertIn(f"`inside: {inside}mm`", documentation)
        self.assertIn(f"`outside: {outside}mm`", documentation)
        for page_band in ("Moins de 60", "61 à 150", "151 à 400", "401 à 600", "Plus de 600"):
            self.assertIn(page_band, documentation)
        self.assertIn("sans bleed", documentation)
        self.assertIn("full bleed", documentation)
        self.assertIn("https://help.lulu.com/en/support/solutions/articles/64000255590", documentation)

        publication_readme = (ROOT / "books" / "le-monde-va-vite-pas-nous" / "publication" / "README.md").read_text(encoding="utf-8")
        viewer_readme = (ROOT / "apps" / "book-pdf-review" / "README.md").read_text(encoding="utf-8")
        self.assertIn("lulu-pocket-interior.md", publication_readme)
        self.assertIn("books/le-monde-va-vite-pas-nous/publication/lulu-pocket-interior.md", viewer_readme)

    def test_reader_template_exposes_every_profile_token(self) -> None:
        template = (ROOT / "books" / "le-monde-va-vite-pas-nous" / "publication" / "reader.typ").read_text(encoding="utf-8")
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
