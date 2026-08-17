export const VISUAL_CAPTURE_LIMITS = Object.freeze({
  maxBytes: 200_000,
  maxWidth: 900,
  maxHeight: 1_200,
});

export interface VisualRegion {
  /** Composition whose page-relative region produced this capture. */
  layout_profile?: "book" | "work";
  page: number;
  /** Coordinates normalized to the PDF page, not the browser viewport. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VisualCapture {
  region: VisualRegion;
  pageText: string;
  dataUrl: string;
  mediaType: "image/webp";
  filename: string;
  width: number;
  height: number;
  bytes: number;
}

export interface CaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function clampCaptureRect(rect: CaptureRect, pageWidth: number, pageHeight: number): CaptureRect | null {
  if (![rect.x, rect.y, rect.width, rect.height, pageWidth, pageHeight].every(Number.isFinite)) return null;
  if (pageWidth <= 0 || pageHeight <= 0) return null;
  const left = Math.max(0, Math.min(pageWidth, Math.min(rect.x, rect.x + rect.width)));
  const top = Math.max(0, Math.min(pageHeight, Math.min(rect.y, rect.y + rect.height)));
  const right = Math.max(0, Math.min(pageWidth, Math.max(rect.x, rect.x + rect.width)));
  const bottom = Math.max(0, Math.min(pageHeight, Math.max(rect.y, rect.y + rect.height)));
  const width = right - left;
  const height = bottom - top;
  return width >= 2 && height >= 2 ? { x: left, y: top, width, height } : null;
}

export function toVisualRegion(page: number, rect: CaptureRect, pageWidth: number, pageHeight: number): VisualRegion | null {
  const clamped = clampCaptureRect(rect, pageWidth, pageHeight);
  if (!clamped || !Number.isInteger(page) || page <= 0) return null;
  return {
    page,
    x: clamped.x / pageWidth,
    y: clamped.y / pageHeight,
    width: clamped.width / pageWidth,
    height: clamped.height / pageHeight,
  };
}

function dataUrlBytes(dataUrl: string): number {
  const encoded = dataUrl.split(",", 2)[1] ?? "";
  return Math.ceil((encoded.length * 3) / 4) - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
}

export function cropCanvasToWebp(
  canvas: HTMLCanvasElement,
  rect: CaptureRect,
  page: number,
  pageText = "",
): VisualCapture | null {
  const displayWidth = canvas.clientWidth || canvas.width;
  const displayHeight = canvas.clientHeight || canvas.height;
  const region = toVisualRegion(page, rect, displayWidth, displayHeight);
  if (!region) return null;

  const pixelScaleX = canvas.width / displayWidth;
  const pixelScaleY = canvas.height / displayHeight;
  const sourceX = Math.max(0, Math.floor(rect.x * pixelScaleX));
  const sourceY = Math.max(0, Math.floor(rect.y * pixelScaleY));
  const sourceWidth = Math.max(1, Math.min(canvas.width - sourceX, Math.ceil(rect.width * pixelScaleX)));
  const sourceHeight = Math.max(1, Math.min(canvas.height - sourceY, Math.ceil(rect.height * pixelScaleY)));
  const scale = Math.min(1, VISUAL_CAPTURE_LIMITS.maxWidth / sourceWidth, VISUAL_CAPTURE_LIMITS.maxHeight / sourceHeight);
  const width = Math.max(1, Math.floor(sourceWidth * scale));
  const height = Math.max(1, Math.floor(sourceHeight * scale));
  const cropCanvas = document.createElement("canvas");
  cropCanvas.width = width;
  cropCanvas.height = height;
  const context = cropCanvas.getContext("2d");
  if (!context) return null;
  context.drawImage(canvas, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, width, height);

  let dataUrl = "";
  for (const quality of [0.82, 0.68, 0.52, 0.38]) {
    dataUrl = cropCanvas.toDataURL("image/webp", quality);
    if (dataUrl.startsWith("data:image/webp;base64,") && dataUrlBytes(dataUrl) <= VISUAL_CAPTURE_LIMITS.maxBytes) break;
  }
  if (!dataUrl.startsWith("data:image/webp;base64,")) return null;
  const bytes = dataUrlBytes(dataUrl);
  if (bytes <= 0 || bytes > VISUAL_CAPTURE_LIMITS.maxBytes) return null;
  return {
    region,
    pageText: pageText.replace(/\s+/g, " ").trim().slice(0, 6000),
    dataUrl,
    mediaType: "image/webp",
    filename: `pdf-review-page-${page}.webp`,
    width,
    height,
    bytes,
  };
}
