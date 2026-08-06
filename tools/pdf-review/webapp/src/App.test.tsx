import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { ThemeProvider } from "./theme/ThemeProvider";

describe("App scaffold", () => {
  it("renders the theme confirmation heading inside the ThemeProvider", () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );
    expect(screen.getByRole("heading", { name: "Theme tokens wired up" })).toBeInTheDocument();
  });

  it("switches the resolved mode class on <html> when a mode button is clicked", async () => {
    const user = userEvent.setup();
    const { getByRole } = render(
      <ThemeProvider defaultMode="dark">
        <App />
      </ThemeProvider>,
    );
    expect(document.documentElement.classList.contains("theme-plannotator")).toBe(true);
    expect(document.documentElement.classList.contains("light")).toBe(false);

    await user.click(getByRole("button", { name: "light" }));

    await waitFor(() => {
      expect(document.documentElement.classList.contains("light")).toBe(true);
    });
  });
});
