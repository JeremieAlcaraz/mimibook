import { describe, expect, it } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { ThemeProvider, useTheme } from "./ThemeProvider";

// Moved out of App.test.tsx when the mode-switch buttons were removed from
// the App scene (they belonged to the component gallery, not the real
// viewer chrome) — coverage for the switching logic itself belongs here.
describe("ThemeProvider", () => {
  it("applies the catppuccin theme class and toggles 'light' via setMode", async () => {
    const { result } = renderHook(() => useTheme(), {
      wrapper: ({ children }) => <ThemeProvider defaultMode="dark">{children}</ThemeProvider>,
    });

    expect(document.documentElement.classList.contains("theme-catppuccin")).toBe(true);
    expect(document.documentElement.classList.contains("light")).toBe(false);

    act(() => result.current.setMode("light"));

    await waitFor(() => {
      expect(document.documentElement.classList.contains("light")).toBe(true);
    });
    expect(result.current.resolvedMode).toBe("light");
  });
});
