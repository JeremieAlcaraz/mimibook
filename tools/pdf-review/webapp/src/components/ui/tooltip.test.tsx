import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tooltip, TooltipProvider } from "./tooltip";

function renderTooltip(props: Partial<Parameters<typeof Tooltip>[0]> = {}) {
  return render(
    <TooltipProvider delayDuration={0} skipDelayDuration={0}>
      <Tooltip content="Rebuild the PDF" delayDuration={0} {...props}>
        <button type="button">Rebuild</button>
      </Tooltip>
    </TooltipProvider>,
  );
}

describe("Tooltip", () => {
  it("stays closed until the trigger is hovered", () => {
    renderTooltip();

    expect(screen.getByRole("button", { name: "Rebuild" })).toBeInTheDocument();
    expect(screen.queryByText("Rebuild the PDF")).not.toBeInTheDocument();
  });

  it("shows the content on hover and hides it again on unhover", async () => {
    const user = userEvent.setup();
    renderTooltip();
    const trigger = screen.getByRole("button", { name: "Rebuild" });

    await user.hover(trigger);
    await waitFor(() => expect(screen.getByText("Rebuild the PDF")).toBeInTheDocument());

    await user.unhover(trigger);
    await waitFor(() => expect(screen.queryByText("Rebuild the PDF")).not.toBeInTheDocument());
  });

  it("shows the content on keyboard focus", async () => {
    const user = userEvent.setup();
    renderTooltip();

    await user.tab();

    expect(screen.getByRole("button", { name: "Rebuild" })).toHaveFocus();
    await waitFor(() => expect(screen.getByText("Rebuild the PDF")).toBeInTheDocument());
  });

  it("uses the wide popup styling only when asked", async () => {
    const user = userEvent.setup();
    const { unmount } = renderTooltip();

    await user.hover(screen.getByRole("button", { name: "Rebuild" }));
    await waitFor(() => expect(screen.getByText("Rebuild the PDF")).toBeInTheDocument());
    expect(screen.getByText("Rebuild the PDF").className).toContain("whitespace-nowrap");
    unmount();

    renderTooltip({ wide: true });
    await user.hover(screen.getByRole("button", { name: "Rebuild" }));
    await waitFor(() => expect(screen.getByText("Rebuild the PDF")).toBeInTheDocument());
    expect(screen.getByText("Rebuild the PDF").className).toContain("max-w-[260px]");
  });
});
