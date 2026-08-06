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

function grabZone() {
  const grab = document.querySelector("[data-resize-grab]");
  if (!grab) throw new Error("resize grab zone not found");
  return grab;
}

async function drag(from: number, to: number) {
  fireEvent(grabZone(), pointerEvent("pointerdown", from));
  await act(async () => {
    window.dispatchEvent(pointerEvent("pointermove", to));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  });
  await act(async () => {
    window.dispatchEvent(pointerEvent("pointerup", to));
  });
}

/** A press that never travels — the handle's "Click to close" gesture. */
async function clickHandle(at = 800) {
  fireEvent(grabZone(), pointerEvent("pointerdown", at));
  await act(async () => {
    window.dispatchEvent(pointerEvent("pointerup", at));
  });
}

function panel() {
  return screen.getByRole("complementary", { name: "Review panel" });
}

function renderPanel(props: Partial<React.ComponentProps<typeof SidePanel>> = {}) {
  return render(
    <SidePanel isOpen title="Annotations" {...props}>
      {props.children ?? "panel body"}
    </SidePanel>,
  );
}

describe("SidePanel", () => {
  beforeEach(() => {
    window.localStorage.removeItem(SIDE_PANEL_STORAGE_KEY);
  });

  it("renders its header and children at the legacy default width", () => {
    renderPanel();

    expect(screen.getByRole("heading", { name: "Annotations" })).toBeInTheDocument();
    expect(panel()).toHaveTextContent("panel body");
    expect(panel().style.width).toBe(`${SIDE_PANEL_DEFAULT_WIDTH}px`);
  });

  it("shows a count pill only when there is something to count", () => {
    const { rerender } = renderPanel({ count: 0 });
    expect(screen.queryByText("0")).not.toBeInTheDocument();

    rerender(
      <SidePanel isOpen title="Annotations" count={7}>
        panel body
      </SidePanel>,
    );
    expect(screen.getByText("7")).toBeInTheDocument();
  });

  it("renders nothing at all when closed — no rail, no stub", () => {
    const { container } = render(
      <SidePanel isOpen={false} title="Annotations">
        panel body
      </SidePanel>,
    );

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(document.querySelector("[data-resize-grab]")).toBeNull();
  });

  it("restores a previously persisted width", () => {
    window.localStorage.setItem(SIDE_PANEL_STORAGE_KEY, "512");
    renderPanel();

    expect(panel().style.width).toBe("512px");
  });

  it("ignores a persisted width outside the allowed range", () => {
    window.localStorage.setItem(SIDE_PANEL_STORAGE_KEY, "5000");
    renderPanel();

    expect(panel().style.width).toBe(`${SIDE_PANEL_DEFAULT_WIDTH}px`);
  });

  it("widens when the handle is dragged left, and persists the new width", async () => {
    renderPanel();

    // Right-hand panel: dragging leftward (decreasing clientX) makes it wider.
    await drag(800, 700);

    expect(panel().style.width).toBe(`${SIDE_PANEL_DEFAULT_WIDTH + 100}px`);
    expect(window.localStorage.getItem(SIDE_PANEL_STORAGE_KEY)).toBe(
      String(SIDE_PANEL_DEFAULT_WIDTH + 100),
    );
  });

  it("narrows when dragged right and clamps at the minimum width", async () => {
    renderPanel();

    await drag(800, 800 + (SIDE_PANEL_DEFAULT_WIDTH - SIDE_PANEL_MIN_WIDTH) + 50);

    expect(panel().style.width).toBe(`${SIDE_PANEL_MIN_WIDTH}px`);
  });

  it("clamps at the maximum width", async () => {
    renderPanel();

    await drag(800, 800 - (SIDE_PANEL_MAX_WIDTH - SIDE_PANEL_DEFAULT_WIDTH) - 50);

    expect(panel().style.width).toBe(`${SIDE_PANEL_MAX_WIDTH}px`);
  });

  it("resets to the default width on double-click", async () => {
    window.localStorage.setItem(SIDE_PANEL_STORAGE_KEY, "600");
    renderPanel();
    expect(panel().style.width).toBe("600px");

    await act(async () => {
      fireEvent.doubleClick(grabZone());
    });

    expect(panel().style.width).toBe(`${SIDE_PANEL_DEFAULT_WIDTH}px`);
    expect(window.localStorage.getItem(SIDE_PANEL_STORAGE_KEY)).toBe(
      String(SIDE_PANEL_DEFAULT_WIDTH),
    );
  });

  it("closes on a click that never travels, leaving the width untouched", async () => {
    window.localStorage.setItem(SIDE_PANEL_STORAGE_KEY, "512");
    const onClose = vi.fn();
    renderPanel({ onClose });

    await clickHandle();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(SIDE_PANEL_STORAGE_KEY)).toBe("512");
  });

  it("snaps shut when dragged well past the minimum, keeping the previous width", async () => {
    const onClose = vi.fn();
    renderPanel({ onClose });

    // Far enough right that the raw width falls below minWidth * 0.6.
    await drag(800, 1400);

    expect(onClose).toHaveBeenCalledWith();
    expect(window.localStorage.getItem(SIDE_PANEL_STORAGE_KEY)).toBe(
      String(SIDE_PANEL_DEFAULT_WIDTH),
    );
  });

  it("hints that the handle both closes and resizes, on hover only", async () => {
    renderPanel({ onClose: vi.fn() });
    expect(screen.queryByText("Click to close · Drag to resize")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent(grabZone(), pointerEvent("pointermove", 800));
    });
    expect(screen.getByText("Click to close · Drag to resize")).toBeInTheDocument();

    // React synthesises onPointerLeave from the native `pointerout` event, so
    // dispatching `pointerleave` directly would never reach the handler.
    await act(async () => {
      fireEvent(
        grabZone(),
        new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
      );
    });
    expect(screen.queryByText("Click to close · Drag to resize")).not.toBeInTheDocument();
  });

  it("offers the hover-reveal collapse button when the host can close", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderPanel({ onClose });

    await user.click(screen.getByRole("button", { name: "Close panel" }));

    expect(onClose).toHaveBeenCalled();
  });

  it("offers no collapse affordances when the host cannot take them", () => {
    renderPanel();

    expect(screen.queryByRole("button", { name: "Close panel" })).not.toBeInTheDocument();
  });
});
