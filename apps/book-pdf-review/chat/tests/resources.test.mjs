import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { loadCanonicalReviewContext, pdfReviewResourceSchema } from "../dist/server/resources.js";

async function fixture(t, blocks = undefined) {
  const root = await mkdtemp(join(tmpdir(), "pdf-review-context-"));
  await mkdir(join(root, "apps/book-pdf-review/public"), { recursive: true });
  await mkdir(join(root, "book/manuscript/chapters"), { recursive: true });
  await mkdir(join(root, "book/project"), { recursive: true });
  await writeFile(join(root, "book/manuscript/chapters/chapter.md"), "# Titre\n\nTexte canonique.\nDernière ligne.\n");
  await writeFile(join(root, "book/project/workflows.md"), "---\ncurrent_phase: review\n---\n\n## Phase active : review\n\nHuman validation required.\n\n## Other section\n");
  await writeFile(join(root, "book/project/voice.md"), "Voix directe et tendre.\n");
  await writeFile(join(root, "apps/book-pdf-review/public/source-map.json"), JSON.stringify({
    blocks: blocks ?? [{ id: "chapter-b0001", file: "book/manuscript/chapters/chapter.md", line_start: 3, line_end: 4 }],
  }));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

const resource = {
  pageNumber: 42,
  visibleText: "Texte extrait du PDF.",
  selectedText: "Texte sélectionné.",
  sourceBlockIds: ["chapter-b0001"],
};

test("resource schema enforces bounded path-free browser input", () => {
  assert.deepEqual(pdfReviewResourceSchema.parse(resource), resource);
  assert.throws(() => pdfReviewResourceSchema.parse({ ...resource, visibleText: "x".repeat(6001) }));
  assert.throws(() => pdfReviewResourceSchema.parse({ ...resource, sourceBlockIds: ["chapter-b0001", "chapter-b0001"] }));
  assert.throws(() => pdfReviewResourceSchema.parse({ ...resource, sourceBlockIds: ["../../private.md"] }));
  assert.throws(() => pdfReviewResourceSchema.parse({ ...resource, file: "/tmp/private.md" }));
  const visualContext = {
    enabled: true,
    pages: [{pageNumber: 42, mediaType: "image/webp", filename: "pdf-review-page-42.webp", width: 800, height: 1100, bytes: 150000}],
  };
  assert.deepEqual(pdfReviewResourceSchema.parse({...resource, visualContext}).visualContext, visualContext);
  assert.throws(() => pdfReviewResourceSchema.parse({...resource, visualContext: {...visualContext, enabled: false}}));
});

test("canonical context reloads Markdown and review guidance from disk", async (t) => {
  const root = await fixture(t);
  const context = await loadCanonicalReviewContext(root, resource);
  assert.equal(context.pageNumber, 42);
  assert.deepEqual(context.visualContext, {enabled: false, pages: []});
  assert.deepEqual(context.sourceBlocks, [{ id: "chapter-b0001", text: "Texte canonique.\nDernière ligne." }]);
  assert.match(context.reviewWorkflow, /current_phase: review/);
  assert.match(context.voiceGuide, /directe et tendre/);
  assert.doesNotMatch(JSON.stringify(context), /book\/manuscript|chapter\.md/);
});

test("unknown IDs and canonical paths outside chapters are rejected", async (t) => {
  const root = await fixture(t);
  await assert.rejects(() => loadCanonicalReviewContext(root, { ...resource, sourceBlockIds: ["unknown-b0001"] }), /does not exist/);

  const escapedRoot = await fixture(t, [{ id: "chapter-b0001", file: "book/project/voice.md", line_start: 1, line_end: 1 }]);
  await assert.rejects(() => loadCanonicalReviewContext(escapedRoot, resource), /outside the manuscript chapters/);
});
