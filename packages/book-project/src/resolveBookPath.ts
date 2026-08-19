import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";

import { BookProjectError } from "./errors.js";

export function isBookProjectRelativePath(value: string): boolean {
  if (value.length === 0 || value.includes("\\") || value.includes("\0")) return false;
  if (value.startsWith("/") || /^[A-Za-z]:/.test(value) || value.includes(":")) return false;
  const segments = value.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) return false;
  return posix.normalize(value) === value;
}

export function assertBookProjectRelativePath(value: string, source = "path"): string {
  if (!isBookProjectRelativePath(value)) {
    throw new BookProjectError(
      "UNSAFE_PATH",
      `${source} must be a normalized POSIX path relative to the book root`,
      { source, details: [value] },
    );
  }
  return value;
}

/**
 * Resolve an existing or future project path while containing symlinks.
 *
 * The deepest existing ancestor is canonicalized, so a missing output below a
 * symlink that escapes the book is rejected before any caller writes to it.
 */
export async function resolveBookPath(bookRoot: string, projectPath: string): Promise<string> {
  assertBookProjectRelativePath(projectPath, "projectPath");
  const canonicalRoot = await realpath(resolve(bookRoot));
  const lexicalCandidate = resolve(canonicalRoot, ...projectPath.split("/"));
  assertContained(canonicalRoot, lexicalCandidate, projectPath);

  const missingSegments: string[] = [];
  let existingAncestor = lexicalCandidate;
  while (!(await exists(existingAncestor))) {
    const parent = dirname(existingAncestor);
    if (parent === existingAncestor) {
      throw new BookProjectError("PATH_ESCAPE", `Could not resolve ${projectPath} below the book root`, {
        source: projectPath,
      });
    }
    missingSegments.unshift(basename(existingAncestor));
    existingAncestor = parent;
  }

  const canonicalAncestor = await realpath(existingAncestor);
  const canonicalCandidate = join(canonicalAncestor, ...missingSegments);
  assertContained(canonicalRoot, canonicalCandidate, projectPath);
  return canonicalCandidate;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw error;
  }
}

function assertContained(root: string, candidate: string, source: string): void {
  const fromRoot = relative(root, candidate);
  if (fromRoot === "" || (!fromRoot.startsWith(`..${sep}`) && fromRoot !== ".." && !isAbsolute(fromRoot))) return;
  throw new BookProjectError("PATH_ESCAPE", `${source} resolves outside the book root`, {
    source,
    details: [candidate],
  });
}
