// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { computeCoverGeometry } from "../domain/coverGeometry";
import { App } from "./App";

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

  it("keeps final-image mode unavailable until a generated composite is loaded", () => {
    render(<App />);

    expect(screen.getByRole("button", { name: "Modifier" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Voir l’image finale" })).toBeDisabled();
    expect(screen.getByText("Image finale absente")).toBeInTheDocument();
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

  it("adds, edits, moves, and persists a semantic text element", async () => {
    const user = userEvent.setup();
    const view = render(<App />);

    await user.click(screen.getByRole("button", { name: "+ Texte" }));
    const textarea = screen.getByLabelText("Texte");
    await user.clear(textarea);
    await user.type(textarea, "Titre persistant");
    const canvasElement = screen.getByRole("button", { name: "Texte, première" });
    canvasElement.focus();
    await user.keyboard("{ArrowRight}{ArrowDown}");

    await waitFor(() => expect(window.localStorage.getItem("book-cover:workspace:v2")).toContain("Titre persistant"));
    view.unmount();
    render(<App />);

    expect(screen.getByText("Titre persistant")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Texte, première" })).toBeInTheDocument();
  });

  it("moves a selected element with pointer input", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "+ Texte" }));
    const element = screen.getByRole("button", { name: "Texte, première" });
    const svg = screen.getByTestId("cover-preview");
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, top: 0, left: 0, right: 667, bottom: 513, width: 667, height: 513, toJSON: () => ({}),
    });
    Object.defineProperty(element, "setPointerCapture", { value: vi.fn() });

    fireEvent.pointerDown(element, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(element, { pointerId: 1, clientX: 120, clientY: 110 });
    fireEvent.pointerUp(element, { pointerId: 1 });

    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem("book-cover:workspace:v2")!);
      expect(stored.content.frontCover[0].frame.x).toBeGreaterThan(0.2);
      expect(stored.content.frontCover[0].frame.y).toBeGreaterThan(0.2);
    });
  });

  it("imports and persists an embedded image asset", async () => {
    const user = userEvent.setup();
    render(<App />);
    const file = new File([new Uint8Array([137, 80, 78, 71])], "cover.png", { type: "image/png" });
    if (!("arrayBuffer" in file)) {
      Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([137, 80, 78, 71]).buffer });
    }

    await user.upload(screen.getByLabelText("Importer une image"), file);

    await waitFor(() => expect(screen.getByRole("button", { name: "cover.png, première" })).toBeInTheDocument());
    expect(window.localStorage.getItem("book-cover:workspace:v2")).toContain("data:image/png;base64,");
  });

  it("prevents adding new spine text when the current spine is ineligible", async () => {
    const user = userEvent.setup();
    render(<App />);
    const pageCount = screen.getByLabelText("Pages intérieures");
    await user.clear(pageCount);
    await user.type(pageCount, "80");
    await user.selectOptions(screen.getByLabelText("Ajouter sur"), "spine");

    expect(screen.getByRole("button", { name: "+ Texte" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "+ Image" })).toBeEnabled();
  });

  it("enforces the spine text rule after moving an element to the spine", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "+ Texte" }));
    await user.selectOptions(screen.getByLabelText("Région"), "spine");
    const pageCount = screen.getByLabelText("Pages intérieures");
    await user.clear(pageCount);
    await user.type(pageCount, "80");

    expect(screen.getByText("Le texte n’est pas autorisé sur ce dos.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Texte, dos" })).toBeInTheDocument();
    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem("book-cover:workspace:v2")!);
      expect(stored.content.spine[0].rotationDegrees).toBe(0);
    });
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
