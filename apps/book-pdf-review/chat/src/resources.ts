import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

import { ChatContextValidationError, ChatResourceNotFoundError } from "@jeremie/chat-core";
import { z } from "zod";

import { normalizeVisualContext, visualContextSchema, type VisualContext } from "./visual-context.js";

export const pdfReviewResourceSchema = z.object({
  pageNumber: z.number().int().positive().max(10_000),
  visibleText: z.string().max(6_000),
  selectedText: z.string().max(2_000).default(""),
  sourceBlockIds: z.array(z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/)).max(12)
    .refine((ids) => new Set(ids).size === ids.length, "Source block IDs must be unique."),
  visualContext: visualContextSchema.optional(),
}).strict();

export type PdfReviewResource = z.infer<typeof pdfReviewResourceSchema>;

type SourceMapBlock = {
  id: string;
  file: string;
  line_start: number;
  line_end: number;
};

type SourceMapDocument = { blocks: SourceMapBlock[] };

export type CanonicalReviewBlock = {
  id: string;
  text: string;
};

export type PdfReviewContext = {
  pageNumber: number;
  visibleText: string;
  selectedText: string;
  visualContext: VisualContext;
  sourceBlocks: CanonicalReviewBlock[];
  reviewWorkflow: string;
  voiceGuide: string;
};

const MAX_CANONICAL_SOURCE_CHARS = 12_000;
const MAX_VOICE_GUIDE_CHARS = 12_000;

function reviewPhaseContract(workflow: string): string {
  const frontMatter = workflow.match(/^---\n[\s\S]*?\n---/)?.[0] ?? "current_phase: review";
  const phaseSection = workflow.match(/## Phase active : review[\s\S]*?(?=\n## )/)?.[0];
  if (!phaseSection) throw new ChatContextValidationError("The review workflow does not declare its active review phase.");
  return `${frontMatter}\n\n${phaseSection}`;
}

function boundedVoiceGuide(voice: string): string {
  return voice
    .replace(/^# book\/project\/voice\.md[^\n]*\n/, "# Guide de voix canonique\n")
    .slice(0, MAX_VOICE_GUIDE_CHARS);
}

export function inside(parent: string, candidate: string): boolean {
  const path = relative(parent, candidate);
  return path === "" || (!path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path));
}

function canonicalLines(markdown: string, start: number, end: number): string {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
    throw new ChatContextValidationError("The canonical source map contains invalid line bounds.");
  }
  const lines = markdown.split(/\r?\n/);
  if (end > lines.length) {
    throw new ChatContextValidationError("The canonical source map points beyond its Markdown file.");
  }
  return lines.slice(start - 1, end).join("\n").trim();
}

export async function loadCanonicalReviewContext(
  repoRoot: string,
  resource: PdfReviewResource,
  bookRoot = resolve(repoRoot, "book"),
  publicRoot = resolve(repoRoot, "apps", "book-pdf-review", "public"),
): Promise<PdfReviewContext> {
  const chaptersRoot = resolve(bookRoot, "manuscript", "chapters");
  const sourceMapPath = resolve(publicRoot, "source-map.json");
  let sourceMap: SourceMapDocument;
  try {
    sourceMap = JSON.parse(await readFile(sourceMapPath, "utf8")) as SourceMapDocument;
  } catch (error) {
    throw new ChatContextValidationError("The canonical source map is unavailable.", { cause: error });
  }
  if (!Array.isArray(sourceMap.blocks)) {
    throw new ChatContextValidationError("The canonical source map is invalid.");
  }

  const byId = new Map(sourceMap.blocks.map((block) => [block.id, block]));
  const fileCache = new Map<string, string>();
  const sourceBlocks: CanonicalReviewBlock[] = [];
  let remaining = MAX_CANONICAL_SOURCE_CHARS;

  for (const id of resource.sourceBlockIds) {
    const block = byId.get(id);
    if (!block) throw new ChatResourceNotFoundError("A requested source block does not exist.");
    const filePath = resolve(repoRoot, block.file);
    if (!inside(chaptersRoot, filePath)) {
      throw new ChatContextValidationError("A canonical source block points outside the manuscript chapters.");
    }
    let markdown = fileCache.get(filePath);
    if (markdown === undefined) {
      try {
        markdown = await readFile(filePath, "utf8");
      } catch (error) {
        throw new ChatContextValidationError("A canonical Markdown source is unavailable.", { cause: error });
      }
      fileCache.set(filePath, markdown);
    }
    const text = canonicalLines(markdown, block.line_start, block.line_end).slice(0, remaining);
    if (text) sourceBlocks.push({ id, text });
    remaining -= text.length;
    if (remaining <= 0) break;
  }

  const [reviewWorkflow, voiceGuide] = await Promise.all([
    readFile(resolve(bookRoot, "project", "workflows.md"), "utf8"),
    readFile(resolve(bookRoot, "project", "voice.md"), "utf8"),
  ]).catch((error: unknown) => {
    throw new ChatContextValidationError("The review guidance is unavailable.", { cause: error });
  });

  return {
    pageNumber: resource.pageNumber,
    visibleText: resource.visibleText,
    selectedText: resource.selectedText,
    visualContext: normalizeVisualContext(resource.visualContext),
    sourceBlocks,
    reviewWorkflow: reviewPhaseContract(reviewWorkflow),
    voiceGuide: boundedVoiceGuide(voiceGuide),
  };
}
