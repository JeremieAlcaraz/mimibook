import { describe, expect, it } from "vitest";
import { clampCaptureRect, toVisualRegion } from "./visualCapture";

describe("visual capture geometry", () => {
  it("clamps a screen rectangle to the rendered page bounds", () => {
    expect(clampCaptureRect({ x: -10, y: 20, width: 140, height: 100 }, 100, 80)).toEqual({
      x: 0,
      y: 20,
      width: 100,
      height: 60,
    });
  });

  it("stores page-relative coordinates independent of the viewport", () => {
    expect(toVisualRegion(4, { x: 100, y: 200, width: 300, height: 400 }, 1000, 2000)).toEqual({
      page: 4,
      x: 0.1,
      y: 0.1,
      width: 0.3,
      height: 0.2,
    });
  });

  it("rejects collapsed captures", () => {
    expect(toVisualRegion(1, { x: 10, y: 10, width: 1, height: 1 }, 100, 100)).toBeNull();
  });
});
