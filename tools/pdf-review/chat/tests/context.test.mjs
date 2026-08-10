import assert from "node:assert/strict";
import test from "node:test";

import {
  VISIBLE_CONTEXT_LIMITS,
  buildVisibleContext,
  selectPrimaryVisiblePage,
} from "../../_legacy/context.js";

test("primary page selection is deterministic", () => {
  assert.equal(selectPrimaryVisiblePage([
    { pageNumber: 4, intersectionRatio: 0.4, visiblePixels: 400, distanceToCenter: 10 },
    { pageNumber: 5, intersectionRatio: 0.8, visiblePixels: 800, distanceToCenter: 40 },
  ]), 5);
  assert.equal(selectPrimaryVisiblePage([
    { pageNumber: 8, intersectionRatio: 0.5, visiblePixels: 500, distanceToCenter: 20 },
    { pageNumber: 7, intersectionRatio: 0.5, visiblePixels: 500, distanceToCenter: 20 },
  ]), 7);
});

test("visible context is bounded, deduplicated, and path-free", () => {
  const context = buildVisibleContext({
    pageNumber: 42,
    visibleText: `  ${"a".repeat(VISIBLE_CONTEXT_LIMITS.visibleText + 50)}  `,
    selectedText: " phrase   sélectionnée ".repeat(300),
    sourceBlockIds: ["chapter-04-b0012", "chapter-04-b0012", "/tmp/private.md", "chapter-04-b0013"],
  });
  assert.equal(context.pageNumber, 42);
  assert.equal(context.visibleText.length, VISIBLE_CONTEXT_LIMITS.visibleText);
  assert.ok(context.selectedText.length <= VISIBLE_CONTEXT_LIMITS.selectedText);
  assert.deepEqual(context.sourceBlockIds, ["chapter-04-b0012", "chapter-04-b0013"]);
  assert.doesNotMatch(JSON.stringify(context), /private\.md|\/tmp\//);
});

test("invalid or unavailable context uses safe empty values", () => {
  assert.deepEqual(buildVisibleContext({ pageNumber: -1, visibleText: null, selectedText: null, sourceBlockIds: null }), {
    pageNumber: null,
    visibleText: "",
    selectedText: "",
    sourceBlockIds: [],
  });
  assert.equal(selectPrimaryVisiblePage([]), null);
});
