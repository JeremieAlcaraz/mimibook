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

  it("mounts the top bar above the gallery and reflects a rebuild in its status", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );

    const header = screen.getByRole("banner");
    expect(header).toHaveTextContent("PDF Review");
    expect(header).toHaveTextContent("mon-livre.pdf");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Rebuild PDF/ }));

    expect(screen.getByRole("status")).toHaveTextContent("Rebuilding");
    expect(screen.getByRole("button", { name: /Rebuilding/ })).toBeDisabled();
  });

  it("mounts the side panel and removes it entirely from the top bar's annotation toggle", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );

    expect(screen.getByRole("complementary", { name: "Review panel" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Hide annotations" }));

    // Plannotator leaves no rail behind: the panel and its handle are gone.
    expect(screen.queryByRole("complementary", { name: "Review panel" })).not.toBeInTheDocument();
    expect(document.querySelector('[data-resize-grab="right"]')).toBeNull();

    await user.click(screen.getByRole("button", { name: "Show annotations" }));
    expect(screen.getByRole("complementary", { name: "Review panel" })).toBeInTheDocument();
  });

  it("switches the side panel between Annotation and AI chat via the top bar buttons", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );

    const panel = screen.getByRole("complementary", { name: "Review panel" });
    expect(panel).toHaveTextContent("Annotation");

    await user.click(screen.getByRole("button", { name: "Show AI chat" }));
    expect(screen.getByRole("complementary", { name: "Review panel" })).toHaveTextContent("Chat");

    // Clicking the AI chat button again while it's already showing closes the panel.
    await user.click(screen.getByRole("button", { name: "Hide AI chat" }));
    expect(screen.queryByRole("complementary", { name: "Review panel" })).not.toBeInTheDocument();
  });

  it("switches the resolved mode class on <html> when a mode button is clicked", async () => {
    const user = userEvent.setup();
    const { getByRole } = render(
      <ThemeProvider defaultMode="dark">
        <App />
      </ThemeProvider>,
    );
    expect(document.documentElement.classList.contains("theme-catppuccin")).toBe(true);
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
