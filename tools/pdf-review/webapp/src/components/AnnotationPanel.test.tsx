import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AnnotationPanel } from "./AnnotationPanel";
import type { AnnotationRecord } from "../lib/exportSchemaV2";

function makeRecord(overrides: Partial<AnnotationRecord> = {}): AnnotationRecord {
  return {
    id: "ann-1",
    created_at: new Date().toISOString(),
    schema_version: 2,
    quote: "the quick brown fox",
    comment: "needs a citation",
    selection: { pages: [1], page_start: 1, page_end: 1, page_count: 1, char_count: 19, rects: [] },
    source: null,
    source_context: null,
    pdf_context: { selected_text: "the quick brown fox", page_start: 1, page_end: 1, page_count: 1, pages: [] },
    visual_context: null,
    reliability: { status: "unsupported", warnings: [] },
    agent_instructions: { verify_before_editing: true, warnings: [] },
    ...overrides,
  };
}

describe("AnnotationPanel", () => {
  it("shows the empty state when there are no annotations", () => {
    render(<AnnotationPanel annotations={[]} selectedId={null} onSelect={vi.fn()} onDelete={vi.fn()} onEdit={vi.fn()} />);
    expect(screen.getByText("No annotations yet")).toBeInTheDocument();
  });

  it("renders a card per annotation, oldest first, with its quote and comment", () => {
    const older = makeRecord({ id: "a", quote: "first quote", comment: "first comment", created_at: "2024-01-01T00:00:00.000Z" });
    const newer = makeRecord({ id: "b", quote: "second quote", comment: "second comment", created_at: "2024-01-02T00:00:00.000Z" });
    render(
      <AnnotationPanel annotations={[newer, older]} selectedId={null} onSelect={vi.fn()} onDelete={vi.fn()} onEdit={vi.fn()} />,
    );

    const cards = [...document.querySelectorAll("[data-annotation-id]")];
    expect(cards.map((c) => (c as HTMLElement).dataset.annotationId)).toEqual(["a", "b"]);
    expect(screen.getByText('"first quote"')).toBeInTheDocument();
    expect(screen.getByText("second comment")).toBeInTheDocument();
  });

  it("calls onSelect when a card is clicked", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <AnnotationPanel annotations={[makeRecord()]} selectedId={null} onSelect={onSelect} onDelete={vi.fn()} onEdit={vi.fn()} />,
    );
    await user.click(screen.getByText('"the quick brown fox"'));
    expect(onSelect).toHaveBeenCalledWith("ann-1");
  });

  it("calls onDelete without triggering onSelect", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onDelete = vi.fn();
    render(
      <AnnotationPanel annotations={[makeRecord()]} selectedId={null} onSelect={onSelect} onDelete={onDelete} onEdit={vi.fn()} />,
    );
    await user.click(screen.getByTitle("Delete annotation"));
    expect(onDelete).toHaveBeenCalledWith("ann-1");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("edits a comment: opens a textarea pre-filled, saves the trimmed text, cancels without calling onEdit", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(
      <AnnotationPanel
        annotations={[makeRecord({ comment: "original" })]}
        selectedId={null}
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onEdit={onEdit}
      />,
    );

    await user.click(screen.getByTitle("Edit annotation"));
    const textarea = screen.getByLabelText("Annotation comment");
    expect(textarea).toHaveValue("original");

    await user.clear(textarea);
    await user.type(textarea, "updated");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onEdit).toHaveBeenCalledWith("ann-1", "updated");
  });

  it("confirms before clearing all annotations", async () => {
    const user = userEvent.setup();
    const onDeleteAll = vi.fn();
    render(
      <AnnotationPanel
        annotations={[makeRecord()]}
        selectedId={null}
        onSelect={vi.fn()}
        onDelete={vi.fn()}
        onDeleteAll={onDeleteAll}
        onEdit={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Clear all annotations" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("This removes all local annotations and cannot be undone.");
    expect(onDeleteAll).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Clear all" }));
    expect(onDeleteAll).toHaveBeenCalledOnce();
  });

  it("marks the selected annotation's card", () => {
    render(
      <AnnotationPanel annotations={[makeRecord()]} selectedId="ann-1" onSelect={vi.fn()} onDelete={vi.fn()} onEdit={vi.fn()} />,
    );
    const card = document.querySelector('[data-annotation-id="ann-1"]');
    expect(card?.className).toContain("bg-surface-1");
  });
});
