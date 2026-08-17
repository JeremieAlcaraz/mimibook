// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { computeCoverGeometry } from "../domain/coverGeometry";
import { App } from "./App";

afterEach(cleanup);

describe("App", () => {
  it("starts from the audited 204-page example and exposes printer geometry", () => {
    render(<App />);

    expect(screen.getByRole("heading", { name: "Couverture" })).toBeInTheDocument();
    expect(screen.getByLabelText("Pages intérieures")).toHaveValue("204");
    expect(screen.getByRole("status")).toHaveTextContent("204 pages");
    expect(screen.getByTestId("cover-preview")).toHaveAttribute(
      "viewBox",
      `0 0 ${computeCoverGeometry("lulu-pocketbook-paperback", 204).canvas.width.points} 512.64`,
    );
  });

  it("recomputes the spread when a keyboard user changes page count", async () => {
    const user = userEvent.setup();
    render(<App />);
    const input = screen.getByLabelText("Pages intérieures");

    await user.clear(input);
    await user.type(input, "205");

    expect(screen.getByRole("status")).toHaveTextContent("205 pages");
    expect(screen.getByTestId("cover-preview")).toHaveAttribute(
      "viewBox",
      `0 0 ${computeCoverGeometry("lulu-pocketbook-paperback", 205).canvas.width.points} 512.64`,
    );
  });

  it("suspends preview and announces an invalid page count without crashing", async () => {
    const user = userEvent.setup();
    render(<App />);
    const input = screen.getByLabelText("Pages intérieures");

    await user.clear(input);
    await user.type(input, "31");

    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("au moins 32 pages");
    expect(screen.queryByTestId("cover-preview")).not.toBeInTheDocument();
    expect(screen.getByText("Aperçu suspendu")).toBeInTheDocument();
  });

  it("restores valid geometry when the page count becomes valid again", async () => {
    const user = userEvent.setup();
    render(<App />);
    const input = screen.getByLabelText("Pages intérieures");

    await user.clear(input);
    await user.type(input, "85");

    expect(input).toHaveValue("85");
    expect(screen.getByText("Texte possible sur le dos")).toBeInTheDocument();
    expect(screen.getByTestId("cover-preview")).toBeInTheDocument();
  });

  it("toggles trim and safety overlays independently", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("checkbox", { name: "Coupe" }));
    expect(screen.queryByTestId("trim-guides")).not.toBeInTheDocument();
    expect(screen.getByTestId("safe-area-guides")).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: "Zones sûres" }));
    expect(screen.queryByTestId("safe-area-guides")).not.toBeInTheDocument();
  });

  it("keeps the first interactive control reachable by keyboard", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.tab();
    expect(screen.getByLabelText("Pages intérieures")).toHaveFocus();
  });
});
