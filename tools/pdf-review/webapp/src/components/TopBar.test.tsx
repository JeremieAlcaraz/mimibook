import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TopBar } from "./TopBar";

describe("TopBar", () => {
  it("renders the wordmark and the document under review", () => {
    render(<TopBar documentTitle="mon-livre.pdf" />);

    const header = screen.getByRole("banner");
    expect(header).toHaveTextContent("PDF Review");
    expect(header).toHaveTextContent("mon-livre.pdf");
  });

  it("keeps the full document title reachable when it is truncated visually", () => {
    const long = "un-titre-de-document-tres-long-qui-depasse-la-barre.pdf";
    render(<TopBar documentTitle={long} />);

    expect(screen.getByTitle(long)).toHaveTextContent(long);
  });

  it("calls onRebuild when the Rebuild action is clicked", async () => {
    const user = userEvent.setup();
    const onRebuild = vi.fn();
    render(<TopBar documentTitle="doc.pdf" onRebuild={onRebuild} />);

    await user.click(screen.getByRole("button", { name: /Rebuild PDF/ }));

    expect(onRebuild).toHaveBeenCalledTimes(1);
  });

  it("disables Rebuild while a build is running and shows the running label", () => {
    const onRebuild = vi.fn();
    render(<TopBar documentTitle="doc.pdf" buildState="running" onRebuild={onRebuild} />);

    expect(screen.getByRole("button", { name: /Rebuilding/ })).toBeDisabled();
  });

  it("disables Rebuild when no handler is wired yet", () => {
    render(<TopBar documentTitle="doc.pdf" />);

    expect(screen.getByRole("button", { name: /Rebuild PDF/ })).toBeDisabled();
  });

  it("exposes the status message as a live region and tones it by build state", () => {
    const { rerender } = render(
      <TopBar documentTitle="doc.pdf" buildState="ok" statusMessage="Build finished" />,
    );

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Build finished");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status.className).toContain("text-success");

    rerender(<TopBar documentTitle="doc.pdf" buildState="error" statusMessage="Build failed" />);
    expect(screen.getByRole("status").className).toContain("text-destructive");
  });

  it("omits the status region entirely when there is no message", () => {
    render(<TopBar documentTitle="doc.pdf" />);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("exposes and toggles the visual capture action", async () => {
    const user = userEvent.setup();
    const onCapture = vi.fn();
    const { rerender } = render(<TopBar documentTitle="doc.pdf" onCapture={onCapture} />);

    const capture = screen.getByRole("button", { name: "Capture a PDF region" });
    expect(capture).toHaveAttribute("aria-pressed", "false");
    await user.click(capture);
    expect(onCapture).toHaveBeenCalledTimes(1);

    rerender(<TopBar documentTitle="doc.pdf" onCapture={onCapture} isCaptureMode />);
    expect(screen.getByRole("button", { name: "Cancel visual capture" })).toHaveAttribute("aria-pressed", "true");
  });

  it("calls onOptions when the Options entry point is clicked", async () => {
    const user = userEvent.setup();
    const onOptions = vi.fn();
    render(<TopBar documentTitle="doc.pdf" onOptions={onOptions} />);

    await user.click(screen.getByRole("button", { name: "Options" }));

    expect(onOptions).toHaveBeenCalledTimes(1);
  });

  it("omits the annotation and AI chat toggles until their handlers are provided", () => {
    render(<TopBar documentTitle="doc.pdf" />);

    expect(screen.queryByRole("button", { name: /annotations/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /AI chat/i })).not.toBeInTheDocument();
  });

  it("reflects and toggles the annotation panel state, with its count badge", async () => {
    const user = userEvent.setup();
    const onAnnotationPanelToggle = vi.fn();
    const { rerender } = render(
      <TopBar
        documentTitle="doc.pdf"
        isAnnotationPanelOpen
        onAnnotationPanelToggle={onAnnotationPanelToggle}
        annotationCount={3}
      />,
    );

    const toggle = screen.getByRole("button", { name: "Hide annotations" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle).toHaveTextContent("3");

    await user.click(toggle);
    expect(onAnnotationPanelToggle).toHaveBeenCalledTimes(1);

    rerender(
      <TopBar
        documentTitle="doc.pdf"
        isAnnotationPanelOpen={false}
        onAnnotationPanelToggle={onAnnotationPanelToggle}
      />,
    );
    const collapsed = screen.getByRole("button", { name: "Show annotations" });
    expect(collapsed).toHaveAttribute("aria-pressed", "false");
  });

  it("reflects and toggles the AI chat state, unless aiAvailable is false", async () => {
    const user = userEvent.setup();
    const onAIChatToggle = vi.fn();
    const { rerender } = render(
      <TopBar documentTitle="doc.pdf" isAIChatOpen onAIChatToggle={onAIChatToggle} />,
    );

    const toggle = screen.getByRole("button", { name: "Hide AI chat" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    await user.click(toggle);
    expect(onAIChatToggle).toHaveBeenCalledTimes(1);

    rerender(
      <TopBar
        documentTitle="doc.pdf"
        aiAvailable={false}
        isAIChatOpen
        onAIChatToggle={onAIChatToggle}
      />,
    );
    expect(screen.queryByRole("button", { name: /AI chat/i })).not.toBeInTheDocument();
  });
});
