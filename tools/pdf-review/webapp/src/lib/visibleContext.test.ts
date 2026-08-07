import { describe, expect, it } from "vitest";
import { buildVisibleContext, selectPrimaryVisiblePage } from "./visibleContext";

describe("selectPrimaryVisiblePage", () => {
  it("picks the highest intersection ratio", () => {
    const page = selectPrimaryVisiblePage([
      { pageNumber: 1, intersectionRatio: 0.4, visiblePixels: 100, distanceToCenter: 10 },
      { pageNumber: 2, intersectionRatio: 0.9, visiblePixels: 50, distanceToCenter: 20 },
    ]);
    expect(page).toBe(2);
  });

  it("breaks ties by visible pixels, then distance to center, then page number", () => {
    const tiedByRatio = [
      { pageNumber: 2, intersectionRatio: 0.5, visiblePixels: 80, distanceToCenter: 5 },
      { pageNumber: 1, intersectionRatio: 0.5, visiblePixels: 120, distanceToCenter: 5 },
    ];
    expect(selectPrimaryVisiblePage(tiedByRatio)).toBe(1);
  });

  it("ignores non-intersecting or invalid entries", () => {
    expect(
      selectPrimaryVisiblePage([
        { pageNumber: 1, intersectionRatio: 0, visiblePixels: 0, distanceToCenter: 0 },
        { pageNumber: 0, intersectionRatio: 0.9, visiblePixels: 10, distanceToCenter: 0 },
      ]),
    ).toBeNull();
  });

  it("returns null for an empty list", () => {
    expect(selectPrimaryVisiblePage([])).toBeNull();
  });
});

describe("buildVisibleContext", () => {
  it("truncates text and dedupes/limits/validates source block ids", () => {
    const context = buildVisibleContext({
      pageNumber: 3,
      visibleText: "  hello   world  ",
      selectedText: "a".repeat(3000),
      sourceBlockIds: ["ok-id", "ok-id", "bad id!", "also.ok:1", "a".repeat(200)],
    });

    expect(context.pageNumber).toBe(3);
    expect(context.visibleText).toBe("hello world");
    expect(context.selectedText).toHaveLength(2000);
    expect(context.sourceBlockIds).toEqual(["ok-id", "also.ok:1"]);
  });

  it("nulls out a non-positive or non-integer page number", () => {
    expect(buildVisibleContext({ pageNumber: 0, visibleText: "", selectedText: "", sourceBlockIds: [] }).pageNumber).toBeNull();
    expect(buildVisibleContext({ pageNumber: null, visibleText: "", selectedText: "", sourceBlockIds: [] }).pageNumber).toBeNull();
  });

  it("caps sourceBlockIds at the configured limit", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `block-${i}`);
    expect(buildVisibleContext({ pageNumber: 1, visibleText: "", selectedText: "", sourceBlockIds: ids }).sourceBlockIds).toHaveLength(12);
  });
});
