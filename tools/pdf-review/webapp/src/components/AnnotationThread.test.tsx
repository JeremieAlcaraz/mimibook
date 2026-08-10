import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AnnotationThread } from "./AnnotationThread";

const thread = { annotationId: "ann-1", status: "open" as const, messages: [] };

describe("AnnotationThread", () => {
  it("adds a note and changes the lightweight workflow status", () => {
    const onAddMessage = vi.fn();
    const onStatusChange = vi.fn();
    render(
      <AnnotationThread
        thread={thread}
        onAddMessage={onAddMessage}
        onAskAgent={vi.fn()}
        onStatusChange={onStatusChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Thread/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Thread message" }), { target: { value: "Please inspect this." } });
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    expect(onAddMessage).toHaveBeenCalledWith("Please inspect this.");

    fireEvent.change(screen.getByRole("combobox", { name: "Annotation status" }), { target: { value: "human_verified" } });
    expect(onStatusChange).toHaveBeenCalledWith("human_verified");
  });
});
