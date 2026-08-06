import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { ThemeProvider } from "./theme/ThemeProvider";

describe("App component gallery", () => {
  it("renders a section for every ported primitive inside the ThemeProvider", () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );

    expect(screen.getByRole("heading", { name: "Ported from Plannotator" })).toBeInTheDocument();
    for (const section of [
      "Button — variants",
      "Button — sizes, icons, states",
      "Tooltip",
      "Tabs",
      "OverlayScrollArea",
      "SparklesIcon",
    ]) {
      expect(screen.getByRole("heading", { name: section })).toBeInTheDocument();
    }
    expect(screen.getByRole("tab", { name: "Annotation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask AI (icon only)" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Link styling" })).toBeInTheDocument();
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

  it("reads the scroll viewport back through the OverlayScrollArea ref", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );

    expect(screen.getByText("not measured yet")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Measure via ref" }));

    // jsdom reports zero layout, so assert the ref resolved rather than the size.
    expect(screen.getByText(/scrollHeight \d+px, clientHeight \d+px/)).toBeInTheDocument();
  });
});
