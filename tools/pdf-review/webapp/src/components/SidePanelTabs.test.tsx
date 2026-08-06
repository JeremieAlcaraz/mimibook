import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SidePanel } from "./SidePanel";
import {
  SidePanelTabsList,
  SidePanelTabsPanels,
  SidePanelTabsRoot,
  SIDE_PANEL_TABS_DEFAULT,
} from "./SidePanelTabs";

function Shell({ annotationCount }: { annotationCount?: number } = {}) {
  return (
    <SidePanelTabsRoot defaultValue={SIDE_PANEL_TABS_DEFAULT}>
      <SidePanel isOpen title={<SidePanelTabsList annotationCount={annotationCount} />}>
        <SidePanelTabsPanels
          annotationContent={<input aria-label="draft note" defaultValue="" />}
          chatContent={<input aria-label="draft message" defaultValue="" />}
        />
      </SidePanel>
    </SidePanelTabsRoot>
  );
}

describe("SidePanelTabs", () => {
  it("exposes Annotation and Chat as an ARIA tablist, Annotation active by default", () => {
    render(<Shell />);

    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Annotation/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel")).toContainElement(
      screen.getByLabelText("draft note"),
    );
  });

  it("shows the annotation count as a pill on the Annotation tab", () => {
    render(<Shell annotationCount={5} />);

    expect(screen.getByRole("tab", { name: /Annotation/ })).toHaveTextContent("5");
  });

  it("switches panels on click and moves focus with arrow keys under manual activation", async () => {
    const user = userEvent.setup();
    render(<Shell />);

    await user.click(screen.getByRole("tab", { name: "Chat" }));
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toContainElement(
      screen.getByLabelText("draft message"),
    );

    // Clicking a tab focuses it; from there arrow keys move the roving focus.
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: /Annotation/ })).toHaveFocus();
    // Manual activation: moving focus with arrows must not swap the panel.
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
  });

  it("keeps in-progress state in the inactive tab across a switch", async () => {
    const user = userEvent.setup();
    render(<Shell />);

    await user.type(screen.getByLabelText("draft note"), "half-written annotation");
    await user.click(screen.getByRole("tab", { name: "Chat" }));
    await user.click(screen.getByRole("tab", { name: /Annotation/ }));

    expect(screen.getByLabelText<HTMLInputElement>("draft note").value).toBe(
      "half-written annotation",
    );
  });

  it("disables the Chat tab when chatDisabled is set", () => {
    render(
      <SidePanelTabsRoot defaultValue={SIDE_PANEL_TABS_DEFAULT}>
        <SidePanel isOpen title={<SidePanelTabsList chatDisabled />}>
          <SidePanelTabsPanels annotationContent="a" chatContent="c" />
        </SidePanel>
      </SidePanelTabsRoot>,
    );

    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-disabled", "true");
  });
});
