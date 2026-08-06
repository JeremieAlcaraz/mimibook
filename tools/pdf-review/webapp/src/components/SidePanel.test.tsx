import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  SidePanel,
  SIDE_PANEL_DEFAULT_WIDTH,
  SIDE_PANEL_MAX_WIDTH,
  SIDE_PANEL_MIN_WIDTH,
  SIDE_PANEL_STORAGE_KEY,
} from "./SidePanel";

/**
 * The resize hook listens on `window` for pointermove/pointerup and coalesces
 * updates through requestAnimationFrame, so a drag has to be driven with real
 * window events and flushed by letting a frame run.
 *
 * jsdom does not implement `PointerEvent`, so Testing Library's
 * `fireEvent.pointerMove` produces an event with no `clientX` and the drag maths
 * silently becomes NaN. MouseEvent carries the coordinates and React dispatches
 * purely by event name, so pointer events are synthesised from it here.
 */
function pointerEvent(type: string, clientX: number) {
  return new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
}

async function drag(from: number, to: number) {
  const grab = document.querySelector("[data-resize-grab]");
  if (!grab) throw new Error("resize grab zone not found");

  fireEvent(grab, pointerEvent("pointerdown", from));
  await act(async () => {
    window.dispatchEvent(pointerEvent("pointermove", to));
    // Let the rAF tick that applies the width run.
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  });
  await act(async () => {
    window.dispatchEvent(pointerEvent("pointerup", to));
  });
}

function panel() {
  return screen.getByRole("complementary", { name: "Review panel" });
}

describe("SidePanel", () => {
  beforeEach(() => {
    window.localStorage.removeItem(SIDE_PANEL_STORAGE_KEY);
  });

  it("renders its children at the legacy default width", () => {
    render(<SidePanel>panel body</SidePanel>);

    expect(panel()).toHaveTextContent("panel body");
    expect(panel().style.width).toBe(`${SIDE_PANEL_DEFAULT_WIDTH}px`);
  });

  it("restores a previously persisted width", () => {
    window.localStorage.setItem(SIDE_PANEL_STORAGE_KEY, "512");
    render(<SidePanel>panel body</SidePanel>);

    expect(panel().style.width).toBe("512px");
  });

  it("ignores a persisted width outside the allowed range", () => {
    window.localStorage.setItem(SIDE_PANEL_STORAGE_KEY, "5000");
    render(<SidePanel>panel body</SidePanel>);

    expect(panel().style.width).toBe(`${SIDE_PANEL_DEFAULT_WIDTH}px`);
  });

  it("widens when the handle is dragged left, and persists the new width", async () => {
    render(<SidePanel>panel body</SidePanel>);

    // Right-hand panel: dragging leftward (decreasing clientX) makes it wider.
    await drag(800, 700);

    expect(panel().style.width).toBe(`${SIDE_PANEL_DEFAULT_WIDTH + 100}px`);
    expect(window.localStorage.getItem(SIDE_PANEL_STORAGE_KEY)).toBe(
      String(SIDE_PANEL_DEFAULT_WIDTH + 100),
    );
  });

  it("narrows when dragged right and clamps at the minimum width", async () => {
    render(<SidePanel>panel body</SidePanel>);

    await drag(800, 800 + (SIDE_PANEL_DEFAULT_WIDTH - SIDE_PANEL_MIN_WIDTH) + 50);

    expect(panel().style.width).toBe(`${SIDE_PANEL_MIN_WIDTH}px`);
  });

  it("clamps at the maximum width", async () => {
    render(<SidePanel>panel body</SidePanel>);

    await drag(800, 800 - (SIDE_PANEL_MAX_WIDTH - SIDE_PANEL_DEFAULT_WIDTH) - 50);

    expect(panel().style.width).toBe(`${SIDE_PANEL_MAX_WIDTH}px`);
  });

  it("resets to the default width on double-click", async () => {
    window.localStorage.setItem(SIDE_PANEL_STORAGE_KEY, "600");
    render(<SidePanel>panel body</SidePanel>);
    expect(panel().style.width).toBe("600px");

    const grab = document.querySelector("[data-resize-grab]")!;
    await act(async () => {
      fireEvent.doubleClick(grab);
    });

    expect(panel().style.width).toBe(`${SIDE_PANEL_DEFAULT_WIDTH}px`);
    expect(window.localStorage.getItem(SIDE_PANEL_STORAGE_KEY)).toBe(
      String(SIDE_PANEL_DEFAULT_WIDTH),
    );
  });

  it("snaps shut when dragged well past the minimum, keeping the previous width", async () => {
    const onCollapsedChange = vi.fn();
    render(<SidePanel onCollapsedChange={onCollapsedChange}>panel body</SidePanel>);

    // Far enough right that the raw width falls below minWidth * 0.6.
    await drag(800, 1400);

    expect(onCollapsedChange).toHaveBeenCalledWith(true);
    // The width the panel had before the snap is what gets remembered.
    expect(window.localStorage.getItem(SIDE_PANEL_STORAGE_KEY)).toBe(
      String(SIDE_PANEL_DEFAULT_WIDTH),
    );
  });

  it("does not offer collapse affordances when the host cannot take them", () => {
    render(<SidePanel>panel body</SidePanel>);

    expect(screen.queryByRole("button", { name: "Collapse panel" })).not.toBeInTheDocument();
  });

  it("collapses to a rail that can be expanded again", async () => {
    const user = userEvent.setup();
    const onCollapsedChange = vi.fn();
    const { rerender } = render(
      <SidePanel onCollapsedChange={onCollapsedChange}>panel body</SidePanel>,
    );

    await user.click(screen.getByRole("button", { name: "Collapse panel" }));
    expect(onCollapsedChange).toHaveBeenCalledWith(true);

    rerender(
      <SidePanel collapsed onCollapsedChange={onCollapsedChange}>
        panel body
      </SidePanel>,
    );

    expect(panel()).toHaveAttribute("data-collapsed", "true");
    expect(panel()).not.toHaveTextContent("panel body");

    await user.click(screen.getByRole("button", { name: "Expand panel" }));
    expect(onCollapsedChange).toHaveBeenLastCalledWith(false);
  });
});
