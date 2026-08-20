import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { SparklesIcon } from "./sparkles-icon";

describe("SparklesIcon", () => {
  it("renders the three sparkle groups as an inline currentColor svg", () => {
    const { container } = render(<SparklesIcon />);

    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute("viewBox", "0 0 128 128");
    expect(container.querySelectorAll("g")).toHaveLength(3);
    for (const path of container.querySelectorAll("path")) {
      expect(path).toHaveAttribute("fill", "currentColor");
    }
  });

  it("applies the default size class and keeps a caller className", () => {
    const { container, rerender } = render(<SparklesIcon />);
    expect(container.querySelector("svg")?.getAttribute("class")).toBe("w-3 h-3 flex-shrink-0");

    rerender(<SparklesIcon className="size-4 text-primary" />);
    expect(container.querySelector("svg")?.getAttribute("class")).toBe(
      "size-4 text-primary flex-shrink-0",
    );
  });

  it("only injects the idle animation when animated is set", () => {
    const { container, rerender } = render(<SparklesIcon />);
    expect(container.querySelector("style")).toBeNull();
    expect(container.querySelector("g")?.getAttribute("style")).toBeNull();

    rerender(<SparklesIcon animated />);
    expect(container.querySelector("style")?.textContent).toContain("@keyframes sparkle-idle");
    for (const group of container.querySelectorAll("g")) {
      expect(group.getAttribute("style")).toContain("sparkle-idle");
    }
  });
});
