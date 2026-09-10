import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

import { defaultRebuildCommand, runWorkerProcess, type WorkerCommand, type WorkerRunResult } from "../python-worker.js";
import type { ProposalToolLifecycle } from "../proposals/execution.js";
import { inside } from "../resources.js";

export class ScopedToolError extends Error {}

export interface ToolContext {
  repoRoot: string;
  /** Explicit book project root; omitted only by legacy fixture callers. */
  bookRoot?: string;
  signal?: AbortSignal;
  proposalLifecycle?: ProposalToolLifecycle;
}

const LEGACY_CHAPTERS_PREFIX = "book/manuscript/chapters/";
const LEGACY_READER_TYP_PATH = "book/publication/reader.typ";
const CHAPTERS_PREFIX = "manuscript/chapters/";
const READER_TYP_PATH = "publication/reader.typ";

/**
 * The only two writable locations in this epic. Checked against the path
 * *after* resolution (never the raw input string), so a traversal attempt
 * that resolves outside `repoRoot` is caught by `inside()` regardless of
 * what it looks like before normalization.
 */
function resolveScopedPath(repoRoot: string, relativePath: string, bookRoot = repoRoot): string {
  if (isAbsolute(relativePath)) {
    throw new ScopedToolError(`Path must be relative to the active book root: "${relativePath}".`);
  }
  const absolute = resolve(bookRoot, relativePath);
  if (!inside(bookRoot, absolute)) {
    throw new ScopedToolError(`Path escapes the repository root or active book root: "${relativePath}".`);
  }
  const normalized = relative(bookRoot, absolute).split("\\").join("/");
  const isChapterMarkdown = normalized.startsWith(CHAPTERS_PREFIX) && normalized.endsWith(".md");
  const isReaderTypst = normalized === READER_TYP_PATH;
  const legacyNormalized = relative(repoRoot, absolute).split("\\").join("/");
  const legacyChapter = legacyNormalized.startsWith(LEGACY_CHAPTERS_PREFIX) && legacyNormalized.endsWith(".md");
  const legacyReader = legacyNormalized === LEGACY_READER_TYP_PATH;
  if ((!isChapterMarkdown && !isReaderTypst) && (!legacyChapter && !legacyReader)) {
    throw new ScopedToolError(
      `Path is outside the allowed scope (manuscript/chapters/*.md or ${READER_TYP_PATH}): "${relativePath}".`,
    );
  }
  return absolute;
}

async function resolveExistingScopedFile(repoRoot: string, relativePath: string, bookRoot = repoRoot): Promise<string> {
  const absolute = resolveScopedPath(repoRoot, relativePath, bookRoot);
  try {
    const canonicalBookRoot = await realpath(bookRoot);
    const canonicalFile = await realpath(absolute);
    if (!inside(canonicalBookRoot, canonicalFile)) {
      throw new ScopedToolError(`Path escapes the active book root: "${relativePath}".`);
    }
    let current = bookRoot;
    const parts = relative(bookRoot, absolute).split(/[\\/]/).filter(Boolean);
    for (const part of parts) {
      current = resolve(current, part);
      const metadata = await lstat(current);
      if (metadata.isSymbolicLink()) {
        throw new ScopedToolError(`Symbolic links are not allowed in tool paths: "${relativePath}".`);
      }
    }
    if (!(await lstat(absolute)).isFile()) {
      throw new ScopedToolError(`Tool path must be a regular file: "${relativePath}".`);
    }
    return absolute;
  } catch (error) {
    if (error instanceof ScopedToolError) throw error;
    throw new ScopedToolError(`Tool path is unavailable or unsafe: "${relativePath}".`);
  }
}

export interface ReadFileInput {
  path: string;
}

export interface ReadFileOutput {
  content: string;
}

