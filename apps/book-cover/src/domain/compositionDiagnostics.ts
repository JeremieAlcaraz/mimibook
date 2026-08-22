import type { CoverGeometry } from "./coverGeometry";
import { physicalFrame } from "./contentLayout";
import type { CoverRegionId, NormalizedFrame } from "../project/coverElements";

const MILLIMETERS_PER_POINT = 25.4 / 72;

export interface CompositionFrameDiagnostic {
  readonly reference: "trimBox";
  readonly normalized: NormalizedFrame;
  readonly percent: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly points: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly millimeters: Readonly<{ x: number; y: number; width: number; height: number }>;
}

export function diagnoseCompositionFrame(
  frame: NormalizedFrame,
  region: CoverRegionId,
  geometry: CoverGeometry,
): CompositionFrameDiagnostic {
  const physical = physicalFrame(frame, geometry.regions[region]);
  const localX = physical.xPoints - geometry.regions[region].x.points;
  const localY = physical.yPoints - geometry.regions[region].y.points;
  return {
    reference: "trimBox",
    normalized: frame,
    percent: {
      x: frame.x * 100,
      y: frame.y * 100,
      width: frame.width * 100,
      height: frame.height * 100,
    },
    points: {
      x: localX,
      y: localY,
      width: physical.widthPoints,
      height: physical.heightPoints,
    },
    millimeters: {
      x: localX * MILLIMETERS_PER_POINT,
      y: localY * MILLIMETERS_PER_POINT,
      width: physical.widthPoints * MILLIMETERS_PER_POINT,
      height: physical.heightPoints * MILLIMETERS_PER_POINT,
    },
  };
}
