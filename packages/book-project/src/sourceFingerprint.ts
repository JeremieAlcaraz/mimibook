import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { RegistrySourceFile } from "./bookRegistry.js";
import { BookProjectError } from "./errors.js";
import { resolveBookPath } from "./resolveBookPath.js";

export interface ReadRegistrySource {
  readonly fingerprint: RegistrySourceFile;
  readonly bytes: Uint8Array;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function readRegistrySource(bookRoot: string, path: string): Promise<ReadRegistrySource> {
  const resolved = await resolveBookPath(bookRoot, path);
  let bytes: Uint8Array;
  try {
    bytes = await readFile(resolved);
  } catch (cause) {
    throw new BookProjectError("MISSING_SOURCE", `Required source is missing or unreadable: ${path}`, {
      source: path,
      details: [cause instanceof Error ? cause.message : String(cause)],
      cause,
    });
  }
  return {
    bytes,
    fingerprint: {
      algorithm: "sha256",
      path,
      byteSize: bytes.byteLength,
      sha256: sha256Hex(bytes),
    },
  };
}

export function decodeUtf8(source: ReadRegistrySource): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(source.bytes);
  } catch (cause) {
    throw new BookProjectError("INVALID_MANIFEST", `Source is not valid UTF-8: ${source.fingerprint.path}`, {
      source: source.fingerprint.path,
      details: [cause instanceof Error ? cause.message : String(cause)],
      cause,
    });
  }
}
