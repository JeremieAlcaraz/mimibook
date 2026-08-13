import { PdfViewer, type PdfViewerProps } from "./PdfViewer";

/** Methodology D: isolated selectable annotation viewer lifecycle. */
export function AnnotationPdfViewer(props: Omit<PdfViewerProps, "annotationMode">) {
  return <PdfViewer {...props} annotationMode />;
}
