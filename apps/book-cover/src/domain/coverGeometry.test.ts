import { describe, expect, it } from "vitest";

import { computeCoverGeometry } from "./coverGeometry";
import { isbnBarcodeClearanceFrame, LULU_POCKETBOOK_PAPERBACK_PROFILE_ID } from "./layoutProfile";

const PROFILE = LULU_POCKETBOOK_PAPERBACK_PROFILE_ID;

function geometry(pageCount: number) {
  return computeCoverGeometry(PROFILE, pageCount);
}

describe("computeCoverGeometry", () => {
  it("accepts Lulu's 32-page paperback minimum", () => {
    expect(geometry(32).pageCount).toBe(32);
  });

  it.each([0, -1, 31])("rejects page count %s below the paperback minimum", (pageCount) => {
    expect(() => geometry(pageCount)).toThrow(RangeError);
  });

  it.each([32.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects non-integer page count %s", (pageCount) => {
    expect(() => geometry(pageCount)).toThrow(TypeError);
  });

  it("rejects unsupported profiles explicitly", () => {
    expect(() => computeCoverGeometry("unknown-profile", 204)).toThrow(
      "Unsupported cover layout profile: unknown-profile",
    );
  });

  it("matches the audited personalized 204-page template without early horizontal rounding", () => {
    const result = geometry(204);
    const expectedSpine = 204 / 444 + 0.06;

    expect(result.spineWidth.inches).toBe(expectedSpine);
    expect(result.spineWidth.millimeters).toBe(expectedSpine * 25.4);
    expect(result.spineWidth.points).toBe(expectedSpine * 72);
    expect(result.canvas.width.inches).toBe(2 * 0.125 + 2 * 4.25 + expectedSpine);
    expect(result.canvas.height.inches).toBe(7.12);
    expect(result.canvas.width.millimeters).toBeCloseTo(235.44427027027027, 12);
    expect(result.canvas.height.points).toBe(512.64);
    expect(result.canvas.height.millimeters).toBeCloseTo(180.848, 12);
  });

  it.each([160, 204, 240])("derives every horizontal boundary for %s pages", (pageCount) => {
    const result = geometry(pageCount);
    const { x } = result.guides;

    expect(x.pdfLeft.inches).toBe(0);
    expect(x.backTrimLeft.inches).toBe(0.125);
    expect(x.backSpineBoundary.inches).toBe(0.125 + 4.25);
    expect(x.spineFrontBoundary.inches).toBe(x.backSpineBoundary.inches + result.spineWidth.inches);
    expect(x.frontTrimRight.inches).toBe(x.spineFrontBoundary.inches + 4.25);
    expect(x.pdfRight.inches).toBeCloseTo(x.frontTrimRight.inches + 0.125, 14);
    expect(x.pdfRight.inches).toBe(result.canvas.width.inches);
  });

  it("positions back, spine, and front regions without overlap", () => {
    const result = geometry(204);
    const { backCover, spine, frontCover } = result.regions;

    expect(backCover.x.inches + backCover.width.inches).toBe(spine.x.inches);
    expect(spine.x.inches + spine.width.inches).toBe(frontCover.x.inches);
    expect(frontCover.x.inches + frontCover.width.inches).toBe(result.guides.x.frontTrimRight.inches);
    expect([backCover.height.inches, spine.height.inches, frontCover.height.inches]).toEqual([
      6.87,
      6.87,
      6.87,
    ]);
  });

  it.each([32, 80, 160, 204, 240])("keeps the Lulu ISBN clearance physically invariant at %s pages", (pageCount) => {
    const frame = isbnBarcodeClearanceFrame(PROFILE);
    const result = geometry(pageCount);

    expect(frame.width * result.regions.backCover.width.inches).toBeCloseTo(3.622, 12);
    expect(frame.height * result.regions.backCover.height.inches).toBeCloseTo(1.26, 12);
    expect((1 - frame.y - frame.height) * result.regions.backCover.height.inches + result.bleed.bottom.inches)
      .toBeCloseTo(0.5, 12);
    expect((1 - frame.x - frame.width) * result.regions.backCover.width.inches).toBeCloseTo(0.5, 12);
  });

  it("applies bleed and half-inch safety margins from the trim edges", () => {
    const result = geometry(204);

    expect(Object.values(result.bleed).map((value) => value.inches)).toEqual([0.125, 0.125, 0.125, 0.125]);
    expect(result.safeAreas.backCover).toMatchObject({
      x: { inches: 0.625 },
      y: { inches: 0.625 },
      width: { inches: 3.25 },
      height: { inches: 5.87 },
    });
    expect(result.safeAreas.frontCover.x.inches).toBe(result.regions.frontCover.x.inches + 0.5);
  });

  it("distinguishes Lulu's page-count recommendation from physical spine-text fit", () => {
    expect(geometry(80).spineText).toMatchObject({
      pageCountEligible: false,
      allowed: false,
      reason: "page-count",
      safeArea: null,
    });
    expect(geometry(81).spineText).toMatchObject({
      pageCountEligible: true,
      allowed: false,
      reason: "insufficient-width",
      safeArea: null,
    });
    expect(geometry(85).spineText).toMatchObject({
      pageCountEligible: true,
      allowed: true,
      reason: "allowed",
    });
    expect(geometry(85).spineText.safeArea?.width.inches).toBeGreaterThan(0);
  });

  it("grows spine and canvas width monotonically while fixed regions retain their trim size", () => {
    const results = [32, 80, 160, 204, 240].map(geometry);

    for (let index = 1; index < results.length; index += 1) {
      expect(results[index]!.spineWidth.inches).toBeGreaterThan(results[index - 1]!.spineWidth.inches);
      expect(results[index]!.canvas.width.inches).toBeGreaterThan(results[index - 1]!.canvas.width.inches);
    }
    expect(results.every((result) => result.regions.backCover.width.inches === 4.25)).toBe(true);
    expect(results.every((result) => result.regions.frontCover.width.inches === 4.25)).toBe(true);
    expect(results.every((result) => result.canvas.height.points === 512.64)).toBe(true);
  });

  it("returns structurally equal geometry for identical inputs", () => {
    expect(geometry(204)).toEqual(geometry(204));
  });
});
