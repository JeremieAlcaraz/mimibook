import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button, buttonVariants } from "./button";

const VARIANTS = ["default", "destructive", "success", "outline", "secondary", "ghost", "link"] as const;
const SIZES = ["default", "xxs", "xs", "sm", "lg", "icon"] as const;

describe("Button", () => {
  it("renders every variant as an enabled button", () => {
    render(
      <>
        {VARIANTS.map((variant) => (
          <Button key={variant} variant={variant}>
            {variant}
          </Button>
        ))}
      </>,
    );

    for (const variant of VARIANTS) {
      expect(screen.getByRole("button", { name: variant })).toBeEnabled();
    }
  });

  it("applies the token-driven class for each variant and size", () => {
    const expectedVariantClass = {
      default: "bg-primary",
      destructive: "bg-destructive",
      success: "bg-success",
      outline: "border-input",
      secondary: "bg-secondary",
      ghost: "hover:bg-accent",
      link: "text-primary",
    } as const;
    for (const variant of VARIANTS) {
      expect(buttonVariants({ variant })).toContain(expectedVariantClass[variant]);
    }

    const expectedSizeClass = {
      default: "h-9",
      xxs: "h-6",
      xs: "h-7",
      sm: "h-8",
      lg: "h-10",
      icon: "size-9",
    } as const;
    for (const size of SIZES) {
      expect(buttonVariants({ size })).toContain(expectedSizeClass[size]);
    }
  });

  it("merges a caller className over the variant class instead of duplicating it", () => {
    render(<Button className="bg-success">merged</Button>);
    const button = screen.getByRole("button", { name: "merged" });
    expect(button.classList.contains("bg-success")).toBe(true);
    // twMerge drops the conflicting base color but keeps the non-conflicting
    // hover utility, so only the exact `bg-primary` class is gone.
    expect(button.classList.contains("bg-primary")).toBe(false);
    expect(button.classList.contains("hover:bg-primary/90")).toBe(true);
  });

  it("renders icon slots on both sides, hidden from assistive tech", () => {
    render(
      <Button iconLeft={<span data-testid="left" />} iconRight={<span data-testid="right" />}>
        labelled
      </Button>,
    );

    const button = screen.getByRole("button", { name: "labelled" });
    const slots = button.querySelectorAll("[data-slot='button-icon']");
    expect(slots).toHaveLength(2);
    expect(slots[0]).toHaveAttribute("data-side", "left");
    expect(slots[1]).toHaveAttribute("data-side", "right");
    for (const slot of slots) {
      expect(slot).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("fires onClick when enabled and stays silent when disabled", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>click me</Button>);

    await user.click(screen.getByRole("button", { name: "click me" }));
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button onClick={onClick} disabled>
        click me
      </Button>,
    );
    await user.click(screen.getByRole("button", { name: "click me" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("supports Base UI polymorphism through the render prop", () => {
    // Base UI keeps *button* semantics whatever element you render: an anchor
    // must opt out of the native-button assumption with `nativeButton={false}`,
    // and is still exposed as role="button". For a real navigation link, put
    // `buttonVariants()` on a plain <a> instead of using this component.
    render(
      <Button render={<a href="https://example.test" />} nativeButton={false}>
        link out
      </Button>,
    );
    const rendered = screen.getByRole("button", { name: "link out" });
    expect(rendered.tagName).toBe("A");
    expect(rendered).toHaveAttribute("href", "https://example.test");
    expect(rendered.className).toContain("bg-primary");
  });

  it("styles a plain anchor through buttonVariants without touching link semantics", () => {
    render(
      <a href="#gallery" className={buttonVariants({ variant: "link", size: "sm" })}>
        real link
      </a>,
    );
    const link = screen.getByRole("link", { name: "real link" });
    expect(link.className).toContain("text-primary");
    expect(link.className).toContain("h-8");
  });
});
