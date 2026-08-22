// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { computeCoverGeometry } from "../domain/coverGeometry";
import { CoverPreview } from "./CoverPreview";

const geometry = computeCoverGeometry("lulu-pocketbook-paperback", 204);

afterEach(cleanup);

describe("CoverPreview", () => {
  it("uses the exact PDF-point canvas as its responsive SVG viewBox", () => {
    render(<CoverPreview geometry={geometry} showGuides showSafeAreas />);

    const preview = screen.getByTestId("cover-preview");
    expect(preview).toHaveAttribute(
      "viewBox",
      `0 0 ${geometry.canvas.width.points} ${geometry.canvas.height.points}`,
    );
    expect(preview).toHaveAttribute("preserveAspectRatio", "xMidYMid meet");
    expect(preview).toHaveAccessibleName(/^Planche de couverture intégrée pour 204 pages/);
  });

  it("renders back, spine, and front in semantic order from domain rectangles", () => {
    const { container } = render(<CoverPreview geometry={geometry} showGuides showSafeAreas />);
    const regions = Array.from(container.querySelectorAll("[data-region]"));

    expect(regions.map((region) => region.getAttribute("data-region"))).toEqual([
      "backCover",
      "spine",
      "frontCover",
    ]);
    expect(regions[1]).toHaveAttribute("x", String(geometry.regions.spine.x.points));
    expect(regions[1]).toHaveAttribute("width", String(geometry.spineWidth.points));
  });

  it("places the generated back composite over the complete bleed panel", () => {
    render(
      <CoverPreview
        geometry={geometry}
        showGuides
        showSafeAreas
        backCompositeDataUrl="data:image/png;base64,AA=="
      />,
    );
    const image = screen.getByTestId("back-composite-image");
    expect(image).toHaveAttribute("x", "0");
    expect(image).toHaveAttribute("y", "0");
    expect(image).toHaveAttribute("width", String(geometry.regions.backCover.width.points + geometry.bleed.left.points));
    expect(image).toHaveAttribute("height", String(geometry.canvas.height.points));
  });

  it("shows guides only when their independent display controls are enabled", () => {
    const { rerender } = render(<CoverPreview geometry={geometry} showGuides showSafeAreas />);
    expect(screen.getByTestId("trim-guides")).toBeInTheDocument();
    expect(screen.getByTestId("safe-area-guides")).toBeInTheDocument();

    rerender(<CoverPreview geometry={geometry} showGuides={false} showSafeAreas={false} />);
    expect(screen.queryByTestId("trim-guides")).not.toBeInTheDocument();
    expect(screen.queryByTestId("safe-area-guides")).not.toBeInTheDocument();
  });

  it("does not invent a spine safe area when the domain disallows spine text", () => {
    const narrowGeometry = computeCoverGeometry("lulu-pocketbook-paperback", 80);
    const { container } = render(
      <CoverPreview geometry={narrowGeometry} showGuides showSafeAreas />,
    );

    expect(container.querySelectorAll(".safe-area-guides rect")).toHaveLength(2);
  });
});