export async function readFileTool(input: ReadFileInput, context: ToolContext): Promise<ReadFileOutput> {
  const absolute = await resolveExistingScopedFile(context.repoRoot, input.path, context.bookRoot);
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
  const absolute = await resolveExistingScopedFile(context.repoRoot, input.path, context.bookRoot);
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
  await context.proposalLifecycle?.authorizeEdit();
  await writeFile(absolute, updated, "utf8");
  await context.proposalLifecycle?.recordEdit();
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
  await context.proposalLifecycle?.startRebuild();
  let result: WorkerRunResult;
  try {
    result = await runWorkerProcess({
      command: input.command ?? defaultRebuildCommand(),
      cwd: context.repoRoot,
      ...(context.signal ? { signal: context.signal } : {}),
    });
  } catch (error) {
    await context.proposalLifecycle?.finishRebuild({
      returncode: 1,
      stdout: "",
      stderr: "Worker process could not start.",
      elapsedMs: 0,
      aborted: false,
      timedOut: false,
    });
    throw error;
  }
  await context.proposalLifecycle?.finishRebuild(result);
  return {
    returncode: result.returncode,
    stdout: result.stdout,
    stderr: result.stderr,
    elapsedMs: result.elapsedMs,
    timedOut: result.timedOut,
  };
}

function allowedGitPathspecs(context: ToolContext): string[] {
  if (!context.bookRoot) return [LEGACY_CHAPTERS_PREFIX.slice(0, -1), LEGACY_READER_TYP_PATH];
  return [
    relative(context.repoRoot, resolve(context.bookRoot, "manuscript/chapters")).split("\\").join("/"),
    relative(context.repoRoot, resolve(context.bookRoot, "publication/reader.typ")).split("\\").join("/"),
  ];
}

async function runGit(args: string[], context: ToolContext): Promise<{ returncode: number; stdout: string; stderr: string }> {
  return runWorkerProcess({
    command: { executable: "git", args },
    cwd: context.repoRoot,
    ...(context.signal ? { signal: context.signal } : {}),
  });
}

export interface GitLogInput {
  /** Defaults to 20, capped at 100. */
  maxCount?: number;
}

export interface GitLogEntry {
  hash: string;
  date: string;
  subject: string;
}

export interface GitLogOutput {
  entries: GitLogEntry[];
}

const FIELD_SEP = "";
const ENTRY_SEP = "";

/**
 * Read-only, restricted to the same allowlist as edit_file: only commits
 * touching book/manuscript/chapters/** or book/publication/reader.typ.
 */
export async function gitLogTool(input: GitLogInput, context: ToolContext): Promise<GitLogOutput> {
  const maxCount = Math.min(Math.max(Math.trunc(input.maxCount ?? 20), 1), 100);
  const result = await runGit(
    [
      "log",
      `--max-count=${maxCount}`,
      `--format=%H${FIELD_SEP}%cI${FIELD_SEP}%s${ENTRY_SEP}`,
      "--",
      ...allowedGitPathspecs(context),
    ],
    context,
  );
  if (result.returncode !== 0) {
    throw new ScopedToolError(`git log failed: ${result.stderr || result.stdout}`);
  }
  const entries = result.stdout
    .split(ENTRY_SEP)
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((raw) => {
      const [hash = "", date = "", subject = ""] = raw.split(FIELD_SEP);
      return { hash, date, subject };
    });
  return { entries };
}

export interface GitDiffInput {
  /** Commit hash/ref to show; omit to diff the current uncommitted state against HEAD. */
  ref?: string;
  /** Restrict to one allowed file instead of the whole allowlist. */
  path?: string;
}

export interface GitDiffOutput {
  diff: string;
}

const SAFE_REF_PATTERN = /^[0-9A-Za-z._/-]{1,200}$/;

/**
 * Read-only, restricted to the same allowlist as edit_file. `ref` is
 * validated against a strict character set and rejected if it starts with
 * "-", so it can never be smuggled in as a git flag (e.g. --output=...).
 */
export async function gitDiffTool(input: GitDiffInput, context: ToolContext): Promise<GitDiffOutput> {
  if (input.ref !== undefined && (input.ref.startsWith("-") || !SAFE_REF_PATTERN.test(input.ref))) {
    throw new ScopedToolError(`Invalid git ref: "${input.ref}".`);
  }
  const pathspecs = input.path
    ? [relative(context.repoRoot, await resolveExistingScopedFile(context.repoRoot, input.path, context.bookRoot)).split("\\").join("/")]
    : allowedGitPathspecs(context);
  const args = input.ref
    ? ["show", input.ref, "--", ...pathspecs]
    : ["diff", "HEAD", "--", ...pathspecs];
  const result = await runGit(args, context);
  if (result.returncode !== 0) {
    throw new ScopedToolError(`git ${args[0]} failed: ${result.stderr || result.stdout}`);
  }
  return { diff: result.stdout };
}
