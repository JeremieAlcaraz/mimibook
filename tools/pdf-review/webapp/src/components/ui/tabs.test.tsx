import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

function TwoTabs() {
  return (
    <Tabs defaultValue="annotation">
      <TabsList>
        <TabsTrigger value="annotation">Annotation</TabsTrigger>
        <TabsTrigger value="chat">Chat</TabsTrigger>
      </TabsList>
      <TabsContent value="annotation">annotation panel</TabsContent>
      <TabsContent value="chat">chat panel</TabsContent>
    </Tabs>
  );
}

describe("Tabs", () => {
  it("exposes the Base UI tab roles and marks the default tab selected", () => {
    render(<TwoTabs />);

    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Annotation" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("annotation panel");
  });

  it("switches the active panel when another tab is clicked", async () => {
    const user = userEvent.setup();
    render(<TwoTabs />);

    await user.click(screen.getByRole("tab", { name: "Chat" }));

    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Annotation" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(screen.getByRole("tabpanel")).toHaveTextContent("chat panel");
  });

  it("moves focus with arrow keys and activates the focused tab on Enter", async () => {
    const user = userEvent.setup();
    render(<TwoTabs />);

    await user.tab();
    expect(screen.getByRole("tab", { name: "Annotation" })).toHaveFocus();

    // Base UI tabs use manual activation: arrow keys move the roving focus
    // without swapping the panel, so a keyboard user can browse tab labels
    // before committing to a (potentially heavy) panel.
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveFocus();
    expect(screen.getByRole("tabpanel")).toHaveTextContent("annotation panel");

    await user.keyboard("{Enter}");
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("chat panel");
  });

  it("keeps caller classes alongside the ported Plannotator styling", () => {
    render(
      <Tabs defaultValue="one">
        <TabsList className="gap-1">
          <TabsTrigger value="one" className="uppercase">
            One
          </TabsTrigger>
        </TabsList>
        <TabsContent value="one" className="p-4">
          one panel
        </TabsContent>
      </Tabs>,
    );

    expect(screen.getByRole("tablist").className).toContain("gap-1");
    const tab = screen.getByRole("tab", { name: "One" });
    expect(tab.className).toContain("uppercase");
    expect(tab.className).toContain("rounded-md");
    expect(screen.getByRole("tabpanel").className).toContain("p-4");
  });
});
