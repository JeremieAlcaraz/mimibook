export type CoverRegionId = "backCover" | "spine" | "frontCover";

export interface NormalizedFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type TextAlign = "left" | "center" | "right";
export type ImageFit = "contain" | "cover";

interface CoverElementBase {
  readonly id: string;
  readonly name: string;
  readonly frame: NormalizedFrame;
  readonly rotationDegrees: number;
  readonly opacity: number;
}

export interface CoverTextElement extends CoverElementBase {
  readonly type: "text";
  readonly text: string;
  readonly fontFamily: "serif" | "sans";
  readonly fontSizePoints: number;
  readonly color: string;
  readonly align: TextAlign;
}

export interface CoverImageElement extends CoverElementBase {
  readonly type: "image";
  readonly assetId: string;
  readonly fit: ImageFit;
  readonly alt: string;
}

export type CoverElement = CoverTextElement | CoverImageElement;

export interface EmbeddedCoverAsset {
  readonly id: string;
  readonly fileName: string;
  readonly mediaType: "image/png" | "image/jpeg" | "image/webp";
  readonly sha256: string;
  readonly dataUrl: string;
}

export type CoverContent = Readonly<Record<CoverRegionId, readonly CoverElement[]>>;

export const DEFAULT_ELEMENT_FRAME: NormalizedFrame = Object.freeze({
  x: 0.2,
  y: 0.2,
  width: 0.6,
  height: 0.18,
});
