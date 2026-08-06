import { useEffect, useState } from "react";
import { filesForPageText, normalize, type SourceBlock } from "../lib/sourceMap";

/**
 * Reads the rendered `.textLayer` for the given page (PdfViewer, T08) and
 * returns which source markdown file(s) it matches in `blocks`, so
 * `SourceSidebar` can highlight them live as the reader scrolls (T18).
 */
export function useVisibleSourceFiles(
  visiblePage: number | null,
  blocks: SourceBlock[],
): string[] {
  const [files, setFiles] = useState<string[]>([]);

  useEffect(() => {
    if (visiblePage === null || blocks.length === 0) {
      setFiles([]);
      return;
    }
    const textLayer = document.querySelector(`.textLayer[data-page-number="${visiblePage}"]`);
    if (!textLayer) {
      setFiles([]);
      return;
    }
    setFiles(filesForPageText(normalize(textLayer.textContent ?? ""), blocks));
  }, [visiblePage, blocks]);

  return files;
}
