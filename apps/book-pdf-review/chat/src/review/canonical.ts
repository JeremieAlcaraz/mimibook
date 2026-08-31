import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

import { z } from "zod";

import { reviewSourceCandidateSchema } from "./schema.js";

const execFileAsync = promisify(execFile);
const gitCommitSchema = z.string().trim().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

const sourceMapBlockSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/),
  file: z.string().min(1).max(512),
  line_start: z.number().int().positive(),
  line_end: z.number().int().positive(),
}).passthrough().refine((block) => block.line_end >= block.line_start, "Invalid source-map line range.");

const sourceMapSchema = z.object({
  version: z.number().int().positive(),
  blocks: z.array(sourceMapBlockSchema),
}).passthrough();

export const canonicalSourceReferenceSchema = z.object({
  score: z.number().min(0).max(1),
  matchType: z.enum(["single_block", "multi_block", "generated_toc_heading", "assisted"]),
  blockIds: z.array(z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/)).min(1).max(24)
    .refine((ids) => new Set(ids).size === ids.length, "Source block IDs must be unique."),
}).strict();

export type CanonicalSourceReference = z.infer<typeof canonicalSourceReferenceSchema>;
export type CanonicalSourceCandidate = z.infer<typeof reviewSourceCandidateSchema>;

export interface CanonicalSessionAnchors {
  pdf: {
    path: string;
    sha256: string;
    pageCount: number;
    byteSize: number;
  };
  source: {
    gitCommit: string;
    sourceMapVersion: number;
    sourceMapSha256: string;
  };
}

export interface ReviewCanonicalProvider {
  sessionAnchors(pageCount: number): Promise<CanonicalSessionAnchors>;
  sourceCandidate(reference: CanonicalSourceReference): Promise<CanonicalSourceCandidate>;
}

export class ReviewCanonicalError extends Error {
  override readonly name: string = "ReviewCanonicalError";
}

export class ReviewCanonicalUnavailableError extends ReviewCanonicalError {
  override readonly name: string = "ReviewCanonicalUnavailableError";
}

export class ReviewCanonicalReferenceError extends ReviewCanonicalError {
  override readonly name: string = "ReviewCanonicalReferenceError";
}

function sha256(content: Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

function inside(parent: string, candidate: string): boolean {
  const path = relative(parent, candidate);
  return path === "" || (!path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path));
}

async function readSourceMap(sourceMapPath: string): Promise<{
  bytes: Buffer;
  document: z.infer<typeof sourceMapSchema>;
}> {
  try {
    const bytes = await readFile(sourceMapPath);
    const document = sourceMapSchema.parse(JSON.parse(bytes.toString("utf8")));
    return { bytes, document };
  } catch (error) {
    throw new ReviewCanonicalUnavailableError("The canonical PDF source map is unavailable or invalid.", { cause: error });
  }
}

export function createReviewCanonicalProvider(
  repoRoot: string,
  bookRoot = resolve(repoRoot, "book"),
  publicRoot = resolve(repoRoot, "apps", "book-pdf-review", "public"),
  sourceCommit = process.env.PDF_REVIEW_SOURCE_COMMIT,
): ReviewCanonicalProvider {
  const pdfPath = resolve(publicRoot, "book.pdf");
  const sourceMapPath = resolve(publicRoot, "source-map.json");
  const chaptersRoot = resolve(bookRoot, "manuscript", "chapters");
  const relativePdfPath = relative(repoRoot, pdfPath).split("\\").join("/");

  return {
    async sessionAnchors(pageCountInput) {
      const pageCount = z.number().int().positive().max(10_000).parse(pageCountInput);
      try {
        const [pdfBytes, pdfStats, sourceMap, gitCommitInput] = await Promise.all([
          readFile(pdfPath),
          stat(pdfPath),
          readSourceMap(sourceMapPath),
          sourceCommit
            ? Promise.resolve(sourceCommit)
            : execFileAsync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).then(({ stdout }) => stdout),
        ]);
        const gitCommit = gitCommitSchema.parse(gitCommitInput);
        return {
          pdf: {
            path: relativePdfPath,
            sha256: sha256(pdfBytes),
            pageCount,
            byteSize: pdfStats.size,
          },
          source: {
            gitCommit,
            sourceMapVersion: sourceMap.document.version,
            sourceMapSha256: sha256(sourceMap.bytes),
          },
        };
      } catch (error) {
        if (error instanceof ReviewCanonicalError) throw error;
        throw new ReviewCanonicalUnavailableError("The canonical PDF review inputs are unavailable.", { cause: error });
      }
    },

    async sourceCandidate(referenceInput) {
      const reference = canonicalSourceReferenceSchema.parse(referenceInput);
      const sourceMap = await readSourceMap(sourceMapPath);
      const byId = new Map(sourceMap.document.blocks.map((block) => [block.id, block]));
      const blocks = reference.blockIds.map((id) => {
        const block = byId.get(id);
        if (!block) throw new ReviewCanonicalReferenceError("A requested source block does not exist.");
        const absoluteFile = resolve(repoRoot, block.file);
        if (!inside(chaptersRoot, absoluteFile)) {
          throw new ReviewCanonicalReferenceError("A canonical source block points outside the manuscript chapters.");
        }
        return block;
      });
      const file = blocks[0]?.file;
      if (!file || blocks.some((block) => block.file !== file)) {
        throw new ReviewCanonicalReferenceError("A source candidate cannot span multiple manuscript files.");
      }
      const lineStart = Math.min(...blocks.map((block) => block.line_start));
      const lineEnd = Math.max(...blocks.map((block) => block.line_end));
      try {
        const manuscript = await readFile(resolve(repoRoot, file), "utf8");
        if (lineEnd > manuscript.split(/\r?\n/).length) {
          throw new Error("Source-map line range exceeds the canonical manuscript file.");
        }
      } catch (error) {
        throw new ReviewCanonicalUnavailableError("A canonical Markdown source is unavailable or inconsistent.", {
          cause: error,
        });
      }
      return reviewSourceCandidateSchema.parse({
        file,
        lineStart,
        lineEnd,
        score: reference.score,
        matchType: reference.matchType,
        blockIds: reference.blockIds,
      });
    },
  };
}
