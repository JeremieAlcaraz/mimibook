import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { ThemeProvider } from "./theme/ThemeProvider";
import { LAYOUT_PROFILE_STORAGE_KEY } from "./lib/layoutProfile";

vi.mock("./hooks/useProposals", () => ({
  useProposals: () => ({
    proposals: [],
    selectedProposal: null,
    preview: null,
    loading: false,
    acting: false,
    error: null,
    select: vi.fn(),
    create: vi.fn(),
    reject: vi.fn(),
    regenerate: vi.fn(),
    accept: vi.fn(),
    refresh: vi.fn(),
  }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem(LAYOUT_PROFILE_STORAGE_KEY);
  localStorage.removeItem("pdf-review-book-page-count-v1");
});

describe("App (real scene)", () => {
  it("mounts the top bar, source sidebar, PDF viewer and review panel together", () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );

    expect(screen.getByRole("banner")).toHaveTextContent("PDF Review");
    expect(screen.getByRole("complementary", { name: "Source files" })).toBeInTheDocument();
    expect(document.querySelector("[data-pdf-viewer]")).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Review panel" })).toHaveTextContent(
      "Annotation",
    );
  });

  it("defaults to the canonical book and persists the work composition", async () => {
    const fetchImpl = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => (
      init?.method === "HEAD"
        ? Promise.resolve(new Response(null, { status: 200 }))
        : fetchImpl(input, init)
    )));
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );

    expect(screen.getByRole("button", { name: "Livre Pocket" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Travail A4" }));
    expect(screen.getByRole("button", { name: "Travail A4" })).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem(LAYOUT_PROFILE_STORAGE_KEY)).toBe("work");
  });

  it("reflects a rebuild in the top bar's status", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );

    const header = screen.getByRole("banner");
    expect(within(header).queryByRole("status")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Rebuild PDF/ }));

    expect(within(header).getByRole("status")).toHaveTextContent("Rebuilding");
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

  it("toggles the source sidebar from the top bar", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );

    expect(screen.getByRole("complementary", { name: "Source files" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Hide source files" }));
    expect(screen.queryByRole("complementary", { name: "Source files" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show source files" }));
    expect(screen.getByRole("complementary", { name: "Source files" })).toBeInTheDocument();
  });
});
