import { describe, expect, it } from "vitest";

import type { CoverContent, CoverTextElement } from "../project/coverElements";
import { computeCoverGeometry } from "./coverGeometry";
import {
  constrainNormalizedFrame,
  layoutCoverContent,
  moveNormalizedFrame,
  resizeNormalizedFrame,
} from "./contentLayout";

function text(id: string, frame = { x: 0.2, y: 0.2, width: 0.6, height: 0.18 }): CoverTextElement {
  return {
    id,
    type: "text",
    name: id,
    frame,
    rotationDegrees: 0,
    opacity: 1,
    text: id,
    fontFamily: "serif",
    fontSizePoints: 24,
    color: "#24211e",
    align: "center",
  };
}

function content(overrides: Partial<CoverContent> = {}): CoverContent {
  return { backCover: [], spine: [], frontCover: [], ...overrides };
}

describe("content layout", () => {
  it("keeps elements inside their semantic region while moving and resizing", () => {
    expect(moveNormalizedFrame({ x: 0.8, y: 0.8, width: 0.3, height: 0.3 }, 0.5, 0.5)).toEqual({
      x: 0.7,
      y: 0.7,
      width: 0.3,
      height: 0.3,
    });
    expect(resizeNormalizedFrame({ x: 0.9, y: 0.9, width: 0.1, height: 0.1 }, 0.5, 0.5)).toEqual({
      x: 0.5,
      y: 0.5,
      width: 0.5,
      height: 0.5,
    });
    expect(constrainNormalizedFrame({ x: -1, y: -1, width: 0, height: 2 })).toEqual({
      x: 0,
      y: 0,
      width: 0.03,
      height: 1,
    });
  });

  it("keeps back content fixed and shifts front content exactly with a wider spine", () => {
    const elements = content({ backCover: [text("back")], frontCover: [text("front")] });
    const at204 = layoutCoverContent(elements, computeCoverGeometry("lulu-pocketbook-paperback", 204));
    const at240 = layoutCoverContent(elements, computeCoverGeometry("lulu-pocketbook-paperback", 240));
    const back204 = at204.find(({ element }) => element.id === "back")!;
    const back240 = at240.find(({ element }) => element.id === "back")!;
    const front204 = at204.find(({ element }) => element.id === "front")!;
    const front240 = at240.find(({ element }) => element.id === "front")!;
    const spineGrowth = computeCoverGeometry("lulu-pocketbook-paperback", 240).spineWidth.points
      - computeCoverGeometry("lulu-pocketbook-paperback", 204).spineWidth.points;

    expect(back240.frame).toEqual(back204.frame);
    expect(front240.frame.xPoints - front204.frame.xPoints).toBeCloseTo(spineGrowth, 12);
    expect(front240.element.frame).toEqual(front204.element.frame);
  });

  it("reports safe-area overflow without moving the authored frame", () => {
    const unsafe = text("unsafe", { x: 0, y: 0, width: 0.5, height: 0.2 });
    const [layout] = layoutCoverContent(content({ frontCover: [unsafe] }), computeCoverGeometry("lulu-pocketbook-paperback", 204));

    expect(layout!.warnings).toEqual(["outside-safe-area"]);
    expect(layout!.element.frame).toEqual(unsafe.frame);
  });

  it("extends declared backgrounds to bleed and detects reserved-area collisions", () => {
    const geometry = computeCoverGeometry("lulu-pocketbook-paperback", 204);
    const layout = layoutCoverContent(content({
      backCover: [
        {
          id: "background", type: "image", name: "Fond", role: "background",
          frame: { x: 0, y: 0, width: 1, height: 1 }, rotationDegrees: 0, opacity: 1,
          assetId: "background", fit: "cover", alt: "Fond", bleed: true,
        },
        { id: "barcode", type: "reservedArea", name: "Code-barres", role: "printer-barcode", frame: { x: 0.3, y: 0.8, width: 0.4, height: 0.1 }, rotationDegrees: 0, opacity: 1 },
        text("collision", { x: 0.4, y: 0.82, width: 0.2, height: 0.05 }),
      ],
    }), geometry);
    const background = layout.find(({ element }) => element.id === "background")!;
    const collision = layout.find(({ element }) => element.id === "collision")!;

    expect(background.frame.xPoints).toBe(0);
    expect(background.frame.heightPoints).toBeCloseTo(geometry.canvas.height.points, 12);
    expect(background.warnings).toEqual([]);
    expect(collision.warnings).toContain("reserved-area-overlap");
  });

  it.each([
    [80, "spine-text-not-allowed"],
    [81, "spine-text-not-allowed"],
    [84, "spine-text-not-allowed"],
    [85, null],
  ] as const)("applies the spine text rule at %s pages", (pageCount, warning) => {
    const [layout] = layoutCoverContent(
      content({ spine: [text("spine", { x: 0.2, y: 0.2, width: 0.6, height: 0.6 })] }),
      computeCoverGeometry("lulu-pocketbook-paperback", pageCount),
    );

    if (warning) expect(layout!.warnings).toContain(warning);
    else expect(layout!.warnings).not.toContain("spine-text-not-allowed");
  });
});
