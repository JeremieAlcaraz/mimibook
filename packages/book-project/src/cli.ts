#!/usr/bin/env node
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { compileBookRegistry } from "./compileBookRegistry.js";
import { BookProjectError } from "./errors.js";
import { writeBookRegistry } from "./writeBookRegistry.js";

export interface BookProjectCliIo {
  readonly stdout: (message: string) => void;
  readonly stderr: (message: string) => void;
}

const defaultIo: BookProjectCliIo = {
  stdout: (message) => process.stdout.write(`${message}\n`),
  stderr: (message) => process.stderr.write(`${message}\n`),
};

export async function runBookProjectCli(argv: readonly string[], io: BookProjectCliIo = defaultIo): Promise<number> {
  try {
    const [command, ...args] = argv;
    if (command === undefined || command === "--help" || command === "-h") {
      io.stdout(usage());
      return command === undefined ? 2 : 0;
    }
    if (command !== "validate" && command !== "compile") {
      throw new BookProjectError("SCHEMA_VALIDATION", `Unknown command: ${command}`, { source: "cli" });
    }
    const options = parseOptions(args);
    const bookRoot = options.get("book-root");
    if (!bookRoot) {
      throw new BookProjectError("SCHEMA_VALIDATION", "Missing required option --book-root", { source: "cli" });
    }
    if (command === "validate") {
      if (options.has("output-root")) {
        throw new BookProjectError("SCHEMA_VALIDATION", "--output-root is only valid for compile", { source: "cli" });
      }
      const compiled = await compileBookRegistry(resolve(bookRoot));
      io.stdout(JSON.stringify({
        valid: true,
        bookId: compiled.registry.book.id,
        registrySha256: compiled.sha256,
        sourceSha256: compiled.registry.sourceFingerprint.sha256,
      }));
      return 0;
    }
    const outputRoot = resolve(options.get("output-root") ?? "build");
    const written = await writeBookRegistry(resolve(bookRoot), outputRoot);
    io.stdout(JSON.stringify({
      valid: true,
      bookId: written.registry.book.id,
      outputPath: written.outputPath,
      registrySha256: written.sha256,
      sourceSha256: written.registry.sourceFingerprint.sha256,
    }));
    return 0;
  } catch (error) {
    io.stderr(formatCliError(error));
    return 1;
  }
}

function parseOptions(args: readonly string[]): Map<string, string> {
  const options = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (flag !== "--book-root" && flag !== "--output-root") {
      throw new BookProjectError("SCHEMA_VALIDATION", `Unknown option: ${String(flag)}`, { source: "cli" });
    }
    if (!value || value.startsWith("--")) {
      throw new BookProjectError("SCHEMA_VALIDATION", `Missing value for ${flag}`, { source: "cli" });
    }
    const key = flag.slice(2);
    if (options.has(key)) {
      throw new BookProjectError("SCHEMA_VALIDATION", `Duplicate option: ${flag}`, { source: "cli" });
    }
    options.set(key, value);
  }
  return options;
}

function formatCliError(error: unknown): string {
  if (error instanceof BookProjectError) {
    const details = error.details.slice(0, 5).map((detail) => `  - ${singleLine(detail)}`);
    const omitted = error.details.length - details.length;
    if (omitted > 0) details.push(`  - … ${omitted} more`);
    return [`[${error.code}] ${singleLine(error.message)}`, ...details].join("\n");
  }
  return `[UNEXPECTED] ${singleLine(error instanceof Error ? error.message : String(error))}`;
}

function singleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function usage(): string {
  return [
    "Usage:",
    "  book-project validate --book-root <path>",
    "  book-project compile --book-root <path> [--output-root <build-path>]",
  ].join("\n");
}

const entryPoint = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null;
if (entryPoint === import.meta.url) {
  process.exitCode = await runBookProjectCli(process.argv.slice(2));
}
