export type CoverRegionId = "backCover" | "spine" | "frontCover";

export interface NormalizedFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type TextAlign = "left" | "center" | "right" | "justify";
export type ImageFit = "contain" | "cover";
export type CoverFontFamily = "serif" | "sans" | "lora" | "montserrat" | "kalam";
export type CoverFontWeight = 400 | 600 | 700;
export type CoverFontStyle = "normal" | "italic";

interface CoverElementBase {
  readonly id: string;
  readonly name: string;
  readonly role?: string;
  readonly frame: NormalizedFrame;
  readonly rotationDegrees: number;
  readonly opacity: number;
}

export interface CoverTextRun {
  readonly text: string;
  readonly fontWeight?: CoverFontWeight;
  readonly fontStyle?: CoverFontStyle;
}

export interface CoverTextElement extends CoverElementBase {
  readonly type: "text";
  readonly text: string;
  readonly runs?: readonly CoverTextRun[];
  readonly fontFamily: CoverFontFamily;
  readonly fontWeight?: CoverFontWeight;
  readonly fontStyle?: CoverFontStyle;
  readonly fontSizePoints: number;
  readonly lineHeight?: number;
  readonly letterSpacingPoints?: number;
  readonly color: string;
  readonly align: TextAlign;
}

export interface CoverImageElement extends CoverElementBase {
  readonly type: "image";
  readonly assetId: string;
  readonly fit: ImageFit;
  readonly alt: string;
  readonly focalPoint?: Readonly<{ readonly x: number; readonly y: number }>;
  /** Extends a panel background to the outer bleed edges; never across the spine seam. */
  readonly bleed?: boolean;
}

export interface CoverReservedAreaElement extends CoverElementBase {
  readonly type: "reservedArea";
}

export type CoverElement = CoverTextElement | CoverImageElement | CoverReservedAreaElement;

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
