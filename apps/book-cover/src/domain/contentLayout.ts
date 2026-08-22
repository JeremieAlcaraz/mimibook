import type { CoverGeometry, Rectangle } from "./coverGeometry";
import type { CoverContent, CoverElement, CoverRegionId, NormalizedFrame } from "../project/coverElements";

export type ContentLayoutWarning = "outside-safe-area" | "spine-text-not-allowed" | "reserved-area-overlap";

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
    const reserved = content[region].filter((element) => element.type === "reservedArea");
    for (const element of content[region]) {
      const frame = element.type === "image" && element.bleed
        ? bleedFrame(region, geometry)
        : physicalFrame(element.frame, physicalRegion);
      const warnings: ContentLayoutWarning[] = [];
      if (element.type === "text" && region === "spine" && !geometry.spineText.allowed) {
        warnings.push("spine-text-not-allowed");
      } else if (element.type !== "reservedArea" && !(element.type === "image" && element.role === "background")) {
        const safeArea = safeAreaFor(region, geometry);
        if (safeArea && !contains(safeArea, frame)) warnings.push("outside-safe-area");
      }
      if (element.type !== "reservedArea" && element.role !== "background") {
        const overlapsReserved = reserved.some((area) => intersects(
          frame,
          physicalFrame(area.frame, physicalRegion),
        ));
        if (overlapsReserved) warnings.push("reserved-area-overlap");
      }
      result.push({ region, element, frame, warnings });
    }
  }
  return result;
}

function bleedFrame(region: CoverRegionId, geometry: CoverGeometry): PhysicalElementFrame {
  const trim = geometry.regions[region];
  if (region === "backCover") {
    return {
      xPoints: trim.x.points - geometry.bleed.left.points,
      yPoints: trim.y.points - geometry.bleed.top.points,
      widthPoints: trim.width.points + geometry.bleed.left.points,
      heightPoints: trim.height.points + geometry.bleed.top.points + geometry.bleed.bottom.points,
    };
  }
  if (region === "frontCover") {
    return {
      xPoints: trim.x.points,
      yPoints: trim.y.points - geometry.bleed.top.points,
      widthPoints: trim.width.points + geometry.bleed.right.points,
      heightPoints: trim.height.points + geometry.bleed.top.points + geometry.bleed.bottom.points,
    };
  }
  return {
    xPoints: trim.x.points,
    yPoints: trim.y.points - geometry.bleed.top.points,
    widthPoints: trim.width.points,
    heightPoints: trim.height.points + geometry.bleed.top.points + geometry.bleed.bottom.points,
  };
}

export function physicalFrame(frame: NormalizedFrame, region: Rectangle): PhysicalElementFrame {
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

function intersects(left: PhysicalElementFrame, right: PhysicalElementFrame): boolean {
  return left.xPoints < right.xPoints + right.widthPoints
    && left.xPoints + left.widthPoints > right.xPoints
    && left.yPoints < right.yPoints + right.heightPoints
    && left.yPoints + left.heightPoints > right.yPoints;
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
