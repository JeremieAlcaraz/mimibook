import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import App from "./App";

describe("App scaffold", () => {
  it("renders the bootstrap confirmation heading", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Workspace bootstrapped" })).toBeInTheDocument();
  });
});
