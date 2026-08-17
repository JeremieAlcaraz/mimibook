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
  readonly trimHeightIn: number;
  readonly bleedIn: number;
  readonly safetyMarginIn: number;
  readonly spineTextInsetIn: number;
  readonly spinePageDivisor: number;
  readonly spineBaseIn: number;
}

export const LULU_POCKETBOOK_PAPERBACK_PROFILE: LayoutProfile = Object.freeze({
  id: LULU_POCKETBOOK_PAPERBACK_PROFILE_ID,
  ruleVersion: "lulu-book-creation-guide-2026-01",
  source: "https://assets.lulu.com/media/guides/en/lulu-book-creation-guide.pdf",
  binding: "paperback",
  minimumPageCount: 32,
  spineTextMinimumExclusivePageCount: 80,
  trimWidthIn: 4.25,
  trimHeightIn: 6.875,
  bleedIn: 0.125,
  safetyMarginIn: 0.5,
  spineTextInsetIn: 0.125,
  spinePageDivisor: 444,
  spineBaseIn: 0.06,
});

export function getLayoutProfile(profileId: string): LayoutProfile {
  if (profileId === LULU_POCKETBOOK_PAPERBACK_PROFILE_ID) {
    return LULU_POCKETBOOK_PAPERBACK_PROFILE;
  }
  throw new RangeError(`Unsupported cover layout profile: ${profileId}`);
}
