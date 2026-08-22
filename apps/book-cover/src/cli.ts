import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { renderBackComposite } from "./render/renderBackComposite";
import { createCoverRelease } from "./release/coverRelease";

function required(args: Map<string, string>, name: string): string {
  const value = args.get(name);
  if (!value) throw new Error(`Missing required option: ${name}`);
  return value;
}

function parseArgs(argv: readonly string[]): Map<string, string> {
  const args = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]!;
    if (!value.startsWith("--")) throw new Error(`Unexpected argument: ${value}`);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) throw new Error(`Missing value for ${value}`);
    args.set(value.slice(2), next);
    index += 1;
  }
  return args;
}

function invocationArgs(): string[] {
  return process.argv.slice(2).filter((argument) => argument !== "--");
}

async function main(): Promise<void> {
  const rawArgs = invocationArgs();
  const command = rawArgs[0]?.startsWith("--") ? "release" : rawArgs.shift() ?? "release";
  const args = parseArgs(rawArgs);
  const invocationRoot = resolve(process.env.INIT_CWD ?? process.cwd());
  const fromInvocation = (value: string): string => value.startsWith("/") ? value : resolve(invocationRoot, value);

  if (command === "render-back") {
    const bookRoot = fromInvocation(required(args, "book-root"));
    if (bookRoot !== invocationRoot && !bookRoot.startsWith(`${invocationRoot}/`)) {
      throw new Error("render-back book-root must remain inside the current repository");
    }
    const descriptor = await readFile(join(bookRoot, "book.yaml"), "utf8");
    const id = /^id:\s*([a-z0-9]+(?:-[a-z0-9]+)*)\s*$/m.exec(descriptor)?.[1];
    if (!id) throw new Error(`Could not read the book id from ${join(bookRoot, "book.yaml")}`);
    if (args.size !== 1) throw new Error("render-back only accepts --book-root");
    const registryPath = join(invocationRoot, "build", id, "book.registry.json");
    const outputDir = join(invocationRoot, "build", id, "cover");
    const result = await renderBackComposite({ bookRoot, registryPath, outputDir });
    process.stdout.write(`${result.outputPath}\n`);
    return;
  }

  if (command !== "release") throw new Error(`Unknown command: ${command}`);
  const result = await createCoverRelease({
    bookRoot: fromInvocation(required(args, "book-root")),
    projectPath: fromInvocation(required(args, "project")),
    interiorPath: fromInvocation(required(args, "interior")),
    version: required(args, "version"),
    ...(args.has("output-root") ? { outputRoot: fromInvocation(args.get("output-root")!) } : {}),
    ...(args.has("serif-font") ? { serifFontPath: fromInvocation(args.get("serif-font")!) } : {}),
    ...(args.has("sans-font") ? { sansFontPath: fromInvocation(args.get("sans-font")!) } : {}),
  });
  process.stdout.write(`${result.outputDir}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
