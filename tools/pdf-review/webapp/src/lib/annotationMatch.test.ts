import { describe, expect, it } from "vitest";
import { assessReliability, findBestMatch } from "./annotationMatch";
import type { SourceBlock } from "./sourceMap";
import type { SelectionMeta } from "./textSelection";

const BLOCKS: SourceBlock[] = [
  {
    id: "a-b1",
    file: "book/manuscript/chapters/00-a.md",
    chapter_order: 1,
    block_index: 1,
    text: "PDF Review test fixture",
    normalized: "pdf review test fixture",
  },
  {
    id: "a-b2",
    file: "book/manuscript/chapters/00-a.md",
    chapter_order: 1,
    block_index: 2,
    text: "Second page for pagination",
    normalized: "second page for pagination",
  },
];

function meta(overrides: Partial<SelectionMeta> = {}): SelectionMeta {
  return {
    pages: [1],
    page_start: 1,
    page_end: 1,
    page_count: 1,
    char_count: 10,
    rects: [],
    ...overrides,
  };
}

describe("findBestMatch", () => {
  it("returns the block whose normalized text best overlaps the quote", () => {
    const match = findBestMatch("PDF Review test fixture", BLOCKS);
    expect(match).toEqual({ file: BLOCKS[0]?.file, block_id: "a-b1", score: 1 });
  });

  it("returns null when no block clears the match threshold", () => {
    expect(findBestMatch("completely unrelated content", BLOCKS)).toBeNull();
  });

  it("returns null for an empty quote", () => {
    expect(findBestMatch("", BLOCKS)).toBeNull();
  });
});

describe("assessReliability", () => {
  it("is unsupported when there's no match", () => {
    expect(assessReliability(null, "quote", meta())).toEqual({
      status: "unsupported",
      warnings: ["No source match found."],
    });
  });

  it("is reliable for a high-confidence, single-page match", () => {
    const result = assessReliability({ file: "f.md", block_id: "b1", score: 0.95 }, "quote", meta());
    expect(result.status).toBe("reliable");
    expect(result.warnings).toEqual([]);
  });

  it("flags low-confidence matches for verification", () => {
    const result = assessReliability({ file: "f.md", block_id: "b1", score: 0.6 }, "quote", meta());
    expect(result.status).toBe("verify");
    expect(result.warnings[0]).toContain("Confidence is 0.60");
  });

  it("flags cross-page selections and escalates past 2 pages to unsupported", () => {
    const match = { file: "f.md", block_id: "b1", score: 0.95 };
    expect(assessReliability(match, "quote", meta({ page_count: 2 })).status).toBe("verify");
    expect(assessReliability(match, "quote", meta({ page_count: 3 })).status).toBe("unsupported");
  });

  it("flags very long selections, escalating further if also multi-page", () => {
    const match = { file: "f.md", block_id: "b1", score: 0.95 };
    const longQuote = "a".repeat(4001);
    expect(assessReliability(match, longQuote, meta({ page_count: 1 })).status).toBe("verify");
    expect(assessReliability(match, longQuote, meta({ page_count: 3 })).status).toBe("unsupported");
  });
});
