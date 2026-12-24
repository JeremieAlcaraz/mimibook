import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assessReliability, findBestMatch } from "./annotationMatch";
import { normalize, type SourceBlock } from "./sourceMap";
import type { SelectionMeta } from "./textSelection";

const BLOCKS: SourceBlock[] = [
  {
    id: "a-b1",
    file: "book/manuscript/chapters/00-a.md",
    chapter_order: 1,
    block_index: 1,
    text: "PDF Review test fixture",
    normalized: "pdf review test fixture",
    line_start: 3,
    line_end: 3,
  },
  {
    id: "a-b2",
    file: "book/manuscript/chapters/00-a.md",
    chapter_order: 1,
    block_index: 2,
    text: "Second page for pagination",
    normalized: "second page for pagination",
    line_start: 5,
    line_end: 6,
  },
];

const MULTI_BLOCKS: SourceBlock[] = [
  {
    id: "a-b3",
    file: "book/manuscript/chapters/00-a.md",
    chapter_order: 1,
    block_index: 3,
    text: "First source block ends here.",
    normalized: "first source block ends here",
    line_start: 10,
    line_end: 11,
  },
  {
    id: "a-b4",
    file: "book/manuscript/chapters/00-a.md",
    chapter_order: 1,
    block_index: 4,
    text: "Second source block starts here.",
    normalized: "second source block starts here",
    line_start: 13,
    line_end: 14,
  },
];

const LONG_MULTI_BLOCKS: SourceBlock[] = Array.from({ length: 8 }, (_, index) => ({
  id: `long-b${index + 1}`,
  file: "book/manuscript/chapters/long.md",
  chapter_order: 1,
  block_index: index + 1,
  text: `Long source block ${index + 1}.`,
  normalized: `long source block ${index + 1}`,
}));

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

/**
 * Blocks of a committed chapter, split like `iter_blocks` in
 * scripts/build_blocks.py. The generated source-map.json is not in Git, so
 * the test reads the manuscript it is built from.
 */
function manuscriptBlocks(chapter: string): SourceBlock[] {
  const file = `books/le-monde-va-vite-pas-nous/manuscript/chapters/${chapter}`;
  const lines = readFileSync(resolve(process.cwd(), "../../..", file), "utf8").split("\n");
  const blocks: SourceBlock[] = [];
  let start = 0;
  for (let index = 0; index <= lines.length; index += 1) {
    if (lines[index]?.trim()) continue;
    const text = lines.slice(start, index).join("\n").trim();
    if (text && !text.startsWith("<!--")) {
      const blockIndex = blocks.length + 1;
      blocks.push({
        id: `${chapter.replace(/\.md$/, "")}-b${String(blockIndex).padStart(4, "0")}`,
        file,
        chapter_order: 1,
        block_index: blockIndex,
        text,
        normalized: normalize(text),
        line_start: start + 1,
        line_end: index,
      });
    }
    start = index + 1;
  }
  return blocks;
}

describe("findBestMatch", () => {
  it("returns the block whose normalized text best overlaps the quote", () => {
    const match = findBestMatch("PDF Review test fixture", BLOCKS);
    expect(match).toEqual({ file: BLOCKS[0]?.file, block_id: "a-b1", line_start: 3, line_end: 3, score: 1 });
  });

  it("returns null when no block clears the match threshold", () => {
    expect(findBestMatch("completely unrelated content", BLOCKS)).toBeNull();
  });

  it("returns null for an empty quote", () => {
    expect(findBestMatch("", BLOCKS)).toBeNull();
  });

  it("matches the real long introduction range across PDF-style hyphenation", () => {
    const blocks = manuscriptBlocks("00-introduction-avant-meme-de-sortir-du-lit.md")
      .filter((block) => block.block_index >= 15 && block.block_index <= 23);
    expect(blocks).toHaveLength(9);
    expect(blocks.some((block) => block.text.includes("frustrations"))).toBe(true);
    const quote = blocks.map((block) => block.text).join("\n").replace("frustrations", "frustra-\ntions");
    const match = findBestMatch(quote, blocks);

    expect(match?.match_type).toBe("multi_block");
    expect(match?.block_ids).toEqual(blocks.map((block) => block.id));
    expect(match?.line_start).toBe(blocks[0]?.line_start);
    expect(match?.line_end).toBe(blocks.at(-1)?.line_end);
  });

  it("handles a contiguous range longer than six blocks", () => {
    const quote = LONG_MULTI_BLOCKS.map((block) => block.text).join(" ");
    const match = findBestMatch(quote, LONG_MULTI_BLOCKS);
    expect(match?.match_type).toBe("multi_block");
    expect(match?.block_ids).toEqual(LONG_MULTI_BLOCKS.map((block) => block.id));
  });

  it("returns a contiguous multi-block match instead of a partial single block", () => {
    const match = findBestMatch("First source block ends here. Second source block starts here.", MULTI_BLOCKS);
    expect(match).toEqual({
      file: "book/manuscript/chapters/00-a.md",
      block_id: "a-b3",
      block_ids: ["a-b3", "a-b4"],
      blocks: [
        { id: "a-b3", line_start: 10, line_end: 11 },
        { id: "a-b4", line_start: 13, line_end: 14 },
      ],
      match_type: "multi_block",
      line_start: 10,
      line_end: 14,
      score: 1,
    });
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

  it("flags multi-block matches for verification", () => {
    const result = assessReliability({ file: "f.md", block_id: "b1", block_ids: ["b1", "b2"], match_type: "multi_block", score: 1 }, "quote", meta());
    expect(result.status).toBe("verify");
    expect(result.warnings[0]).toContain("spans 2 adjacent blocks");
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
