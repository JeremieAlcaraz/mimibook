import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OptionsDialog } from "./OptionsDialog";
import { ThemeProvider } from "../theme/ThemeProvider";

describe("OptionsDialog", () => {
  it("shows local appearance and chat settings and supports reset", async () => {
    const user = userEvent.setup();
    const onResetChatSettings = vi.fn();
    render(
      <ThemeProvider defaultMode="dark">
        <OptionsDialog
          open
          onClose={vi.fn()}
          settings={{ provider: "pi-coding-agent", model: "clover/gpt-5.6-luna", reasoning: "high" }}
          onResetChatSettings={onResetChatSettings}
        />
      </ThemeProvider>,
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/gpt-5.6-luna/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset Chat defaults" }));
    expect(onResetChatSettings).toHaveBeenCalledTimes(1);
  });
});
