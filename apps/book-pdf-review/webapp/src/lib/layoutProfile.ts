export type LayoutProfile = "book" | "work";

export const LAYOUT_PROFILE_STORAGE_KEY = "pdf-review-layout-profile-v1";

export const LAYOUT_PROFILES: Record<LayoutProfile, {
  label: string;
  shortLabel: string;
  description: string;
  pdfPath: string;
}> = {
  work: {
    label: "Travail · A4",
    shortLabel: "Travail A4",
    description: "Composition large pour la relecture et l’annotation à l’écran.",
    pdfPath: "/public/work.pdf",
  },
  book: {
    label: "Livre · Lulu Pocket",
    shortLabel: "Livre Pocket",
    description: "Composition canonique 108 × 175 mm destinée à l’impression.",
    pdfPath: "/public/book.pdf",
  },
};

export function readLayoutProfile(): LayoutProfile {
  try {
    return window.localStorage.getItem(LAYOUT_PROFILE_STORAGE_KEY) === "work" ? "work" : "book";
  } catch {
    return "book";
  }
}
