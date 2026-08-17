import { getLayoutProfile, type LayoutProfileId } from "./layoutProfile";

const MILLIMETERS_PER_INCH = 25.4;
const PDF_POINTS_PER_INCH = 72;

export interface Measurement {
  readonly inches: number;
  readonly millimeters: number;
  readonly points: number;
}

export interface Size {
  readonly width: Measurement;
  readonly height: Measurement;
}

export interface Rectangle extends Size {
  readonly x: Measurement;
  readonly y: Measurement;
}

export interface CoverGuides {
  readonly x: {
    readonly pdfLeft: Measurement;
    readonly backTrimLeft: Measurement;
    readonly backSpineBoundary: Measurement;
    readonly spineFrontBoundary: Measurement;
    readonly frontTrimRight: Measurement;
    readonly pdfRight: Measurement;
  };
  readonly y: {
    readonly pdfTop: Measurement;
    readonly trimTop: Measurement;
    readonly trimBottom: Measurement;
    readonly pdfBottom: Measurement;
  };
}

export interface SpineTextGeometry {
  /** Lulu's independent page-count recommendation: no spine text at 80 pages or fewer. */
  readonly pageCountEligible: boolean;
  /** True only when the page-count rule and both horizontal insets can be satisfied. */
  readonly allowed: boolean;
  readonly reason: "allowed" | "page-count" | "insufficient-width";
  readonly minimumHorizontalInset: Measurement;
  readonly safeArea: Rectangle | null;
}

export interface CoverGeometry {
  readonly profile: LayoutProfileId;
  readonly ruleVersion: string;
  readonly pageCount: number;
  readonly trim: Size;
  readonly spineWidth: Measurement;
  readonly canvas: Size;
  readonly bleed: {
    readonly top: Measurement;
    readonly right: Measurement;
    readonly bottom: Measurement;
    readonly left: Measurement;
  };
  readonly regions: {
    readonly backCover: Rectangle;
    readonly spine: Rectangle;
    readonly frontCover: Rectangle;
  };
  readonly safeAreas: {
    readonly backCover: Rectangle;
    readonly frontCover: Rectangle;
  };
  readonly spineText: SpineTextGeometry;
  readonly guides: CoverGuides;
}

function measurement(inches: number): Measurement {
  return {
    inches,
    millimeters: inches * MILLIMETERS_PER_INCH,
    points: inches * PDF_POINTS_PER_INCH,
  };
}

function rectangle(x: number, y: number, width: number, height: number): Rectangle {
  return {
    x: measurement(x),
    y: measurement(y),
    width: measurement(width),
    height: measurement(height),
  };
}

function assertPageCount(pageCount: number, minimum: number): void {
  if (!Number.isSafeInteger(pageCount)) {
    throw new TypeError("pageCount must be a safe integer");
  }
  if (pageCount < minimum) {
    throw new RangeError(`pageCount must be at least ${minimum} for a paperback cover`);
  }
}

/**
 * Compute the physical cover spread from audited Lulu rules.
 *
 * Inches are canonical. Millimeters and PDF points are derived from the same
 * unrounded inch values so callers never need to reconstruct geometry from
 * Lulu's rounded metric display dimensions.
 */
export function computeCoverGeometry(profileId: LayoutProfileId | string, pageCount: number): CoverGeometry {
  const profile = getLayoutProfile(profileId);
  assertPageCount(pageCount, profile.minimumPageCount);

  const trimWidth = profile.trimWidthIn;
  const trimHeight = profile.coverTrimHeightIn;
  const bleed = profile.bleedIn;
  const spineWidth = pageCount / profile.spinePageDivisor + profile.spineBaseIn;
  const canvasWidth = 2 * bleed + 2 * trimWidth + spineWidth;
  const canvasHeight = 2 * bleed + trimHeight;

  const backTrimLeft = bleed;
  const backSpineBoundary = backTrimLeft + trimWidth;
  const spineFrontBoundary = backSpineBoundary + spineWidth;
  const frontTrimRight = spineFrontBoundary + trimWidth;
  const trimTop = bleed;
  const trimBottom = bleed + trimHeight;

  const safety = profile.safetyMarginIn;
  const safeWidth = trimWidth - 2 * safety;
  const safeHeight = trimHeight - 2 * safety;
  const spineTextWidth = spineWidth - 2 * profile.spineTextInsetIn;
  const pageCountEligible = pageCount > profile.spineTextMinimumExclusivePageCount;
  const spineTextFits = spineTextWidth > 0;
  const spineTextAllowed = pageCountEligible && spineTextFits;

  return {
    profile: profile.id,
    ruleVersion: profile.ruleVersion,
    pageCount,
    trim: {
      width: measurement(trimWidth),
      height: measurement(trimHeight),
    },
    spineWidth: measurement(spineWidth),
    canvas: {
      width: measurement(canvasWidth),
      height: measurement(canvasHeight),
    },
    bleed: {
      top: measurement(bleed),
      right: measurement(bleed),
      bottom: measurement(bleed),
      left: measurement(bleed),
    },
    regions: {
      backCover: rectangle(backTrimLeft, trimTop, trimWidth, trimHeight),
      spine: rectangle(backSpineBoundary, trimTop, spineWidth, trimHeight),
      frontCover: rectangle(spineFrontBoundary, trimTop, trimWidth, trimHeight),
    },
    safeAreas: {
      backCover: rectangle(backTrimLeft + safety, trimTop + safety, safeWidth, safeHeight),
      frontCover: rectangle(spineFrontBoundary + safety, trimTop + safety, safeWidth, safeHeight),
    },
    spineText: {
      pageCountEligible,
      allowed: spineTextAllowed,
      reason: !pageCountEligible ? "page-count" : spineTextFits ? "allowed" : "insufficient-width",
      minimumHorizontalInset: measurement(profile.spineTextInsetIn),
      safeArea: spineTextAllowed
        ? rectangle(
            backSpineBoundary + profile.spineTextInsetIn,
            trimTop + safety,
            spineTextWidth,
            safeHeight,
          )
        : null,
    },
    guides: {
      x: {
        pdfLeft: measurement(0),
        backTrimLeft: measurement(backTrimLeft),
        backSpineBoundary: measurement(backSpineBoundary),
        spineFrontBoundary: measurement(spineFrontBoundary),
        frontTrimRight: measurement(frontTrimRight),
        pdfRight: measurement(canvasWidth),
      },
      y: {
        pdfTop: measurement(0),
        trimTop: measurement(trimTop),
        trimBottom: measurement(trimBottom),
        pdfBottom: measurement(canvasHeight),
      },
    },
  };
}
