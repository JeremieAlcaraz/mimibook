export type PageCountInput =
  | Readonly<{ valid: true; pageCount: number; error: null }>
  | Readonly<{ valid: false; pageCount: null; error: string }>;

export function parsePageCountInput(value: string, minimum: number): PageCountInput {
  const normalized = value.trim();
  if (normalized.length === 0) {
    return { valid: false, pageCount: null, error: "Entre le nombre de pages intérieures." };
  }
  if (!/^\d+$/.test(normalized)) {
    return { valid: false, pageCount: null, error: "La pagination doit être un nombre entier." };
  }

  const pageCount = Number(normalized);
  if (!Number.isSafeInteger(pageCount)) {
    return { valid: false, pageCount: null, error: "La pagination est trop grande." };
  }
  if (pageCount < minimum) {
    return {
      valid: false,
      pageCount: null,
      error: `Une couverture paperback exige au moins ${minimum} pages.`,
    };
  }
  return { valid: true, pageCount, error: null };
}
