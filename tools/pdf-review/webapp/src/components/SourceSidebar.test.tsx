import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SourceSidebar } from "./SourceSidebar";

const FILES = [
  "book/manuscript/chapters/00-introduction.md",
  "book/manuscript/chapters/01-pagination.md",
];

describe("SourceSidebar", () => {
  it("renders nothing when closed", () => {
    render(<SourceSidebar isOpen={false} files={FILES} highlightedFiles={[]} />);
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });

  it("lists files by their basename, in the given order", () => {
    render(<SourceSidebar isOpen files={FILES} highlightedFiles={[]} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["00-introduction.md", "01-pagination.md"]);
    expect(buttons[0]).toHaveAttribute("title", FILES[0]);
  });

  it("highlights the file(s) currently matching the visible page", () => {
    render(
      <SourceSidebar isOpen files={FILES} highlightedFiles={["book/manuscript/chapters/01-pagination.md"]} />,
    );
    expect(screen.getByRole("button", { name: "01-pagination.md" }).className).toContain(
      "text-primary",
    );
    expect(screen.getByRole("button", { name: "00-introduction.md" }).className).not.toContain(
      "text-primary",
    );
  });

  it("calls onSelectFile when a file is clicked", async () => {
    const user = userEvent.setup();
    const onSelectFile = vi.fn();
    render(<SourceSidebar isOpen files={FILES} highlightedFiles={[]} onSelectFile={onSelectFile} />);

    await user.click(screen.getByRole("button", { name: "00-introduction.md" }));
    expect(onSelectFile).toHaveBeenCalledWith(FILES[0]);
  });
});
