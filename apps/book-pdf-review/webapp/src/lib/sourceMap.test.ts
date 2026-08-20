import { describe, expect, it } from "vitest";
import { bestBlockForPageText, filesForPageText, normalize, orderedFiles, type SourceBlock } from "./sourceMap";

const BLOCKS: SourceBlock[] = [
  {
    id: "a-b1",
    file: "book/manuscript/chapters/01-a.md",
    chapter_order: 2,
    block_index: 1,
    text: "Second page for pagination",
    normalized: "second page for pagination",
  },
  {
    id: "b-b1",
    file: "book/manuscript/chapters/00-b.md",
    chapter_order: 1,
    block_index: 1,
    text: "PDF Review test fixture",
    normalized: "pdf review test fixture",
  },
];

describe("normalize", () => {
  it("lowercases, collapses whitespace, and strips punctuation", () => {
    expect(normalize("  Hello,   World!  ")).toBe("hello world");
  });

  it("folds curly quotes and dashes to their plain equivalents", () => {
    expect(normalize("It’s a “test” — really")).toBe("it's a \"test\" - really");
  });
});

describe("orderedFiles", () => {
  it("dedupes files and sorts by chapter_order regardless of block order", () => {
    expect(orderedFiles(BLOCKS)).toEqual([
      "book/manuscript/chapters/00-b.md",
      "book/manuscript/chapters/01-a.md",
    ]);
  });
});

describe("bestBlockForPageText", () => {
  it("returns the strongest single block without a multi-block range search", () => {
    expect(bestBlockForPageText(normalize("PDF Review test fixture"), BLOCKS)?.id).toBe("b-b1");
  });

  it("returns null below the page-context confidence threshold", () => {
    expect(bestBlockForPageText("unrelated words", BLOCKS)).toBeNull();
  });
});

describe("filesForPageText", () => {
  it("matches a file whose block's words mostly appear in the page text", () => {
    const pageText = normalize("PDF Review test fixture");
    expect(filesForPageText(pageText, BLOCKS)).toEqual(["book/manuscript/chapters/00-b.md"]);
  });

  it("matches even when the text layer drops spaces between words", () => {
    const pageText = normalize("pdfreviewtestfixture");
    expect(filesForPageText(pageText, BLOCKS)).toEqual(["book/manuscript/chapters/00-b.md"]);
  });

  it("matches nothing when the page text is unrelated", () => {
    expect(filesForPageText("completely unrelated content", BLOCKS)).toEqual([]);
  });
});
