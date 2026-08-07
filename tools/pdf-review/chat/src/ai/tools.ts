import { readFile, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

import { defaultRebuildCommand, runWorkerProcess, type WorkerCommand } from "../python-worker.js";
import { inside } from "../resources.js";

export class ScopedToolError extends Error {}

export interface ToolContext {
  repoRoot: string;
  signal?: AbortSignal;
}

const CHAPTERS_PREFIX = "book/manuscript/chapters/";
const READER_TYP_PATH = "book/publication/reader.typ";

/**
 * The only two writable locations in this epic. Checked against the path
 * *after* resolution (never the raw input string), so a traversal attempt
 * that resolves outside `repoRoot` is caught by `inside()` regardless of
 * what it looks like before normalization.
 */
function resolveScopedPath(repoRoot: string, relativePath: string): string {
  if (isAbsolute(relativePath)) {
    throw new ScopedToolError(`Path must be relative to the repository root: "${relativePath}".`);
  }
  const absolute = resolve(repoRoot, relativePath);
  if (!inside(repoRoot, absolute)) {
    throw new ScopedToolError(`Path escapes the repository root: "${relativePath}".`);
  }
  const normalized = relative(repoRoot, absolute).split("\\").join("/");
  const isChapterMarkdown = normalized.startsWith(CHAPTERS_PREFIX) && normalized.endsWith(".md");
  const isReaderTypst = normalized === READER_TYP_PATH;
  if (!isChapterMarkdown && !isReaderTypst) {
    throw new ScopedToolError(
      `Path is outside the allowed scope (book/manuscript/chapters/*.md or ${READER_TYP_PATH}): "${relativePath}".`,
    );
  }
  return absolute;
}

export interface ReadFileInput {
  path: string;
}

export interface ReadFileOutput {
  content: string;
}

export async function readFileTool(input: ReadFileInput, context: ToolContext): Promise<ReadFileOutput> {
  const absolute = resolveScopedPath(context.repoRoot, input.path);
  const content = await readFile(absolute, "utf8");
  return { content };
}

export interface EditFileInput {
  path: string;
  oldString: string;
  newString: string;
}

export interface EditFileOutput {
  path: string;
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

/**
 * Exact search/replace, mirroring the semantics of a manual editor: fails
 * loudly rather than guessing when `oldString` is missing or ambiguous.
 * Never rewrites the whole file, so a bad `newString` can only corrupt the
 * one matched span, not the rest of the manuscript.
 */
export async function editFileTool(input: EditFileInput, context: ToolContext): Promise<EditFileOutput> {
  const absolute = resolveScopedPath(context.repoRoot, input.path);
  if (input.oldString === "") {
    throw new ScopedToolError("oldString must not be empty.");
  }
  const content = await readFile(absolute, "utf8");
  const occurrences = countOccurrences(content, input.oldString);
  if (occurrences === 0) {
    throw new ScopedToolError(`oldString was not found in "${input.path}".`);
  }
  if (occurrences > 1) {
    throw new ScopedToolError(
      `oldString is ambiguous in "${input.path}": found ${occurrences} occurrences, expected exactly 1.`,
    );
  }
  const updated = content.replace(input.oldString, () => input.newString);
  await writeFile(absolute, updated, "utf8");
  return { path: input.path };
}

export interface RebuildInput {
  command?: WorkerCommand;
}

export interface RebuildOutput {
  returncode: number;
  stdout: string;
  stderr: string;
  elapsedMs: number;
  timedOut: boolean;
}

/**
 * Regenerates book.pdf/source-map.json on disk. Never commits or publishes
 * anything by itself — that boundary is enforced by this function simply
 * not having git/publish capability, not by a prompt instruction.
 */
export async function rebuildTool(input: RebuildInput, context: ToolContext): Promise<RebuildOutput> {
  const result = await runWorkerProcess({
    command: input.command ?? defaultRebuildCommand(),
    cwd: context.repoRoot,
    ...(context.signal ? { signal: context.signal } : {}),
  });
  return {
    returncode: result.returncode,
    stdout: result.stdout,
    stderr: result.stderr,
    elapsedMs: result.elapsedMs,
    timedOut: result.timedOut,
  };
}
