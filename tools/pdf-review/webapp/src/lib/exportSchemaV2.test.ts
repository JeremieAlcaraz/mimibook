import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAnnotationRecord, buildExportPayload, copyExport, downloadExport } from "./exportSchemaV2";
import type { SourceBlock } from "./sourceMap";
import type { SelectionMeta } from "./textSelection";

const BLOCKS: SourceBlock[] = [
  {
    id: "a-b0",
    file: "book/manuscript/chapters/00-a.md",
    chapter_order: 1,
    block_index: 0,
    text: "Intro block before",
    normalized: "intro block before",
    line_start: 1,
    line_end: 1,
  },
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
    text: "Block after",
    normalized: "block after",
    line_start: 5,
    line_end: 6,
  },
];

function meta(overrides: Partial<SelectionMeta> = {}): SelectionMeta {
  return {
    pages: [1],
    page_start: 1,
    page_end: 1,
    page_count: 1,
    char_count: 24,
    rects: [],
    ...overrides,
  };
}

function mountTextLayer(pageNumber: number, text: string) {
  const layer = document.createElement("div");
  layer.className = "textLayer";
  layer.dataset.pageNumber = String(pageNumber);
  const span = document.createElement("span");
  span.textContent = text;
  layer.appendChild(span);
  document.body.appendChild(layer);
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("buildAnnotationRecord", () => {
  it("assembles a schema v2 record with a real match and before/after source context", () => {
    mountTextLayer(1, "PDF Review test fixture");
    const record = buildAnnotationRecord({
      id: "ann-1",
      quote: "PDF Review test fixture",
      comment: "needs a citation",
      meta: meta(),
      blocks: BLOCKS,
    });

    expect(record.schema_version).toBe(2);
    expect(record.id).toBe("ann-1");
    expect(record.quote).toBe("PDF Review test fixture");
    expect(record.comment).toBe("needs a citation");
    expect(record.source).toEqual({
      file: "book/manuscript/chapters/00-a.md",
      block_id: "a-b1",
      line_start: 3,
      line_end: 3,
      score: 1,
    });
    expect(record.source_context).toEqual({
      file: "book/manuscript/chapters/00-a.md",
      before: [{ id: "a-b0", text: "Intro block before", line_start: 1, line_end: 1 }],
      matched: [{ id: "a-b1", text: "PDF Review test fixture", line_start: 3, line_end: 3 }],
      after: [{ id: "a-b2", text: "Block after", line_start: 5, line_end: 6 }],
    });
    expect(record.reliability.status).toBe("reliable");
    expect(record.agent_instructions).toEqual({ verify_before_editing: false, warnings: [] });
    expect(record.visual_context).toBeNull();
    expect(record.pdf_context.pages).toEqual([{ page: 1, text_excerpt: "PDF Review test fixture" }]);
  });

  it("exports all matched source blocks and warns for a multi-block quote", () => {
    const blocks: SourceBlock[] = [
      { id: "range-b1", file: "book/manuscript/chapters/range.md", chapter_order: 1, block_index: 1, text: "First source block ends here.", normalized: "first source block ends here", line_start: 10, line_end: 11 },
      { id: "range-b2", file: "book/manuscript/chapters/range.md", chapter_order: 1, block_index: 2, text: "Second source block starts here.", normalized: "second source block starts here", line_start: 13, line_end: 14 },
    ];
    const record = buildAnnotationRecord({
      id: "ann-range",
      quote: "First source block ends here. Second source block starts here.",
      comment: "cross block",
      meta: meta(),
      blocks,
    });
    expect(record.source?.match_type).toBe("multi_block");
    expect(record.source?.block_ids).toEqual(["range-b1", "range-b2"]);
    expect(record.source?.line_start).toBe(10);
    expect(record.source?.line_end).toBe(14);
    expect(record.source?.blocks).toEqual([
      { id: "range-b1", line_start: 10, line_end: 11 },
      { id: "range-b2", line_start: 13, line_end: 14 },
    ]);
    expect(record.source_context?.matched.map((block) => block.id)).toEqual(["range-b1", "range-b2"]);
    expect(record.reliability.status).toBe("verify");
    expect(record.agent_instructions.verify_before_editing).toBe(true);
  });

  it("marks the record unsupported when nothing matches, with no source context", () => {
    const record = buildAnnotationRecord({
      id: "ann-2",
      quote: "completely unrelated content",
      comment: "hm",
      meta: meta(),
      blocks: BLOCKS,
    });
    expect(record.source).toBeNull();
    expect(record.source_context).toBeNull();
    expect(record.reliability.status).toBe("unsupported");
    expect(record.agent_instructions.verify_before_editing).toBe(true);
  });
});

describe("buildExportPayload", () => {
  it("wraps the annotation list with schema_version, timestamp, and count", () => {
    const record = buildAnnotationRecord({
      id: "ann-1",
      quote: "quote",
      comment: "comment",
      meta: meta(),
      blocks: [],
    });
    const payload = buildExportPayload([record]);
    expect(payload.schema_version).toBe(2);
    expect(payload.annotation_count).toBe(1);
    expect(payload.annotations).toEqual([record]);
    expect(() => new Date(payload.exported_at).toISOString()).not.toThrow();
  });

  it("identifies the active real composition when requested by the viewer", () => {
    expect(buildExportPayload([], "book")).toMatchObject({
      layout_profile: "book",
      source_pdf: "public/book.pdf",
    });
    expect(buildExportPayload([], "work")).toMatchObject({
      layout_profile: "work",
      source_pdf: "public/work.pdf",
    });
  });
});

describe("copyExport", () => {
  it("copies the same JSON payload used by download", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    await copyExport([]);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('"schema_version": 2'));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('"annotation_count": 0'));
  });
});

describe("downloadExport", () => {
  it("creates a blob URL, clicks a download link, then revokes the URL", () => {
    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    downloadExport([]);

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock");

    clickSpy.mockRestore();
    vi.unstubAllGlobals();
  });
});
