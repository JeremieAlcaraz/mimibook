/**
 * PDF.js setup — migrated from tools/pdf-review/public/index.html (the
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

/** Matches the legacy viewer's fixed render scale (public/index.html:1614) — there is no zoom control in the source to port. */
export const PDF_RENDER_SCALE = 1.35;

export { pdfjsLib };
export type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
