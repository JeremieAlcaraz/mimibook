import type { CoverGeometry, Rectangle } from "./coverGeometry";
import type { CoverContent, CoverElement, CoverRegionId, NormalizedFrame } from "../project/coverElements";

export type ContentLayoutWarning = "outside-safe-area" | "spine-text-not-allowed";

export interface PhysicalElementFrame {
  readonly xPoints: number;
  readonly yPoints: number;
  readonly widthPoints: number;
  readonly heightPoints: number;
}

export interface LaidOutCoverElement {
  readonly region: CoverRegionId;
  readonly element: CoverElement;
  readonly frame: PhysicalElementFrame;
  readonly warnings: readonly ContentLayoutWarning[];
}

const MIN_FRAME_SIZE = 0.03;

export function constrainNormalizedFrame(frame: NormalizedFrame): NormalizedFrame {
  const width = clamp(frame.width, MIN_FRAME_SIZE, 1);
  const height = clamp(frame.height, MIN_FRAME_SIZE, 1);
  return {
    x: clamp(frame.x, 0, 1 - width),
    y: clamp(frame.y, 0, 1 - height),
    width,
    height,
  };
}

export function moveNormalizedFrame(frame: NormalizedFrame, deltaX: number, deltaY: number): NormalizedFrame {
  return constrainNormalizedFrame({ ...frame, x: frame.x + deltaX, y: frame.y + deltaY });
}

export function resizeNormalizedFrame(frame: NormalizedFrame, width: number, height: number): NormalizedFrame {
  return constrainNormalizedFrame({ ...frame, width, height });
}

export function layoutCoverContent(content: CoverContent, geometry: CoverGeometry): readonly LaidOutCoverElement[] {
  const result: LaidOutCoverElement[] = [];
  for (const region of ["backCover", "spine", "frontCover"] as const) {
    const physicalRegion = geometry.regions[region];
    for (const element of content[region]) {
      const frame = physicalFrame(element.frame, physicalRegion);
      const warnings: ContentLayoutWarning[] = [];
      if (element.type === "text" && region === "spine" && !geometry.spineText.allowed) {
        warnings.push("spine-text-not-allowed");
      } else {
        const safeArea = safeAreaFor(region, geometry);
        if (safeArea && !contains(safeArea, frame)) warnings.push("outside-safe-area");
      }
      result.push({ region, element, frame, warnings });
    }
  }
  return result;
}

function physicalFrame(frame: NormalizedFrame, region: Rectangle): PhysicalElementFrame {
  return {
    xPoints: region.x.points + frame.x * region.width.points,
    yPoints: region.y.points + frame.y * region.height.points,
    widthPoints: frame.width * region.width.points,
    heightPoints: frame.height * region.height.points,
  };
}

function safeAreaFor(region: CoverRegionId, geometry: CoverGeometry): Rectangle | null {
  if (region === "backCover") return geometry.safeAreas.backCover;
  if (region === "frontCover") return geometry.safeAreas.frontCover;
  return geometry.spineText.safeArea;
}

function contains(container: Rectangle, frame: PhysicalElementFrame): boolean {
  const epsilon = 1e-9;
  return (
    frame.xPoints >= container.x.points - epsilon
    && frame.yPoints >= container.y.points - epsilon
    && frame.xPoints + frame.widthPoints <= container.x.points + container.width.points + epsilon
    && frame.yPoints + frame.heightPoints <= container.y.points + container.height.points + epsilon
  );
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
