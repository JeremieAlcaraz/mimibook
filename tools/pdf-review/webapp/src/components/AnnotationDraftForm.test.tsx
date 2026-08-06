import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AnnotationDraftForm } from "./AnnotationDraftForm";

function anchorRect(): DOMRect {
  return {
    x: 100,
    y: 100,
    left: 100,
    top: 100,
    right: 300,
    bottom: 120,
    width: 200,
    height: 20,
    toJSON: () => ({}),
  } as DOMRect;
}

describe("AnnotationDraftForm", () => {
  it("shows the selected text, truncated past 50 characters, in the header", () => {
    const long = "a".repeat(60);
    render(
      <AnnotationDraftForm
        anchorRect={anchorRect()}
        contextText={long}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(`"${"a".repeat(50)}..."`)).toBeInTheDocument();
  });

  it("disables Save until a comment is typed, then submits the trimmed text", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <AnnotationDraftForm
        anchorRect={anchorRect()}
        contextText="the quick brown fox"
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />,
    );

    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    await user.type(screen.getByPlaceholderText("Add a comment..."), "  looks off  ");
    expect(save).toBeEnabled();

    await user.click(save);
    expect(onSubmit).toHaveBeenCalledWith("looks off");
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <AnnotationDraftForm anchorRect={anchorRect()} contextText="quote" onSubmit={vi.fn()} onClose={onClose} />,
    );

    await user.click(screen.getByPlaceholderText("Add a comment..."));
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("submits on Cmd/Ctrl+Enter", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <AnnotationDraftForm anchorRect={anchorRect()} contextText="quote" onSubmit={onSubmit} onClose={vi.fn()} />,
    );

    await user.type(screen.getByPlaceholderText("Add a comment..."), "note{Control>}{Enter}{/Control}");
    expect(onSubmit).toHaveBeenCalledWith("note");
  });

  it("closes on an outside click only when there's no unsaved comment text", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <AnnotationDraftForm anchorRect={anchorRect()} contextText="quote" onSubmit={vi.fn()} onClose={onClose} />,
    );

    await user.click(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    await user.type(screen.getByPlaceholderText("Add a comment..."), "note");
    await user.click(document.body);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes via the header close button", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <AnnotationDraftForm anchorRect={anchorRect()} contextText="quote" onSubmit={vi.fn()} onClose={onClose} />,
    );

    await user.click(screen.getByTitle("Close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
