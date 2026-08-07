/** Reads a rendered page's selectable text — same DOM contract `PdfViewer` (T08),
 * `useVisibleSourceFiles` (T18), and `exportSchemaV2`/`visibleContext` (T10/T12)
 * all rely on (`.textLayer[data-page-number]`). */
export function pageText(pageNumber: number): string {
  const layer = document.querySelector(`.textLayer[data-page-number="${pageNumber}"]`);
  if (!layer) return "";
  return [...layer.querySelectorAll("span")]
    .map((span) => span.textContent ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}
