import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { LayoutModeSelector } from "./LayoutModeSelector";

describe("LayoutModeSelector", () => {
  it("exposes the two real compositions and selects one with the keyboard", async () => {
    const onChange = vi.fn();
    render(<LayoutModeSelector value="book" onChange={onChange} />);

    const book = screen.getByRole("button", { name: "Livre Pocket" });
    const work = screen.getByRole("button", { name: "Travail A4" });
    expect(book).toHaveAttribute("aria-pressed", "true");
    expect(work).toHaveAttribute("aria-pressed", "false");

    work.focus();
    await userEvent.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith("work");
  });

  it("disables work mode when an explicit external PDF has no A4 companion", () => {
    render(<LayoutModeSelector value="book" workAvailable={false} onChange={() => undefined} />);
    expect(screen.getByRole("button", { name: "Travail A4" })).toBeDisabled();
  });

  it("explains which composition is canonical", () => {
    render(<LayoutModeSelector value="work" onChange={() => undefined} />);
    expect(screen.getByRole("button", { name: "Travail A4" })).toHaveAttribute(
      "title",
      expect.stringContaining("relecture"),
    );
    expect(screen.getByRole("button", { name: "Livre Pocket" })).toHaveAttribute(
      "title",
      expect.stringContaining("canonique"),
    );
  });
});
