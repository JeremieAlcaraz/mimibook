import type { NormalizedFrame } from "../project/coverElements";

export const LULU_POCKETBOOK_PAPERBACK_PROFILE_ID = "lulu-pocketbook-paperback" as const;

export type LayoutProfileId = typeof LULU_POCKETBOOK_PAPERBACK_PROFILE_ID;

export interface LayoutProfile {
  readonly id: LayoutProfileId;
  readonly ruleVersion: string;
  readonly source: string;
  readonly binding: "paperback";
  readonly minimumPageCount: number;
  readonly spineTextMinimumExclusivePageCount: number;
  readonly trimWidthIn: number;
  /** Published interior Pocketbook height; retained for explicit preflight comparisons. */
  readonly interiorTrimHeightIn: number;
  /** Cover trim height measured from the personalized Lulu template MediaBox. */
  readonly coverTrimHeightIn: number;
  readonly bleedIn: number;
  readonly safetyMarginIn: number;
  readonly spineTextInsetIn: number;
  readonly spinePageDivisor: number;
  readonly spineBaseIn: number;
  readonly isbnBarcode: Readonly<{
    readonly source: string;
    readonly symbol: Readonly<{
      readonly widthIn: number;
      readonly heightIn: number;
      readonly minimumTrimEdgeInsetIn: number;
    }>;
    readonly clearance: Readonly<{
      readonly widthIn: number;
      readonly heightIn: number;
      readonly spineInsetFromTrimIn: number;
      readonly bottomInsetFromBleedEdgeIn: number;
    }>;
  }>;
}

export const LULU_POCKETBOOK_PAPERBACK_PROFILE: LayoutProfile = Object.freeze({
  id: LULU_POCKETBOOK_PAPERBACK_PROFILE_ID,
  ruleVersion: "lulu-personalized-template-2026-08",
  source: "https://www.lulu.com/pricing",
  binding: "paperback",
  minimumPageCount: 32,
  spineTextMinimumExclusivePageCount: 80,
  trimWidthIn: 4.25,
  interiorTrimHeightIn: 6.875,
  coverTrimHeightIn: 6.87,
  bleedIn: 0.125,
  safetyMarginIn: 0.5,
  spineTextInsetIn: 0.125,
  spinePageDivisor: 444,
  spineBaseIn: 0.06,
  isbnBarcode: Object.freeze({
    source: "https://help.lulu.com/en/support/solutions/articles/64000255462",
    symbol: Object.freeze({
      widthIn: 2,
      heightIn: 1.2,
      minimumTrimEdgeInsetIn: 0.25,
    }),
    clearance: Object.freeze({
      widthIn: 3.622,
      heightIn: 1.26,
      spineInsetFromTrimIn: 0.5,
      bottomInsetFromBleedEdgeIn: 0.5,
    }),
  }),
});

export function isbnBarcodeClearanceFrame(profileId: string): NormalizedFrame {
  const profile = getLayoutProfile(profileId);
  const clearance = profile.isbnBarcode.clearance;
  const bottomInsetFromTrim = clearance.bottomInsetFromBleedEdgeIn - profile.bleedIn;
  const xIn = profile.trimWidthIn - clearance.spineInsetFromTrimIn - clearance.widthIn;
  const yIn = profile.coverTrimHeightIn - bottomInsetFromTrim - clearance.heightIn;
  if (xIn < 0 || yIn < 0 || bottomInsetFromTrim < 0) {
    throw new RangeError(`ISBN barcode clearance does not fit cover profile: ${profileId}`);
  }
  return {
    x: xIn / profile.trimWidthIn,
    y: yIn / profile.coverTrimHeightIn,
    width: clearance.widthIn / profile.trimWidthIn,
    height: clearance.heightIn / profile.coverTrimHeightIn,
  };
}

export function getLayoutProfile(profileId: string): LayoutProfile {
  if (profileId === LULU_POCKETBOOK_PAPERBACK_PROFILE_ID) {
    return LULU_POCKETBOOK_PAPERBACK_PROFILE;
  }
  throw new RangeError(`Unsupported cover layout profile: ${profileId}`);
}
