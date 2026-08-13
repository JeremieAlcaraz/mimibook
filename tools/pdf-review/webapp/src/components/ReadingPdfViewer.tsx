import { PdfViewer, type PdfViewerProps } from "./PdfViewer";

/** Methodology D: isolated read-only viewer lifecycle. */
export function ReadingPdfViewer(props: Omit<PdfViewerProps, "annotationMode">) {
  return <PdfViewer {...props} annotationMode={false} />;
}
