import { randomUUID } from "node:crypto";
import { lstat, mkdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import type { WrittenBookRegistry } from "./bookRegistry.js";
import { compileBookRegistry } from "./compileBookRegistry.js";
import { BookProjectError } from "./errors.js";

export async function writeBookRegistry(bookRoot: string, outputRoot: string): Promise<WrittenBookRegistry> {
  const compiled = await compileBookRegistry(bookRoot);
  const canonicalBookRoot = await realpath(resolve(bookRoot));
  const canonicalOutputRoot = await canonicalFuturePath(resolve(outputRoot));
  if (basename(canonicalOutputRoot) !== "build") {
    throw new BookProjectError("INVALID_OUTPUT", "Registry output root must be a directory named build", {
      source: outputRoot,
      details: [canonicalOutputRoot],
    });
  }
  if (isContained(canonicalBookRoot, canonicalOutputRoot)) {
    throw new BookProjectError("INVALID_OUTPUT", "Registry output must remain outside the book source root", {
      source: outputRoot,
      details: [canonicalBookRoot, canonicalOutputRoot],
    });
  }

  const outputDirectory = join(canonicalOutputRoot, compiled.registry.book.id);
  const outputPath = join(outputDirectory, "book.registry.json");
  await mkdir(outputDirectory, { recursive: true });
  const temporaryPath = join(outputDirectory, `.book.registry.${process.pid}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporaryPath, compiled.bytes, { flag: "wx" });
    await rename(temporaryPath, outputPath);
  } finally {
    await rm(temporaryPath, { force: true });
  }
  return { ...compiled, outputPath };
}

async function canonicalFuturePath(candidate: string): Promise<string> {
  const missingSegments: string[] = [];
  let existingAncestor = candidate;
  while (!(await exists(existingAncestor))) {
    const parent = dirname(existingAncestor);
    if (parent === existingAncestor) {
      throw new BookProjectError("INVALID_OUTPUT", `Could not resolve output path ${candidate}`, {
        source: candidate,
      });
    }
    missingSegments.unshift(basename(existingAncestor));
    existingAncestor = parent;
  }
  return join(await realpath(existingAncestor), ...missingSegments);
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

function isContained(root: string, candidate: string): boolean {
  const fromRoot = relative(root, candidate);
  return fromRoot === "" || (!fromRoot.startsWith(`..${sep}`) && fromRoot !== ".." && !isAbsolute(fromRoot));
}
