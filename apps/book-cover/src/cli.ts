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

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const args = parseArgs(rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs);
  const invocationRoot = process.env.INIT_CWD ?? process.cwd();
  const fromInvocation = (value: string): string => value.startsWith("/") ? value : `${invocationRoot}/${value}`;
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
