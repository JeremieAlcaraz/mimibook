/**
 * PDF.js setup — migrated from apps/book-pdf-review/_legacy/index.html (the
 * legacy viewer), not from Plannotator: PDF rendering is not something
 * Plannotator has, so there is no upstream component to port here.
 *
 * The legacy viewer loads pdf.js 4.10.38 from a CDN
 * (`<script type="module">import * as pdfjsLib from
 * 'https://cdnjs.cloudflare.com/.../pdf.min.mjs'</script>`) and points
 * `GlobalWorkerOptions.workerSrc` at the matching CDN worker file. The
 * isolated webapp instead installs `pdfjs-dist@4.10.38` (pinned to the exact
 * same release the legacy viewer uses) and lets Vite bundle+serve the worker
 * so the port has no runtime CDN dependency.
 */
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerSrc;

/**
 * The legacy viewer renders at a fixed 1.35 scale (_legacy/index.html:1614) —
 * there is no zoom control in the source to port. PDF Review's own scene
 * (T-scene) instead fits the page to whatever width the main area has once
 * the side panels take their share, capped at the legacy scale so the page
 * never renders larger than the original fixed size on a wide screen. Not a
 * zoom control (no UI, no user-chosen scale) — automatic fit-to-width, the
 * same behavior Plannotator's own main scene has.
 */
export const PDF_MAX_RENDER_SCALE = 1.35;
export const PDF_MIN_RENDER_SCALE = 0.6;

export { pdfjsLib };
export type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
