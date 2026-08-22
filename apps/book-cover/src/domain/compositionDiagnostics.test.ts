import { describe, expect, it } from "vitest";

import { computeCoverGeometry } from "./coverGeometry";
import { diagnoseCompositionFrame } from "./compositionDiagnostics";

describe("composition diagnostics", () => {
  it("reports normalized frames as percentages, local points, and millimeters", () => {
    const geometry = computeCoverGeometry("lulu-pocketbook-paperback", 204);
    const diagnostic = diagnoseCompositionFrame(
      { x: 0.18, y: 0.15, width: 0.644, height: 0.638 },
      "backCover",
      geometry,
    );

    expect(diagnostic.reference).toBe("trimBox");
    expect(diagnostic.percent).toEqual({ x: 18, y: 15, width: 64.4, height: 63.800000000000004 });
    expect(diagnostic.points.width).toBeCloseTo(197.064, 6);
    expect(diagnostic.millimeters.width).toBeCloseTo(69.5198, 4);
    expect(diagnostic.millimeters.height).toBeCloseTo(111.3297, 4);
  });
});
