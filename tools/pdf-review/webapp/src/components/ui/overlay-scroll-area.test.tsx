import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  OverlayScrollArea,
  type OverlayScrollAreaHandle,
} from "./overlay-scroll-area";

describe("OverlayScrollArea", () => {
  it("renders a scrolling div by default with native overflow", () => {
    render(<OverlayScrollArea data-testid="area">content</OverlayScrollArea>);

    const area = screen.getByTestId("area");
    expect(area.tagName).toBe("DIV");
    expect(area).toHaveTextContent("content");
    expect(area.style.overflowX).toBe("hidden");
    expect(area.style.overflowY).toBe("auto");
  });

  it("renders the requested element tag and honours overflow overrides", () => {
    render(
      <OverlayScrollArea element="main" overflowX="auto" overflowY="scroll" data-testid="area">
        viewport
      </OverlayScrollArea>,
    );

    const area = screen.getByTestId("area");
    expect(area.tagName).toBe("MAIN");
    expect(area.style.overflowX).toBe("auto");
    expect(area.style.overflowY).toBe("scroll");
  });

  it("lets caller styles win over the overflow defaults", () => {
    render(
      <OverlayScrollArea style={{ overflowY: "hidden", height: "100px" }} data-testid="area">
        content
      </OverlayScrollArea>,
    );

    const area = screen.getByTestId("area");
    expect(area.style.overflowY).toBe("hidden");
    expect(area.style.height).toBe("100px");
  });

  it("exposes the scrolling element through the imperative handle", () => {
    const ref = createRef<OverlayScrollAreaHandle>();
    render(
      <OverlayScrollArea ref={ref} data-testid="area">
        content
      </OverlayScrollArea>,
    );

    expect(ref.current?.getViewport()).toBe(screen.getByTestId("area"));
  });

  it("reports the viewport on mount and null on unmount", () => {
    const onViewportReady = vi.fn();
    const { unmount } = render(
      <OverlayScrollArea onViewportReady={onViewportReady} data-testid="area">
        content
      </OverlayScrollArea>,
    );

    expect(onViewportReady).toHaveBeenCalledTimes(1);
    expect(onViewportReady).toHaveBeenCalledWith(screen.getByTestId("area"));

    unmount();

    expect(onViewportReady).toHaveBeenCalledTimes(2);
    expect(onViewportReady).toHaveBeenLastCalledWith(null);
  });

  it("does not detach the element when the parent re-renders with a new callback", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      <OverlayScrollArea onViewportReady={first} data-testid="area">
        content
      </OverlayScrollArea>,
    );
    expect(first).toHaveBeenCalledTimes(1);

    rerender(
      <OverlayScrollArea onViewportReady={second} data-testid="area">
        content
      </OverlayScrollArea>,
    );

    // Identity of the ref callback is stable, so React never re-runs it.
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });
});
